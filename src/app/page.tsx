'use client';

import { useDeviceHasSignedIn } from '@/utils/deviceSignInMemory';
import ModalProvider from '@/contexts/ModalProvider';
import SetupWizard, { isSetupWizardDone } from '@/components/SetupWizard';
import { setFirstGameExists, setHomeShowing, setOnboardingUserId } from '@/components/setupWizardActive';
import HomePage from '@/components/HomePage';
import StartScreenLiftedBridge from '@/components/StartScreenLiftedBridge';
import LoginScreen from '@/components/LoginScreen';
import MigrationWizard from '@/components/MigrationWizard';
import WelcomeScreen from '@/components/WelcomeScreen';
import ErrorBoundary from '@/components/ErrorBoundary';
import OfflineGraceBanner from '@/components/OfflineGraceBanner';
import BackupReminderBanner from '@/components/BackupReminderBanner';
import CloudInvitationBanner from '@/components/CloudInvitationBanner';
import SamsungDarkNotice from '@/components/SamsungDarkNotice';
import ClubModalsHost from '@/components/ClubModalsHost';
import { MigrationStatus } from '@/components/MigrationStatus';
import UpgradePromptModal from '@/components/UpgradePromptModal';
import { LoadingScreen, LOADING_SCREEN_EXIT_MS } from '@/components/LoadingScreen';
import { primaryButtonStyle, secondaryButtonStyle } from '@/styles/modalStyles';
import { useLaunchPullGate } from '@/hooks/useLaunchPullGate';
import { CLOUD_COPY_ADOPTED_EVENT, GAME_REPLACED_BY_CLOUD_EVENT } from '@/sync/syncEvents';
import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { useDailyRestorePoint } from '@/hooks/useDailyRestorePoint';
import { useRecheckOnLeavingMatch } from '@/hooks/useRecheckOnLeavingMatch';
import { useAppResume, FORCE_RELOAD_AFTER_BACKGROUND_MS, shouldPullCloudOnResume } from '@/hooks/useAppResume';
import { useDiagnosticsPreferenceSync } from '@/hooks/useDiagnosticsPreference';
import { useMultiTabPrevention } from '@/hooks/useMultiTabPrevention';
import { useDeepLinkHandler } from '@/hooks/useDeepLinkHandler';
import DeepLinkClubRouter from '@/components/DeepLinkClubRouter';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import type { AppAction } from '@/hooks/useDeepLinkHandler';
import { usePremium } from '@/hooks/usePremium';
import { useSubscription, mustWaitForSubscriptionStatus } from '@/contexts/SubscriptionContext';
import { useToast } from '@/contexts/ToastProvider';
import { useSignOutWithPendingSyncWarning } from '@/hooks/useSignOutWithPendingSyncWarning';
import { useAuth } from '@/contexts/AuthProvider';
import { getCurrentGameIdSetting, saveCurrentGameIdSetting as utilSaveCurrentGameIdSetting, getAppSettings, updateAppSettings } from '@/utils/appSettings';
import { learnVenues } from '@/utils/venueBook';
import { buildHomeSummary, type HomeSummary } from '@/utils/homeSummary';
import { healVenueAddresses, persistHealedAddresses } from '@/utils/healVenueAddresses';
import type { SavedGamesCollection, AppState } from '@/types/game';
import { asCoordinates } from '@/utils/travelPlan';
import { homeClock } from '@/utils/todayIso';
import { readHomeTeamScope, writeHomeTeamScope, resolveHomeTeamScope, mostRecentTeamId, buildHomeTeamScopeOptions } from '@/utils/homeTeamScope';
import type { HomeTeamScopeOption } from '@/utils/homeTeamScope';
import type { Player, Season, Team, Tournament } from '@/types';
import type { TranslationKey } from '@/i18n-types';
import { DEFAULT_GAME_ID } from '@/config/constants';
import { queryKeys } from '@/config/queryKeys';
import { beginNewAccountOnboarding, hasSeenSetupWizard, recordCreationMilestones, recordGameFinished } from '@/utils/onboardingMilestones';
import { layoutNoticeFacts, observeFinishedGames, type LayoutNoticeFacts } from '@/utils/layoutNotice';
import { resolveAppLayout } from '@/utils/appLayout';
import { isSetupWizardEligible } from '@/utils/setupWizardGate';
import { shouldAutoResumeOnLaunch } from '@/utils/launchResume';
import type { GameType } from '@/types/game';
import { getSavedGames, getLatestGameId, saveGame as utilSaveGame } from '@/utils/savedGames';
import { getMasterRoster } from '@/utils/masterRosterManager';
import { getSeasons } from '@/utils/seasons';
import { getTournaments } from '@/utils/tournaments';
import { getTeams } from '@/utils/teams';
import { planGameOrder } from '@/utils/playtimePlanner/createFromPlan';
import { getAllPersonnel } from '@/utils/personnelManager';
import { runMigration } from '@/utils/migration';
import {
  hasMigrationCompleted,
  setMigrationCompleted,
  hasSeenWelcome,
  setWelcomeSeen,
  clearWelcomeSeen,
  enableCloudMode,
  disableCloudMode,
  isCloudAvailable,
  hasPendingPostLoginCheck,
  setPendingPostLoginCheck,
  clearPendingPostLoginCheck,
  markCloudSwitchFromLocal,
  cameToCloudFromLocal,
  clearCloudSwitchFromLocal,
  isCloudRequiredForNewUsers,
  getFirstLaunchRoute,
  shouldInviteToCloud,
  snoozeCloudInvitation,
  setMigrationOfferPostponed,
  clearMigrationOfferPostponed,
} from '@/config/backendConfig';
// Migration services are dynamically imported at call sites to avoid pulling
// Supabase into the bundle for local-mode users (code-splitting optimization)
import { getDataStore, resetFactory } from '@/datastore/factory';
import { importFromFilePicker } from '@/utils/importHelper';
import TransitionOverlay from '@/components/TransitionOverlay';
import logger from '@/utils/logger';
import { usePendingCloudPull } from '@/hooks/usePendingCloudPull';
import { rotateOldClips } from '@/utils/audioClipStore';
import { markLaunch } from '@/utils/launchTiming';
import * as Sentry from '@sentry/nextjs';
import { reloadApp, claimReloadAttempt, clearReloadOnce } from '@/utils/reloadApp';

// Toast display duration before force reload - allows user to see the notification
const FORCE_RELOAD_NOTIFICATION_DELAY_MS = 800;

/**
 * Plan position of each game created from a playing-time plan, for Home's
 * next-game order, and whether any plan exists (Home's optional "make a plan"
 * step). Best effort: without it Home falls back to creation order and keeps
 * the step as it was.
 */
async function readPlanSignals(userId: string | undefined): Promise<{
  order: ReturnType<typeof planGameOrder> | undefined;
  hasPlan: boolean | undefined;
  /** Each plan's creation time (ms), for the planning milestones. */
  planCreatedAts: number[];
}> {
  try {
    // The signed-in account's store, explicitly: an id-less read could land on
    // another store during a sign-in switch and see no plans.
    const store = await getDataStore(userId);
    const [links, plans] = await Promise.all([store.getPlaytimePlanLinks(), store.getPlaytimePlans()]);
    return {
      order: planGameOrder(links, plans),
      hasPlan: Object.keys(plans).length > 0,
      planCreatedAts: Object.values(plans).map((p) => Date.parse(p.createdAt)),
    };
  } catch (err) {
    logger.warn('Failed to read plan order for Home', { error: err });
    return { order: undefined, hasPlan: undefined, planCreatedAts: [] };
  }
}

/** When a game was created (ms): `createdAt`, else the time in its id (`game_<ms>_...`). */
function gameCreatedAtMs(id: string, game: AppState | undefined): number {
  const created = game?.createdAt ? Date.parse(game.createdAt) : NaN;
  if (!Number.isNaN(created)) return created;
  return Number.parseInt(id.split('_')[1] ?? '', 10);
}

/**
 * Whether the coach has any own drill or practice (r32): the setup wizard does not
 * open for a Treenit coach. Reads this device's copy (synced data included); a
 * failed read rejects, so the caller treats the signals as unknown.
 */
async function readHasTrainingData(userId: string | undefined): Promise<boolean> {
  const store = await getDataStore(userId);
  const [drills, sessions] = await Promise.all([store.getDrills(), store.getTrainingSessions()]);
  return drills.length > 0 || sessions.length > 0;
}

export default function Home() {
  const [screen, setScreen] = useState<'start' | 'home'>('start');

  // W5: restore the VIEW you left. The auto-resume guard only fires for a
  // live game; when the OS recreates the WebView with the match on screen
  // but the clock not running, the user used to land on Home. This session
  // marker records "the match was the visible view" and boot re-enters it.
  const prevScreenRef = useRef<'start' | 'home' | null>(null);
  useEffect(() => {
    const prev = prevScreenRef.current;
    prevScreenRef.current = screen;
    try {
      if (screen === 'home') {
        sessionStorage.setItem('matchops_was_in_match', '1');
      } else if (prev === 'home') {
        // Deep-review fix: clear ONLY on a real match->Home exit. The old
        // unconditional else cleared the marker on the very first mount
        // (screen starts as 'start'), before boot could read it - making
        // the whole restore-the-view feature dead code.
        sessionStorage.removeItem('matchops_was_in_match');
      }
    } catch {
      // sessionStorage unavailable - resume falls back to the live-game rule.
    }
  }, [screen]);
  const { initialAction, hasDeepLink, setAction, clearAction } = useDeepLinkHandler();
  const { isBlocked: isBlockedByOtherTab, status: tabStatus } = useMultiTabPrevention();
  // The data layer runs only in the tab that owns the app (review 7.19).
  const tabMayBoot = tabStatus === 'owner' || tabStatus === 'unsupported';
  const [canResume, setCanResume] = useState(false);
  const [hasPlayers, setHasPlayers] = useState(false);
  // Session-level dismissal of the first-sign-in setup wizard, scoped to the
  // USER who dismissed it (review #725: a bare boolean survived sign-out ->
  // sign-in and wrongly suppressed the wizard for a different fresh account in
  // the same tab). The durable per-user flag lives in SetupWizard's helper;
  // this only covers the flag-write-failed case within a session.
  const [setupWizardDismissedFor, setSetupWizardDismissedFor] = useState<string | null>(null);
  const [hasSavedGames, setHasSavedGames] = useState(false);
  // Recommended-setup signals for the Start Screen card (full-route discovery)
  const [hasCompetition, setHasCompetition] = useState(false);
  const [hasTeam, setHasTeam] = useState(false);
  /** Any own drill or practice - keeps the setup wizard away (r32). */
  const [hasTrainingData, setHasTrainingData] = useState(false);
  const [hasTeamLinkedGame, setHasTeamLinkedGame] = useState(false);
  // undefined until the plans are read: the consent card must not freeze a
  // Home visit as "no plan" before the read lands.
  const [hasPlan, setHasPlan] = useState<boolean | undefined>(undefined);
  // Home dashboard (opt-in): the view preference + the computed Pelit-tab summary.
  const [homeSummary, setHomeSummary] = useState<HomeSummary | null>(null);
  /**
   * The Tilastot tab's copy of the summary, narrowed to the chosen team.
   *
   * Pelit shows the club as one block on purpose (owner call): every team's
   * games in one Seurakausi record. The team choice only narrows Tilastot.
   */
  const [homeStatsSummary, setHomeStatsSummary] = useState<HomeSummary | null>(null);
  /** The basic-layout notice's facts (utils/layoutNotice.ts), from the same reads. */
  const [layoutNoticeFactsState, setLayoutNoticeFactsState] = useState<LayoutNoticeFacts | null>(null);
  const publishHomeSummaries = useCallback((args: Parameters<typeof buildHomeSummary>) => {
    setHomeSummary(buildHomeSummary(args[0], { ...args[1], teamFilter: 'all' }));
    setHomeStatsSummary(buildHomeSummary(...args));
    setLayoutNoticeFactsState(layoutNoticeFacts(args[0], args[1].today, DEFAULT_GAME_ID));
  }, []);
  /**
   * Which team Home is about. Kept here because it decides what the dashboard
   * numbers mean, and the summary has to be rebuilt when it changes.
   */
  const [teamScope, setTeamScope] = useState<string>('all');
  const [teamScopeOptions, setTeamScopeOptions] = useState<HomeTeamScopeOption[]>([]);
  /** The last inputs the summary was built from, so a scope change can reuse them. */
  const homeSummaryInputsRef = useRef<Parameters<typeof buildHomeSummary> | null>(null);
  /** Mirrors teamScope for the async load, which closes over its own scope. */
  const teamScopeRef = useRef<string>('all');

  /**
   * Switching team re-derives the dashboard from the inputs already read, so
   * the numbers change without another trip to storage.
   */
  const handleTeamScopeChange = useCallback((scope: string) => {
    teamScopeRef.current = scope;
    setTeamScope(scope);
    writeHomeTeamScope(scope);
    const prev = homeSummaryInputsRef.current;
    if (!prev) return;
    // The clock is read again: the stored inputs can be hours old.
    const next: Parameters<typeof buildHomeSummary> = [prev[0], { ...prev[1], ...homeClock(), teamFilter: scope }];
    homeSummaryInputsRef.current = next;
    publishHomeSummaries(next);
  }, [publishHomeSummaries]);
  const [lastGameType, setLastGameType] = useState<GameType | undefined>(undefined);
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  /** A local -> cloud move finished and its data is still being pulled and read (r33 T13). */
  const [moveSettling, setMoveSettling] = useState(false);
  /**
   * Which (account, refresh) the Home flags were last read for. A cloud pull
   * on a new device bumps refreshTrigger and ends the loading screen in the
   * same render, while hasPlayers / hasSavedGames still hold the EMPTY local
   * read from before the pull - one frame in which an existing account looks
   * brand new. The setup wizard (which marks the account basic) must not open
   * on that frame, so it waits until the flags are from the latest read.
   */
  const [stateCheckedFor, setStateCheckedFor] = useState<string | null>(null);
  /**
   * Which (account, refresh) the SETUP signals (teams, competitions) were read
   * for (review R9). They come from a second, non-blocking read that can land
   * after `stateCheckedFor`; until it has, `hasTeam` is still false for an
   * account that has a team, and the wizard would open over it. Never set when
   * that read failed - unknown is not empty.
   */
  const [setupSignalsCheckedFor, setSetupSignalsCheckedFor] = useState<string | null>(null);
  /**
   * The account has been through the setup wizard - finished or skipped - per
   * its synced settings row (review R9). True until known: a settings read that
   * fails must not open the wizard (and flip the layout) on an existing account.
   */
  const [accountWizardSeen, setAccountWizardSeen] = useState(true);
  const [isCheckingState, setIsCheckingState] = useState(true);
  const [showMigrationWizard, setShowMigrationWizard] = useState(false);
  // Welcome screen state (first-install onboarding)
  const [showWelcome, setShowWelcome] = useState(false);
  const [isImportingBackup, setIsImportingBackup] = useState(false);
  // Post-login upgrade modal (shown when user authenticates without subscription)
  const [showPostLoginUpgrade, setShowPostLoginUpgrade] = useState(false);
  // Transition overlay message (replaces toast+reload pattern)
  const [transitionMessage, setTransitionMessage] = useState<string | null>(null);
  // Track pending post-login check in state (initialized from localStorage)
  // Using state so clearing it triggers re-render and migration check can re-run
  const [pendingPostLoginCheckState, setPendingPostLoginCheckState] = useState(() => hasPendingPostLoginCheck());
  // Ref to track if migration check has been initiated (prevents race conditions)
  const migrationCheckInitiatedRef = useRef(false);
  // Ref to track if checkAppState has been triggered post-login (prevents premature postLoginCheckComplete)
  const checkAppStateTriggeredRef = useRef(false);
  // Ref so we auto-enter an in-progress game only on the first state check (a
  // reload/relaunch mid-match), not on later checks — otherwise a refresh while
  // the user is intentionally on the start screen would yank them back into the game.
  const didInitialResumeRef = useRef(false);
  // Ref to track previous value of isCheckingState (for detecting true→false transitions)
  const prevIsCheckingStateRef = useRef(false);
  // State to track if post-login data loading has completed (migration/hydration check)
  // Using state instead of ref so changes trigger re-renders
  const [postLoginCheckComplete, setPostLoginCheckComplete] = useState(false);
  const { showToast } = useToast();
  const { t } = useTranslation();
  /**
   * `t` is a NEW function on every language change, so anything that lists it
   * as a dependency is rebuilt then too. That is fine for rendering and wrong
   * for the data path: applyTeamScope depended on `t` purely to label two team
   * pills, but checkAppState depends on applyTeamScope and an effect depends on
   * checkAppState - so switching language re-ran the whole app-state check,
   * re-reading the roster and every saved game behind a loading gate.
   *
   * Read translations through this ref inside callbacks that must stay stable.
   * The labels are still correct, because a language change re-renders the
   * consumers anyway and the next call reads the current `t`.
   */
  const tRef = useRef(t);
  tRef.current = t;
  const isReturningDevice = useDeviceHasSignedIn();
  const { isAuthenticated, isLoading: isAuthLoading, mode, user, isSigningOut, initTimedOut, retryAuthInit, isAuthGracePeriod, signOut } = useAuth();
  // Sign-out warns first when this account has changes not yet in the cloud (review 3.13).
  const { requestSignOut, signOutWarning } = useSignOutWithPendingSyncWarning(signOut);
  // In cloud mode a match waits for the launch-time cloud pull (review 3.5): a match
  // opened before it kept the stale copy and its first autosave overwrote newer data.
  const launchPullGate = useLaunchPullGate(
    screen === 'home' && mode === 'cloud' && isAuthenticated,
    postLoginCheckComplete,
  );
  // Note: usePremium is for local mode limits (legacy); cloud mode uses useSubscription
  const { isPremium: _isPremium, isLoading: _isPremiumLoading } = usePremium();
  // Cloud subscription status - fetched from Supabase (NOT local storage)
  const { isActive: hasActiveSubscription, isLoading: isSubscriptionStatusLoading } = useSubscription();
  // The post-login and migration checks below wait for the status only while premium
  // is enforced; the app is free, so the answer cannot change what they decide and
  // waiting only held the loading screen for a network call (see
  // mustWaitForSubscriptionStatus).
  const isSubscriptionLoading = mustWaitForSubscriptionStatus(isSubscriptionStatusLoading);
  const queryClient = useQueryClient();
  // Settings -> Data "Error reporting and usage statistics": keep Sentry in
  // step with the signed-in account's choice.
  useDiagnosticsPreferenceSync();

  // Note: Cloud upgrade gate removed - account creation is free
  // Subscription status is checked after login via SubscriptionContext
  // CloudSyncSection shows subscription banner if user has no active subscription

  // Extract userId to avoid effect re-runs when user object reference changes
  const userId = user?.id;

  // Signed in to cloud: the way back to local mode offered on the sign-in screen
  // (review 7.4) has done its job.
  useEffect(() => {
    if (mode === 'cloud' && isAuthenticated) clearCloudSwitchFromLocal();
  }, [mode, isAuthenticated]);

  // Voice recordings older than 30 days are deleted at every app start (review 6.4).
  // The app promises this; rotation used to run only when the mic or a game's voice
  // inbox was opened, so a coach who stopped using voice notes kept the audio for
  // months. Once auth has settled, for this account's store (no-op without one).
  useEffect(() => {
    if (isAuthLoading) return;
    if (mode === 'cloud' && !userId) return;
    if (!tabMayBoot) return; // the owning tab does it (review 7.19)
    void rotateOldClips(Date.now(), userId ?? undefined)
      .catch((error) => logger.warn('[page] Voice clip rotation at start failed', { error }));
  }, [isAuthLoading, mode, userId, tabMayBoot]);


  // Cloud required for NEW users wherever cloud is available - web and Play alike
  // (owner 2026-12-01; one rule, isCloudRequiredForNewUsers). New users get
  // sign-in / sign-up only. Local mode stays fully FUNCTIONAL for EXISTING local
  // users: they bypass these onboarding screens, boot straight into their data and
  // see the "move to the cloud" invitation. When cloud is NOT configured, local
  // mode is the only option and stays visible.
  // Stable by nature (env-derived) → useRef, not useMemo.
  const cloudRequiredRef = useRef(isCloudRequiredForNewUsers());
  const hideLocalModeEntry = cloudRequiredRef.current;

  // With local entry hidden, WelcomeScreen degenerates to a single "Use Cloud
  // Sync" button - a choice screen with no choice. Skip it and auto-enable cloud
  // → sign-in.
  const skipWelcomeScreen = hideLocalModeEntry;

  // Compute post-login loading state synchronously (not via effect) to avoid race conditions
  // This ensures the loading screen shows immediately when conditions are met, not one render cycle later
  // NOTE: Do NOT require !!userId here - user/session might be set at slightly different times
  // and we need to show loading screen as soon as isAuthenticated is true
  // Grace period bypass: when offline with cached session, skip subscription/migration checks
  // entirely — both require network. User accesses local data immediately. Normal post-login
  // flow resumes when grace period clears (online event → auth retry succeeds).
  const isPostLoginLoading =
    mode === 'cloud' &&
    isAuthenticated &&
    !isAuthLoading &&
    !postLoginCheckComplete &&
    !isAuthGracePeriod;

  // Safety timeout: If post-login check doesn't complete within 120 seconds, force completion
  // This prevents users from getting stuck on the loading screen indefinitely due to:
  // - Network issues during migration check
  // - Race conditions during user transitions
  // - Unexpected errors that aren't caught
  // Note: 120 seconds is needed for large data sets (100+ games) to download from cloud
  useEffect(() => {
    if (!isPostLoginLoading) return;

    const timeoutId = setTimeout(() => {
      logger.warn('[page.tsx] Post-login check safety timeout - forcing completion to unblock user');
      setPostLoginCheckComplete(true);
    }, 120000); // 120 seconds - allows time for large data sets (100+ games) to download from cloud

    return () => clearTimeout(timeoutId);
  }, [isPostLoginLoading]);

  // DEBUG: Log loading state computation to diagnose post-login loading screen issues
  // This runs on every render to show the state progression
  useEffect(() => {
    logger.info('[page.tsx] Loading state debug', {
      mode,
      isAuthenticated,
      isAuthLoading,
      postLoginCheckComplete,
      isPostLoginLoading,
      isCheckingState,
      isSigningOut,
      willShowLoadingScreen: isAuthLoading || isCheckingState || isPostLoginLoading || isSigningOut,
    });
  }, [mode, isAuthenticated, isAuthLoading, postLoginCheckComplete, isPostLoginLoading, isCheckingState, isSigningOut]);

  // A user is considered "first time" if they haven't created a roster OR a game yet.
  // This ensures they are guided through the full setup process.
  // Deep-review fix: first-time mode only when TRULY empty - a coach with a
  // roster but no saved game (or who deleted them) must still reach the
  // Joukkue/Kaudet/Tilastot tabs; the || form locked them out of Home.
  /**
   * True while the coach's cloud data is still on its way down.
   *
   * WHY FIRST-TIME DETECTION NEEDS IT. `isFirstTimeUser` is derived from LOCAL
   * data, and on a new device local is empty until hydration finishes - so a
   * coach with two hundred games was being greeted as a brand-new user, shown
   * "Welcome! Start by adding your players", and offered the getting-started
   * tour, over their own season arriving in the background.
   *
   * The background hydration path marks the post-login check complete
   * IMMEDIATELY and by design, so that nobody waits on a network call; its own
   * comment predicted this ("user briefly sees empty state before data loads.
   * But this is rare"). On a new device it is not rare, it is certain. This is
   * the signal that was missing to tell "empty" from "not arrived yet".
   */
  const [isHydratingFromCloud, setIsHydratingFromCloud] = useState(false);
  /**
   * The first sign-in on this device could not find out what the account holds
   * (review 7.3): the cloud check or the pull failed for good. Until a retry
   * succeeds, an empty device is "not known yet", never "new coach" - the setup
   * wizard would otherwise create a second team and duplicate players in a real
   * account. The migration flag stays unset, so the next launch checks again too.
   *
   * 'cloud': the account check itself failed (or the coach skipped / discarded the
   * pre-sign-in offer, which never pulled) - once the cloud answers, the account is
   * settled and the migration flag is set. 'unverified': the flow failed before it
   * could decide (pre-sign-in data check, unexpected error) - the cloud is pulled,
   * but the flag stays unset so the next launch runs the whole check, offer included.
   *
   * Every way into this state is a device whose account store is still empty (first
   * sign-in here), so no local copy of a cloud game exists that a match could open
   * stale and autosave over newer data once the 8 s launch-gate wait runs out.
   */
  const [cloudCheckPending, setCloudCheckPending] = useState<null | 'cloud' | 'unverified'>(null);

  // Empty is not the same as not-yet-arrived: a coach is only "first time" once
  // we know there is nothing still coming.
  const isFirstTimeUser = !hasPlayers && !hasSavedGames && !isHydratingFromCloud && cloudCheckPending === null;
  // Per account: another account signing in starts from "known" again and runs
  // its own first-sign-in check. Safe on mount too: pending is only ever set later,
  // from the async post-login check, never in the same commit as a userId change.
  useEffect(() => { setCloudCheckPending(null); }, [userId]);
  // Whether this flow held the launch gate, so it releases only what it took.
  const pendingHeldGateRef = useRef(false);

  /**
   * Re-derive the team scope and the dashboard from a fresh read.
   *
   * Shared by the initial load and by the refresh that runs when a setup modal
   * closes. Without the second caller, renaming or deleting a team left the
   * pills and the numbers stale until the coach navigated back into Home -
   * including the deleted-team case this is meant to prevent.
   */
  const applyTeamScope = useCallback((
    games: Awaited<ReturnType<typeof getSavedGames>>,
    teamsList: Team[],
    seasonsList: Season[],
    tournamentsList: Tournament[],
    rest: Omit<Parameters<typeof buildHomeSummary>[1], 'teamFilter'>,
  ) => {
    const scope = resolveHomeTeamScope(
      readHomeTeamScope(),
      teamsList.map((team) => team.id),
      mostRecentTeamId(games, DEFAULT_GAME_ID),
    );
    teamScopeRef.current = scope;
    setTeamScope(scope);
    setTeamScopeOptions(buildHomeTeamScopeOptions(teamsList, seasonsList, tournamentsList, {
      futsal: tRef.current('common.gameTypeFutsal', 'Futsal'),
      level: (level) => tRef.current(`common.level${level}` as TranslationKey, level),
    }));
    // The lists also feed the Kilpailut tab's league / tournament cards.
    const args: Parameters<typeof buildHomeSummary> = [games, {
      ...rest,
      seasons: seasonsList,
      tournaments: tournamentsList,
      teamFilter: scope,
    }];
    homeSummaryInputsRef.current = args;
    publishHomeSummaries(args);
    // `t` is read through tRef so a language change cannot rebuild this
    // callback - see the tRef declaration for what that used to cost.
  }, [publishHomeSummaries]);

  // Set by the app-resume refresh (review 4.23): that re-check runs in the
  // background, without the full-screen loading gate. Raising the gate swapped the
  // whole tree for <LoadingScreen>, which UNMOUNTED a live match on every return
  // after 30 s: open dialogs and undo were lost, the clock had to be recovered from
  // its anchor (losing time), and a paused match lost its screen lock.
  const backgroundCheckRef = useRef(false);

  /**
   * Resolves once the fast part of the check is done (the loading gate can
   * lift). `signals` is the slower setup read (teams, competitions, counts) -
   * true when it succeeded - for the setup wizard's gate (review R9).
   */
  const checkAppState = useCallback(async (
    { inBackground = false }: { inBackground?: boolean } = {},
  ): Promise<{ signals: Promise<boolean> } | undefined> => {
    if (!inBackground) setIsCheckingState(true);
    markLaunch('check_app_state_start');
    // Consume the "first check" slot once per page load (boot / WebView recreation),
    // regardless of outcome, so later refreshTrigger re-runs can't auto-resume.
    const isFirstCheck = !didInitialResumeRef.current;
    didInitialResumeRef.current = true;
    try {
      // Run IndexedDB migration to ensure legacy data is converted to IndexedDB.
      // App settings migration happens automatically in getAppSettings() when needed.
      await runMigration();

      // Check for resume capability
      // CRITICAL: Pass userId for user-scoped storage (cloud mode)
      // Without userId, DataStore queries anonymous/legacy storage instead of user's data
      const lastId = await getCurrentGameIdSetting(userId);
      const games = await getSavedGames(userId);
      // The game a "Continue"/resume actually opens: lastId when valid, else the
      // latest game the fallback below selects. The dashboard resume card must
      // use THIS, not the stale lastId.
      let resolvedCurrentId: string | null = null;

      if (lastId && games[lastId]) {
        resolvedCurrentId = lastId;
        setCanResume(true);
        // Extract gameType from last game to prevent field color flash on mount
        // (avoids defaulting to soccer green when last game was futsal blue)
        setLastGameType(games[lastId].gameType);
        // On the first check after launch (boot / OS WebView recreation mid-game),
        // restore straight into a LIVE match (in progress OR at a period break -
        // half-time backgrounding is the common case) instead of dropping the
        // user on the start screen with a "Continue" button.
        let wasInMatch = false;
        try {
          wasInMatch = sessionStorage.getItem('matchops_was_in_match') === '1';
        } catch { /* fall back to the live-game rule */ }
        if (shouldAutoResumeOnLaunch(isFirstCheck, games[lastId]) || (isFirstCheck && wasInMatch)) {
          logger.info('[page.tsx] Live game detected on launch — restoring into the game view');
          setAction('resumeGame');
          setScreen('home');
        }
      } else {
        // Fallback: if currentGameId is missing or stale but there are games, select the latest game
        const ids = Object.keys(games || {}).filter(id => id !== 'unsaved_game');
        if (ids.length > 0) {
          const latestId = getLatestGameId(games);
          if (latestId) {
            resolvedCurrentId = latestId;
            await utilSaveCurrentGameIdSetting(latestId, userId);
            setCanResume(true);
            setLastGameType(games[latestId].gameType);
          } else {
            setCanResume(false);
          }
        } else {
          setCanResume(false);
        }
      }

      // Check if user has any saved games
      // Deep-review fix: the scratch workspace (unsaved_game) is not a saved
      // game - counting it enabled stats rows and flipped first-time mode
      // on a phantom.
      setHasSavedGames(Object.keys(games).filter(id => id !== 'unsaved_game').length > 0);
      // Milestones (D17): first and second game at full time. A no-op for
      // accounts that predate milestone tracking (see recordGameFinished).
      void recordGameFinished(
        userId,
        Object.entries(games).filter(([id, g]) => id !== 'unsaved_game' && g?.gameStatus === 'gameEnd').length,
      );

      // Home view preference + dashboard summary (opt-in dashboard).
      // The Pelit-tab summary (resume/vuosi/recent) derives from settings + the
      // games we just fetched, so build it FAST here; the other tabs' counts +
      // team records are enriched a beat later from the fire-and-forget entity
      // fetch below. Recomputed on every Home re-entry via the checkAppState re-run.
      let homeSettings: Awaited<ReturnType<typeof getAppSettings>> | null = null;
      // One clock read for both, so the date and the time of day agree.
      const { today, nowMinutes } = homeClock();
      try {
        homeSettings = await getAppSettings(userId);
        // Seed the shared settings query with what was just read, so Home's
        // layout (useAppLayout) is known on its first frame - no flash of the
        // other layout while the query would fetch the same row again.
        queryClient.setQueryData([...queryKeys.settings.detail(), userId], homeSettings);
        setAccountWizardSeen(hasSeenSetupWizard(homeSettings.onboardingMilestones));
        const firstArgs: Parameters<typeof buildHomeSummary> = [games, {
          today,
          // Device local time: a match today stays "next" until its kick-off
          // window has passed (isFixtureDayOver), not merely until midnight.
          nowMinutes,
          // Basic layout: the match itself says whether it was played (R2).
          startedDecidesPlayed: resolveAppLayout(homeSettings) === 'basic',
          clubSeasonStartDate: homeSettings.clubSeasonStartDate,
          clubSeasonEndDate: homeSettings.clubSeasonEndDate,
          hasConfiguredSeasonDates: homeSettings.hasConfiguredSeasonDates,
          currentGameId: resolvedCurrentId,
          teamFilter: teamScopeRef.current,
          // The departure time on the next-match card needs both: without a
          // starting point there is nothing to measure from, and the buffer is
          // a real club quantity rather than a number to hardcode.
          startingPoint: asCoordinates(homeSettings.startingPoint),
          arrivalBufferMinutes: homeSettings.arrivalBufferMinutes,
        }];
        homeSummaryInputsRef.current = firstArgs;
        publishHomeSummaries(firstArgs);
      } catch (summaryErr) {
        logger.warn('Failed to build home summary', { error: summaryErr });
        // Unknown whether the wizard was seen: never open it on a guess.
        setAccountWizardSeen(true);
      }

      // Check if user has any players in roster
      // CRITICAL: Pass userId for user-scoped storage (cloud mode)
      // A failed roster read must not fall into the outer catch, which would
      // also hide "Resume" and every other start-screen signal.
      let roster: Player[] = [];
      try {
        roster = await getMasterRoster(userId);
      } catch (rosterErr) {
        logger.warn('Failed to read roster for start screen', { error: rosterErr });
      }
      setHasPlayers(roster.length > 0);

      // Recommended-setup signals for the Start Screen card.
      // teamLinkedGame uses the already-loaded games (synchronous). The extra reads
      // are fire-and-forget — NOT awaited — so they never add to boot latency; the
      // card simply populates a beat later when they resolve.
      setHasTeamLinkedGame(
        Object.values(games || {}).some(
          (g) => !!g?.teamId && g.teamId !== '' && g.teamId !== 'External'
        )
      );
      const signals = Promise.all([
        getSeasons(userId), getTournaments(userId), getTeams(userId), getAllPersonnel(userId),
        // A failed drill read must not drop the other signals with it: it counts
        // as "has training data" - unknown is not empty, so no setup wizard.
        readPlanSignals(userId), readHasTrainingData(userId).catch((err) => {
          logger.warn('Failed to read training data for setup signals', { error: err });
          return true;
        }),
      ])
        .then(([seasonsList, tournamentsList, teamsList, personnel, planSignals, trainingData]) => {
          setHasTrainingData(trainingData);
          // Planning-first milestones: first/second plan and second game, each
          // stamped with its own creation time (a no-op for older accounts).
          void recordCreationMilestones(
            userId,
            Object.entries(games)
              .filter(([id]) => id !== 'unsaved_game')
              .map(([id, g]) => gameCreatedAtMs(id, g)),
            planSignals.planCreatedAts,
          );
          const planOrder = planSignals.order;
          if (planSignals.hasPlan !== undefined) setHasPlan(planSignals.hasPlan);
          setHasCompetition(seasonsList.length > 0 || tournamentsList.length > 0);
          setHasTeam(teamsList.length > 0);
          // Enrich the dashboard summary with entity counts + team names (for the
          // Joukkue/Kilpailut/Tilastot tabs). Rebuilt with the same inputs as the
          // fast Pelit build above, plus the entity data now available.
          // Closes over roster/resolvedCurrentId/today/homeSettings from THIS
          // checkAppState call; single-tab usage means no interleave race in
          // practice (a stale enrichment would at worst show counts a beat old).
          if (homeSettings) {
            applyTeamScope(games, teamsList, seasonsList, tournamentsList, {
              today,
              nowMinutes,
              startedDecidesPlayed: resolveAppLayout(homeSettings) === 'basic',
              clubSeasonStartDate: homeSettings.clubSeasonStartDate,
              clubSeasonEndDate: homeSettings.clubSeasonEndDate,
              hasConfiguredSeasonDates: homeSettings.hasConfiguredSeasonDates,
              currentGameId: resolvedCurrentId,
              startingPoint: asCoordinates(homeSettings.startingPoint),
              arrivalBufferMinutes: homeSettings.arrivalBufferMinutes,
              roster,
              teamsCount: teamsList.length,
              personnelCount: personnel.length,
              seasonsCount: seasonsList.length,
              tournamentsCount: tournamentsList.length,
              planOrder,
            })
          }
          return true;
        })
        .catch((setupErr) => {
          logger.warn('Failed to compute recommended-setup signals', { error: setupErr });
          return false;
        });
      return { signals };
    } catch (error) {
      logger.warn('Failed to check initial game state', { error });
      // A background re-check (app resume) that fails - a transient IndexedDB error
      // on mobile - keeps the last known values instead of blanking them under a
      // mounted match; the next refresh corrects them.
      if (inBackground) return;
      setCanResume(false);
      setHasSavedGames(false);
      setHasPlayers(false);
      setHasCompetition(false);
      setHasTeam(false);
      setHasTeamLinkedGame(false);
      setHasPlan(false);
    } finally {
      markLaunch('check_app_state_end');
      setIsCheckingState(false);
    }
  }, [userId, setAction, applyTeamScope, publishHomeSummaries, queryClient]);

  const handleGoToStartScreen = useCallback(() => setScreen('start'), []);

  // Targeted refresh of the recommended-setup signals after a setup modal
  // closes. Reads directly and sets state WITHOUT the full checkAppState
  // round-trip (no loading-screen flash). NOT gated on isFirstTimeUser: the
  // Start Screen wants fresh signals (hasTeam / hasTeamLinkedGame) even after
  // the account stops being empty.

  const refreshSetupSignals = useCallback(async () => {
    try {
      const [roster, games, seasonsList, tournamentsList, teamsList, personnel, planSignals] = await Promise.all([
        // Guarded on its own: a transient roster read failure must not cancel
        // the rest of this refresh (null = unknown, keep what is shown).
        getMasterRoster(userId).catch((rosterErr) => {
          logger.warn('Failed to read roster for setup signals', { error: rosterErr });
          return null;
        }),
        getSavedGames(userId),
        getSeasons(userId),
        getTournaments(userId),
        getTeams(userId),
        // Read here too: this refresh also runs after the personnel manager
        // closes, and the dashboard counts every entity, not only teams.
        getAllPersonnel(userId),
        // Games created from a plan follow the plan's order on Home.
        readPlanSignals(userId),
      ]);
      const planOrder = planSignals.order;
      if (planSignals.hasPlan !== undefined) setHasPlan(planSignals.hasPlan);
      // Plans and games made since boot reach their milestones here too (the
      // boot read only sees what existed at launch).
      void recordCreationMilestones(
        userId,
        Object.entries(games)
          .filter(([id]) => id !== 'unsaved_game')
          .map(([id, g]) => gameCreatedAtMs(id, g)),
        planSignals.planCreatedAts,
      );
      if (roster) setHasPlayers(roster.length > 0);
      // Also refreshed here so a cloud pull that brought or removed games updates
      // first-time mode and the stats rows (the scratch workspace is not a game).
      setHasSavedGames(Object.keys(games).filter((id) => id !== 'unsaved_game').length > 0);
      // The venue book learns here, and only here: every match that exists
      // adds or refreshes an entry, and a deleted match takes nothing away.
      // Written only when something moved, then the settings query is
      // invalidated so the venue fields see the new entry without a reload.
      const settings = await getAppSettings(userId);
      const learned = learnVenues(settings.knownVenues, Object.values(games || {}));
      if (learned.changed) {
        await updateAppSettings({ knownVenues: learned.book }, userId);
        await queryClient.invalidateQueries({ queryKey: [...queryKeys.settings.detail(), userId] });
      }
      setHasCompetition(seasonsList.length > 0 || tournamentsList.length > 0);
      setHasTeam(teamsList.length > 0);
      // Best effort here: a failed read keeps the last known value.
      void readHasTrainingData(userId).then(setHasTrainingData).catch((err) => {
        logger.warn('Failed to read training data for setup signals', { error: err });
      });
      setHasTeamLinkedGame(
        Object.values(games || {}).some(
          (g) => !!g?.teamId && g.teamId !== '' && g.teamId !== 'External'
        )
      );
      // Teams may have been renamed, added or deleted in the modal that just
      // closed, so the pills and the numbers have to follow. Every count, not
      // just teams: this same path runs after managing seasons, tournaments and
      // personnel, and leaving those stale is the staleness this set out to end.
      // SETTINGS TOO (owner, 2026-09-21). The coach tapped "Aseta lähtöpaikka"
      // on the next-match card, set it in Settings, came back - and the card
      // still had no departure time until a reload. The summary inputs that
      // come from settings were read once at boot and carried forward here
      // unchanged. Every refresh now re-reads them, so a change made in
      // Settings is on the card the moment the modal closes.
      const prev = homeSummaryInputsRef.current;
      if (prev) {
        applyTeamScope(games, teamsList, seasonsList, tournamentsList, {
          ...prev[1],
          // NOW, not the clock of the boot that stored prev: carried forward,
          // a match whose kick-off window had passed (or that the coach just
          // re-dated) kept being judged against that old time on every
          // return to Home.
          ...homeClock(),
          // The layout can have changed in Settings ("Kaikki toiminnot").
          startedDecidesPlayed: resolveAppLayout(settings) === 'basic',
          clubSeasonStartDate: settings.clubSeasonStartDate,
          clubSeasonEndDate: settings.clubSeasonEndDate,
          hasConfiguredSeasonDates: settings.hasConfiguredSeasonDates,
          startingPoint: asCoordinates(settings.startingPoint),
          arrivalBufferMinutes: settings.arrivalBufferMinutes,
          ...(roster ? { roster } : {}),
          teamsCount: teamsList.length,
          seasonsCount: seasonsList.length,
          tournamentsCount: tournamentsList.length,
          personnelCount: personnel.length,
          ...(planOrder ? { planOrder } : {}),
        });
      }
    } catch (err) {
      logger.warn('Failed to refresh setup signals', { error: err });
    }
  }, [userId, applyTeamScope, queryClient]);
  // For the background cloud pull (an effect that must not re-run when this changes).
  const refreshSetupSignalsRef = useRef(refreshSetupSignals);
  useEffect(() => { refreshSetupSignalsRef.current = refreshSetupSignals; }, [refreshSetupSignals]);

  // Keep trying the first sign-in's cloud check and pull until they succeed
  // (review 7.3). Only on success is the migration flag set.
  const pendingCloudPull = usePendingCloudPull({
    pending: cloudCheckPending !== null,
    userId,
    onPulled: async () => {
      await queryClient.refetchQueries({ type: 'all' }).catch((err) => {
        logger.warn('[page.tsx] Refetch after pending cloud pull failed:', err);
      });
      await refreshSetupSignalsRef.current();
      // Worked: a later failure in this tab gets its one recovery reload again.
      clearReloadOnce('cloudHydration');
    },
    onResolved: (resolvedUserId) => {
      if (cloudCheckPending === 'cloud') setMigrationCompleted(resolvedUserId);
      setCloudCheckPending(null);
      if (pendingHeldGateRef.current) {
        pendingHeldGateRef.current = false;
        launchPullGate.pullFinished();
      }
    },
  });

  // 3.1: hardware back mirrors "Koti" - with the match on screen and no
  // modal open, back returns to Home instead of leaving the app. Registered
  // at PAGE level (not inside HomePage) so enterMatch's key-bump remounts
  // don't re-push history entries; modals opened later stack ABOVE this
  // entry, so back still closes the topmost modal first.
  useModalHardwareBack(screen === 'home', handleGoToStartScreen);

  // handleDataImportSuccess removed (L.0b): the SettingsModal prop it fed was
  // dead - backup restore uses a full page reload, not a state refresh.

  // ============================================================================
  // WELCOME SCREEN HANDLERS (First-Install Onboarding)
  // ============================================================================

  // Check if welcome screen should be shown on mount
  // NOTE: This effect runs once on initial mount, before any auth/migration logic.
  // The empty dependency array ensures it only checks the localStorage flag once.
  // Other flows (auth, migration) run after this check completes.
  useEffect(() => {
    // Only check on client side
    if (typeof window === 'undefined') return;

    // The rules live in getFirstLaunchRoute (unit-tested).
    const route = getFirstLaunchRoute();

    // An explicit stored local choice is an EXISTING local user - never
    // force-switch them (owner 2026-12-01); they get the invitation instead.
    if (route === 'stay-local') {
      logger.info('[page.tsx] Stored local mode without welcome flag - existing local user, staying local');
      setWelcomeSeen();
      return;
    }

    // Cloud required (web or Play): skip the dead WelcomeScreen, auto-enable
    // cloud mode. On success: setWelcomeSeen() + reload (→ LoginScreen with
    // sign-in / sign-up only). On failure (shouldn't happen - the route requires
    // isCloudAvailable()): fall through to the welcome screen (hideLocalModeOptions).
    if (route === 'cloud-sign-in') {
      logger.info('[page.tsx] Cloud-only first install - auto-enabling cloud mode');
      const enabled = enableCloudMode();
      if (enabled) {
        const welcomed = setWelcomeSeen();
        if (!welcomed) {
          // setWelcomeSeen() localStorage write failed — do NOT reload or we'd loop.
          // Fall through to welcome screen with hideLocalModeOptions.
          logger.error('[page.tsx] Cloud-only first install - setWelcomeSeen() failed, skipping reload to prevent loop');
        } else {
          window.location.reload();
          return; // Reload initiated — skip further checks
        }
      } else {
        // enableCloudMode() failed — unexpected since the route requires isCloudAvailable()
        logger.error('[page.tsx] Cloud-only first install - enableCloudMode() failed unexpectedly');
      }
      // Fall through to welcome screen below
    }

    // Show welcome screen if user hasn't seen it yet
    if (!hasSeenWelcome()) {
      logger.info('[page.tsx] First install detected - showing welcome screen');
      setShowWelcome(true);
    }
  }, []);

  // Handle "Start Fresh" (local mode) from welcome screen
  const handleWelcomeStartLocal = useCallback(() => {
    logger.info('[page.tsx] Welcome: User chose local mode');

    // Explicitly ensure we're in local mode
    // This handles edge cases where mode might be 'cloud' from previous sessions
    const result = disableCloudMode();
    if (!result.success) {
      // Should rarely happen, log but continue
      logger.warn('[page.tsx] Failed to ensure local mode:', result.message);
    }

    // Only set welcome flag AFTER mode switch confirmed (prevents stuck state if localStorage fails)
    setWelcomeSeen();

    // If mode was cloud, reload to reinitialize in local mode
    // Otherwise just hide welcome screen
    if (mode === 'cloud') {
      logger.info('[page.tsx] Mode was cloud, reloading to switch to local');
      setTransitionMessage(t('page.switchingToLocalMode', 'Switching to local mode...'));
      setTimeout(() => {
        try {
          window.location.reload();
        } catch (error) {
          setTransitionMessage(null);
          logger.error('[page.tsx] Reload blocked', error);
          showToast(t('page.refreshPageManually', 'Please refresh the page manually'), 'error');
        }
      }, FORCE_RELOAD_NOTIFICATION_DELAY_MS);
    } else {
      setShowWelcome(false);
      // Mode is already 'local', proceed to app state check
      setRefreshTrigger(prev => prev + 1);
    }
  }, [mode, showToast, t]);

  // Handle "Use Cloud Sync" from welcome screen
  // This ENABLES cloud mode AND shows login - clear intent, no confusion
  const handleWelcomeUseCloudSync = useCallback(() => {
    logger.info('[page.tsx] Welcome: User chose cloud sync - enabling cloud mode');

    // Enable cloud mode first (synchronous, returns boolean)
    const success = enableCloudMode();

    if (!success) {
      logger.error('[page.tsx] Failed to enable cloud mode');
      showToast(t('page.cloudSyncNotAvailable', 'Cloud sync is not available'), 'error');
      return;
    }

    // Only set welcome seen AFTER successful enable
    setWelcomeSeen();

    logger.info('[page.tsx] Cloud mode enabled, reloading...');

    // Reload to enter cloud mode - LoginScreen will show automatically
    setTransitionMessage(t('page.cloudModeEnabledReloading', 'Cloud mode enabled. Reloading...'));
    setTimeout(() => {
      window.location.reload();
    }, FORCE_RELOAD_NOTIFICATION_DELAY_MS);
  }, [showToast, t]);

  // Handle "Import Backup" from welcome screen
  // Import backup puts user in local mode (same as "Start Fresh")
  const handleWelcomeImportBackup = useCallback(async () => {
    logger.info('[page.tsx] Welcome: User chose to import backup');
    setIsImportingBackup(true);

    try {
      // Note: userId will be undefined for welcome screen imports (user not authenticated yet)
      // This correctly imports into legacy storage; user can migrate after signing in
      const result = await importFromFilePicker(showToast, userId);

      if (result.success) {
        logger.info('[page.tsx] Welcome: Backup import succeeded');
        // Set welcome flag and hide screen before reload
        setWelcomeSeen();
        setShowWelcome(false);

        // Ensure local mode - imported backups are local data, not cloud data
        // This handles edge cases where mode might be 'cloud' from env or previous sessions
        const modeResult = disableCloudMode();
        if (!modeResult.success) {
          logger.warn('[page.tsx] Failed to ensure local mode after import:', modeResult.message);
        }

        // Show transition overlay while reloading
        setTransitionMessage(t('page.importSucceededReloading', 'Import complete. Loading...'));
        try {
          window.location.reload();
        } catch (reloadError) {
          // Reload blocked - clear flag so user can retry after manual refresh
          setTransitionMessage(null);
          clearWelcomeSeen();
          setShowWelcome(true);
          logger.error('[page.tsx] Reload blocked after import', reloadError);
          showToast(t('page.importSucceededRefresh', 'Import succeeded. Please refresh the page manually.'), 'info');
        }
      } else if (result.cancelled) {
        logger.info('[page.tsx] Welcome: User cancelled import');
        // Stay on welcome screen - user can try again or choose different option
      } else {
        logger.warn('[page.tsx] Welcome: Import failed:', result.error);
        showToast(result.error || t('page.failedToImportBackup', 'Failed to import backup'), 'error');
        // Stay on welcome screen
      }
    } catch (error) {
      logger.error('[page.tsx] Welcome: Import error:', error);
      showToast(t('page.failedToImportBackup', 'Failed to import backup'), 'error');
    } finally {
      setIsImportingBackup(false);
    }
  }, [showToast, t, userId]);

  // Handle "Back" from LoginScreen - return to WelcomeScreen
  const handleLoginBack = useCallback(() => {
    logger.info('[page.tsx] Login: User clicked back, returning to welcome screen');
    setShowWelcome(true);
  }, []);

  // Handle "Use without account" from LoginScreen - switch to local mode
  const handleLoginUseLocalMode = useCallback(() => {
    logger.info('[page.tsx] Login: User chose local mode');
    const result = disableCloudMode();
    if (result.success) {
      clearCloudSwitchFromLocal();
      // They just chose to stay on this device: no invitation straight back.
      snoozeCloudInvitation();
      // Local mode enabled - reload to re-initialize AuthProvider in local mode
      setWelcomeSeen();
      setTransitionMessage(t('page.localModeEnabledReloading', 'Local mode enabled. Reloading...'));
      setTimeout(() => {
        try {
          window.location.reload();
        } catch (error) {
          setTransitionMessage(null);
          clearWelcomeSeen();
          logger.error('[page.tsx] Reload blocked', error);
          showToast(t('page.refreshPageManuallyContinue', 'Please refresh the page manually to continue'), 'error');
        }
      }, FORCE_RELOAD_NOTIFICATION_DELAY_MS);
    } else {
      logger.error('[page.tsx] Failed to switch to local mode:', result.message);
      showToast(t('page.failedToSwitchLocalMode', 'Failed to switch to local mode'), 'error');
    }
  }, [showToast, t]);

  // Actually enable cloud sync (called after premium check passes)
  const executeEnableCloudSync = useCallback(() => {
    logger.info('[page.tsx] StartScreen: Enabling cloud sync');
    const success = enableCloudMode();
    if (success) {
      // From local mode: keep a way back until they sign in (review 7.4).
      markCloudSwitchFromLocal();
      setTransitionMessage(t('page.cloudModeEnabledReloading', 'Cloud mode enabled. Reloading...'));
      setTimeout(() => {
        try {
          window.location.reload();
        } catch (error) {
          setTransitionMessage(null);
          logger.error('[page.tsx] Reload blocked', error);
          showToast(t('page.refreshPageManuallyContinue', 'Please refresh the page manually to continue'), 'error');
        }
      }, FORCE_RELOAD_NOTIFICATION_DELAY_MS);
    } else {
      showToast(t('page.cloudSyncNotAvailable', 'Cloud sync is not available'), 'error');
    }
  }, [showToast, t]);

  // Handle "Enable Cloud Sync" from StartScreen (local mode users)
  // No premium gate - account creation is free, subscription only required for active sync
  const handleEnableCloudSync = useCallback(() => {
    logger.info('[page.tsx] StartScreen: User chose to enable cloud sync');
    // Set flag so we check premium status after login and show upgrade modal if needed
    setPendingPostLoginCheck();
    executeEnableCloudSync();
  }, [executeEnableCloudSync]);

  // Handle "Sign in as existing subscriber" from StartScreen (desktop only)
  // Enables cloud mode and reloads to show LoginScreen (subscription verified after login)
  const handleSignInExistingSubscriber = useCallback(() => {
    logger.info('[page.tsx] StartScreen: Existing subscriber signing in (desktop)');
    // Set flag to check premium status after login (even for existing subscribers, verify their status)
    setPendingPostLoginCheck();
    executeEnableCloudSync();
  }, [executeEnableCloudSync]);

  // Re-run checkAppState when:
  // - Component mounts (initial load)
  // - refreshTrigger changes (data import, app resume)
  // - isAuthenticated changes (user signs in/out in cloud mode)
  // - userId changes (ensures we have user ID for user-scoped storage)
  // In cloud mode, checkAppState() needs auth AND userId to access DataStore
  useEffect(() => {
    // Consumed on every run, so a resume flag can never leak into a later check
    // (e.g. the one after signing in), which must show the loading gate.
    const inBackground = backgroundCheckRef.current;
    backgroundCheckRef.current = false;

    // Skip if auth is still loading
    if (isAuthLoading) return;
    // Not before this tab is known to own the app, and never in a blocked tab
    // (review 7.19): it showed "Already open" but still migrated and read storage.
    if (!tabMayBoot) return;

    // In cloud mode, only check state when authenticated AND userId is available
    // userId is required for user-scoped storage queries
    if (mode === 'cloud') {
      if (!isAuthenticated) {
        // Clear loading state so LoginScreen can render instead of spinner
        setIsCheckingState(false);
        return;
      }
      // CRITICAL: Wait for userId to be available before checking app state
      // Without this, getSavedGames(undefined) queries wrong storage
      if (!userId) {
        logger.debug('[page.tsx] checkAppState: waiting for userId');
        return;
      }
      // Mark that checkAppState is being triggered post-login
      // This allows the postLoginCheckComplete effect to know it's safe to proceed
      checkAppStateTriggeredRef.current = true;
    }

    const checkKey = `${userId ?? 'local'}:${refreshTrigger}`;
    const run = checkAppState({ inBackground });
    void run.finally(() => setStateCheckedFor(checkKey));
    // The setup read lands later (review R9): the wizard waits for it too.
    void run
      .then((result) => result?.signals)
      .then((ok) => {
        if (ok) setSetupSignalsCheckedFor(checkKey);
      })
      .catch(() => undefined);
  }, [checkAppState, refreshTrigger, isAuthenticated, isAuthLoading, mode, userId, tabMayBoot]);

  // Re-check the start state on returning from a match - in the background, without
  // the loading screen (see the hook).
  useRecheckOnLeavingMatch(screen, checkAppState);

  // Reset state when user signs out
  // This ensures the loading screen and start screen show again on next sign-in
  useEffect(() => {
    if (!userId) {
      setPostLoginCheckComplete(false);
      checkAppStateTriggeredRef.current = false;
      setScreen('start');
      // Planner open-state lives in ModalProvider now (L.3c); the provider's
      // own sign-out effect (keyed on currentUserId) closes it.
    }
  }, [userId]);

  // Mark post-login check complete when checkAppState finishes
  // This ensures we don't clear the loading screen until data is actually loaded
  // The migration check effect may trigger checkAppState via refreshTrigger,
  // and we need to wait for that to complete before showing the app
  //
  // CRITICAL: We must detect the transition from isCheckingState=true to isCheckingState=false,
  // not just isCheckingState=false. This is because in React 18+, state updates are batched,
  // so during the first effect cycle after login:
  //   1. Effect at line ~376 runs, sets checkAppStateTriggeredRef=true, calls checkAppState()
  //   2. checkAppState() calls setIsCheckingState(true) - but state update is BATCHED
  //   3. This effect runs in the SAME cycle, isCheckingState is still FALSE from before!
  //   4. Without the transition check, postLoginCheckComplete would be set immediately (BUG!)
  // Track isCheckingState transitions for debugging
  // NOTE: In cloud mode, postLoginCheckComplete is set by the migration check effect,
  // NOT here. This is because checkAppState reads from LOCAL storage (which may be empty),
  // but we need to wait for cloud data to be HYDRATED before showing the app.
  // The migration check effect handles:
  // - Checking if cloud has data
  // - Hydrating local storage from cloud if needed
  // - Setting postLoginCheckComplete(true) when data is ready
  useEffect(() => {
    // Capture previous value and update ref for next render
    const wasChecking = prevIsCheckingStateRef.current;
    prevIsCheckingStateRef.current = isCheckingState;

    // Log the transition for debugging
    if (wasChecking && !isCheckingState && mode === 'cloud') {
      logger.info('[page.tsx] checkAppState completed - waiting for migration/hydration check to set postLoginCheckComplete');
    }
  }, [mode, isCheckingState]);

  // Review 3.2: the automatic copy of the anonymous (pre-sign-in) data into a signed-in
  // account (migrateLegacyData) no longer runs. It uploaded that data before the
  // migration wizard asked, so the wizard's "Discard" could not keep it out of the
  // account. The wizard below is now the one path, and it asks first.

  /**
   * The background cloud -> local pull for an account whose data is already on this
   * device (migration flag set): check the cloud, hydrate, refresh what is shown.
   * Runs at launch (migration check below) and again when the app returns from a long
   * background stay (handleAppResume) - sync is push-only, so this is the only way
   * another device's edits reach this one.
   *
   * The caller marks the launch-pull gate as pending first (pullStarted / rearm);
   * this ends it however the pull ends. One pull at a time: a call while one runs
   * returns at once, and the running pull's end releases the gate.
   */
  const backgroundPullRunningRef = useRef(false);
  const { pullFinished: launchPullFinished } = launchPullGate;
  const runBackgroundCloudPull = useCallback(async (forUserId: string) => {
    if (backgroundPullRunningRef.current) return;
    backgroundPullRunningRef.current = true;
    try {
      const { hasCloudData, hydrateLocalFromCloudWithRetry, hydrationChangedAnything } = await import('@/services/reverseMigrationService');
      const cloudResult = await hasCloudData();
      if (cloudResult.checkFailed) {
        logger.warn('[page.tsx] Background cloud check failed:', cloudResult.error);
        return;
      }
      if (!cloudResult.hasData) {
        logger.info('[page.tsx] Background cloud check: no cloud data');
        return;
      }

      logger.info('[page.tsx] Background cloud check: cloud has data, starting hydration...');
      // Tell the UI that "no local data" means "not yet", not "new coach".
      setIsHydratingFromCloud(true);
      const hydrationResult = await hydrateLocalFromCloudWithRetry(forUserId);

      if (hydrationResult.success) {
        const totalSkipped = (hydrationResult.skipped?.games || 0) +
          (hydrationResult.skipped?.players || 0) +
          (hydrationResult.skipped?.teams || 0);

        logger.info('[page.tsx] Background hydration complete', {
          imported: hydrationResult.counts,
          skipped: hydrationResult.skipped,
        });

        // Refresh queries if we imported something - but don't show toast
        // Background sync should be seamless; the user doesn't need to be notified
        // NOTE: Only call refetchQueries(), NOT setRefreshTrigger() - the latter
        // triggers checkAppState which shows a loading screen, breaking the seamless UX
        //
        // Any changed type counts, removals included (reviews 3.3, 3.5). Awaited and
        // including inactive queries: a match held by the launch-pull gate mounts
        // after this and must read the pulled data, not a stale cache.
        if (hydrationChangedAnything(hydrationResult)) {
          logger.info('[page.tsx] Background hydration: imported data, refreshing queries silently');
          await queryClient.refetchQueries({ type: 'all' }).catch(err => {
            logger.warn('[page.tsx] Background hydration refetch failed:', err);
          });
          // Start/Home also show page-owned state (setup signals, dashboard
          // summary) that is computed from storage, not from the queries.
          await refreshSetupSignalsRef.current();
        } else if (totalSkipped > 0) {
          logger.info('[page.tsx] Background hydration: no new data (local was already up-to-date)');
        }
      } else {
        logger.warn('[page.tsx] Background hydration failed', { errors: hydrationResult.errors });
      }
    } catch (err) {
      logger.error('[page.tsx] Background cloud sync exception:', err);
    } finally {
      // Lowered however hydration ended. Leaving it raised on failure
      // would hide onboarding from a coach who genuinely has nothing.
      setIsHydratingFromCloud(false);
      backgroundPullRunningRef.current = false;
      launchPullFinished();
    }
  }, [queryClient, launchPullFinished]);

  // Check if migration wizard should be shown (cloud mode only, post-authentication)
  // This runs once when the user first authenticates in cloud mode
  // Uses ref to prevent race conditions without causing effect re-runs
  useEffect(() => {
    // Only check in cloud mode when authenticated
    if (mode !== 'cloud' || !isAuthenticated || !userId) {
      // Reset ref when conditions aren't met (allows re-check on sign in)
      migrationCheckInitiatedRef.current = false;
      return;
    }

    // A blocked tab stays passive (review 7.19): this hydrates the user's local
    // store from the cloud - removals included - which the owning tab is doing.
    if (!tabMayBoot) return;

    // Wait for subscription status to load before checking migration
    // This ensures the post-login subscription check runs first
    if (isSubscriptionLoading) {
      return;
    }

    // Skip if there's a pending post-login check (subscription check hasn't passed yet)
    // This ensures we don't show migration wizard until user has verified subscription
    if (pendingPostLoginCheckState) {
      logger.info('[page.tsx] Migration check: waiting for post-login subscription check to complete');
      return;
    }

    // Skip migration wizard if user has no active subscription
    // Account is free, but sync requires subscription. Without subscription:
    // - Sync is paused (CloudSyncSection shows subscription banner)
    // - Migration is pointless (data won't sync until they subscribe)
    // - User can subscribe anytime and migration will be offered then
    if (!hasActiveSubscription) {
      logger.info('[page.tsx] Migration check: skipping - user has no active subscription');
      // Mark post-login check complete so user can proceed to app
      setPostLoginCheckComplete(true);
      return;
    }

    // Skip if check already initiated this session (ref prevents race conditions)
    if (migrationCheckInitiatedRef.current) return;

    // Mark as initiated before async work
    migrationCheckInitiatedRef.current = true;

    const checkMigrationNeeded = async () => {
      try {
        // Migration already completed for this user - but we still need to check
        // if local data is complete. On a new device, after clearing IndexedDB,
        // or when cloud has more data than local (e.g., synced from another device),
        // we need to hydrate from cloud.
        const migrationFlagSet = hasMigrationCompleted(userId);
        logger.info('[page.tsx] Migration flag check', {
          userId: userId?.slice(0, 8) + '...',
          migrationFlagSet,
        });
        Sentry.addBreadcrumb({
          category: 'migration',
          message: `Migration flag check: ${migrationFlagSet ? 'SET' : 'NOT SET'}`,
          level: migrationFlagSet ? 'info' : 'warning',
          data: { userId: userId?.slice(0, 8), migrationFlagSet },
        });

        if (migrationFlagSet) {
          logger.info('[page.tsx] Migration already completed for this user, letting user proceed immediately');

          // PERFORMANCE FIX: Let user proceed IMMEDIATELY with local data.
          // Run cloud check + hydration entirely in background (non-blocking).
          // This eliminates the startup delay from hasCloudData() network call.
          //
          // The tradeoff: if local is empty (new device), user briefly sees empty state
          // before data loads. But this is rare and better than making ALL users wait.
          // Mark the pull as running BEFORE releasing the post-login check, so the
          // launch-pull gate does not open in between (review 3.5).
          launchPullGate.pullStarted();
          setPostLoginCheckComplete(true);

          // Refetch queries to load LOCAL data immediately
          // NOTE: Only call refetchQueries(), NOT setRefreshTrigger() - the latter
          // triggers checkAppState which sets isCheckingState=true, bringing back the loading screen
          queryClient.refetchQueries().catch(refetchError => {
            logger.warn('[page.tsx] Query refetch failed (non-blocking):', refetchError);
          });

          // Run cloud check + hydration entirely in background (fire and forget)
          void runBackgroundCloudPull(userId);

          return;
        }

        // Review 3.2: the wizard decides what happens to the anonymous (pre-sign-in)
        // data on this browser - nothing reaches the account without the coach's yes.
        // The rules live in decidePreSignInOffer (unit-tested).
        {
          const { decidePreSignInOffer } = await import('@/services/migrationService');
          let decision: Awaited<ReturnType<typeof decidePreSignInOffer>> | null = null;
          try {
            decision = await decidePreSignInOffer(userId);
          } catch (error) {
            logger.warn('[page.tsx] Failed to check the pre-sign-in data:', error);
          }
          if (decision === 'retry-quietly') {
            logger.info('[page.tsx] Pre-sign-in data check: cloud not ready - will retry when ready');
            migrationCheckInitiatedRef.current = false; // Allow retry
            // Don't set postLoginCheckComplete - keep loading screen visible (as below)
            return;
          }
          if (decision === null) {
            // M8: a failed read must not silently decide anything - tell the user,
            // allow a retry, set no flag.
            showToast(
              t('page.couldNotCheckLocalData', 'Could not check for local data. Please refresh the page to try again.'),
              'info'
            );
            migrationCheckInitiatedRef.current = false;
            // Not known yet (review 7.3): no new-coach wizard on an empty device.
            setCloudCheckPending('unverified');
            setPostLoginCheckComplete(true);
            return;
          }
          if (decision === 'offer') {
            logger.info('[page.tsx] Pre-sign-in data found, showing migration wizard');
            setShowMigrationWizard(true);
            // Mark post-login check complete - wizard handles its own loading
            setPostLoginCheckComplete(true);
            return;
          }
          // Deep-review B1: otherwise always run the cloud check - sync is push-only,
          // so this hydration is the ONLY cloud->local pull.
          logger.info('[page.tsx] Nothing to offer from pre-sign-in data - checking the cloud');
        }
        {
          const { hasCloudDataWithRetry, hydrateLocalFromCloudWithRetry, isAuthNotReadyError } = await import('@/services/reverseMigrationService');
          // A few quick retries first: one failed count on a flaky network used to
          // end this check (review 7.3).
          const cloudResult = await hasCloudDataWithRetry();
          if (cloudResult.checkFailed) {
            // Cloud check failed - check if it's a transient error that should retry
            const isAuthError = cloudResult.error?.includes('Not authenticated') ||
                               cloudResult.error?.includes('auth') ||
                               cloudResult.error?.includes('sign in');
            // AbortError happens during account switch when previous requests are cancelled
            // Treat it as transient - the new auth state will be ready soon
            // Build: 2026-02-04-v2
            const isAbortError = cloudResult.error?.includes('AbortError') ||
                                cloudResult.error?.includes('signal is aborted');

            if (isAuthError || isAbortError) {
              // Auth not ready or request aborted - don't proceed, allow retry on next effect cycle
              // This happens when the migration check runs before Supabase session is established,
              // or during account switch when old requests are being cancelled
              logger.info('[page.tsx] Cloud check failed (transient) - will retry when ready', {
                isAuthError,
                isAbortError,
                error: cloudResult.error,
              });
              migrationCheckInitiatedRef.current = false; // Allow retry
              // Don't set postLoginCheckComplete - keep loading screen visible
              return;
            }

            // Non-auth failure (network, etc) - let them in, but as "not known yet"
            // (review 7.3): no migration flag, no new-coach wizard, and the check
            // keeps retrying in the background until it knows.
            logger.warn('[page.tsx] Failed to check cloud data:', cloudResult.error);
            showToast(
              t('page.couldNotCheckCloudData', 'Could not check cloud data. Your data will load automatically.'),
              'info'
            );
            setCloudCheckPending('cloud');
            // A match opened meanwhile waits (up to 8 s) for the pull, as on the
            // flag-set path (review 3.5). Same step as the release below.
            pendingHeldGateRef.current = true;
            launchPullGate.pullStarted();
            // Mark post-login check complete
            setPostLoginCheckComplete(true);
          } else if (cloudResult.hasData) {
            // Cloud has data but local is empty - hydrate local storage from cloud
            // This handles the "new device login" scenario where user has
            // cloud data but empty local device. We must download cloud data
            // to local storage first, then refetch queries to update UI.
            logger.info('[page.tsx] Cloud has data, hydrating local storage from cloud...');
            const hydrationResult = await hydrateLocalFromCloudWithRetry(userId);

            if (hydrationResult.success) {
              logger.info('[page.tsx] Hydration successful, refreshing queries', {
                counts: hydrationResult.counts,
              });
              await queryClient.refetchQueries();
              setRefreshTrigger(prev => prev + 1);
              // Worked, so a later failure in this same tab still gets its one
              // recovery reload rather than inheriting a spent attempt.
              clearReloadOnce('cloudHydration');
              logger.info('[page.tsx] Setting migration completed flag after successful hydration', {
                userId: userId?.slice(0, 8) + '...',
              });
              const flagSetSuccess = setMigrationCompleted(userId);
              Sentry.addBreadcrumb({
                category: 'migration',
                message: `Migration flag SET after hydration: ${flagSetSuccess ? 'success' : 'FAILED'}`,
                level: flagSetSuccess ? 'info' : 'error',
                data: { userId: userId?.slice(0, 8), flagSetSuccess },
              });
              // Mark post-login check complete
              setPostLoginCheckComplete(true);
            } else {
              // Check if failure was due to auth
              const hasAuthError = isAuthNotReadyError(hydrationResult.errors);

              if (hasAuthError) {
                // Auth not ready - allow retry
                logger.info('[page.tsx] Hydration failed due to auth - will retry when auth is ready');
                migrationCheckInitiatedRef.current = false;
                return;
              }

              // Every retry is spent by now, so this is worth a real report: the
              // reason lives only in `errors`, which is exactly what was missing
              // the last time this had to be diagnosed from a screenshot.
              logger.error('[page.tsx] Hydration failed after retries', { errors: hydrationResult.errors });
              Sentry.captureMessage('Cloud hydration failed after retries', {
                level: 'error',
                extra: { errors: hydrationResult.errors, userId: userId?.slice(0, 8) },
              });

              // THE RETRIES CANNOT WIN THIS ONE. Observed on a first sign-in:
              // every attempt fails and closing the app fixes it, which means
              // the broken thing is the page rather than the call - so running
              // the call again in the same page was never going to help. Do
              // the reload the coach would otherwise do by hand.
              //
              // Deliberately BEFORE setMigrationCompleted: leaving the flag
              // unset means the fresh page runs this same blocking path again
              // and has the data in hand before any UI appears, rather than
              // letting the user in on an empty local store and filling it
              // silently behind them.
              if (claimReloadAttempt('cloudHydration')) {
                reloadApp();
                return;
              }
              // On a Vercel preview, put the actual reason on screen. This
              // failure only reproduces on a device - a phone signing in on a
              // fresh origin - where no console is reachable, so the reason
              // has so far only ever been visible in a screenshot that does
              // not contain it. Previews only: production keeps the sanitised
              // message, since this text is raw internals.
              const isPreviewBuild =
                typeof window !== 'undefined' && window.location.hostname.endsWith('.vercel.app');
              showToast(
                [
                  t('page.failedToLoadCloudData', 'Your cloud data did not finish loading. Nothing has been lost - it will try again automatically.'),
                  isPreviewBuild ? `[preview] ${hydrationResult.errors?.join(' | ') || 'no error detail'}` : '',
                ]
                  .filter(Boolean)
                  .join(' '),
                'error'
              );
              // Not done (review 7.3): no flag, no wizard; the pull keeps retrying.
              setCloudCheckPending('cloud');
              pendingHeldGateRef.current = true;
              launchPullGate.pullStarted();
              // Mark post-login check complete
              setPostLoginCheckComplete(true);
            }
          } else {
            // Both local and cloud are empty - new/fresh account
            // Mark migration completed so future logins skip the blocking hasCloudData() call.
            // Note: If user imports a backup later, the backup import code should
            // clear this flag (clearMigrationCompleted) to trigger migration wizard.
            logger.info('[page.tsx] No local or cloud data - new account, skipping migration check on future logins');
            setMigrationCompleted(userId);
            // Mark post-login check complete
            setPostLoginCheckComplete(true);
          }
        }
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : String(error);
        const isAuthError = errorMsg.includes('Not authenticated') ||
                           errorMsg.includes('auth') ||
                           errorMsg.includes('sign in') ||
                           (error instanceof Error && error.name === 'AuthError');

        if (isAuthError) {
          // Auth not ready yet - don't proceed, allow retry on next effect cycle
          logger.info('[page.tsx] Migration check failed due to auth - will retry when auth is ready', { error: errorMsg });
          migrationCheckInitiatedRef.current = false; // Allow retry
          // Don't set postLoginCheckComplete - keep loading screen visible
          return;
        }

        // Non-auth error - notify user and allow retry
        logger.warn('[page.tsx] Failed to check migration status', { error });
        showToast(
          t('page.unableToCheckSync', 'Unable to check data for sync. Please refresh if you have data to sync.'),
          'info'
        );
        migrationCheckInitiatedRef.current = false;
        // Not known yet (review 7.3): no new-coach wizard on an empty device.
        setCloudCheckPending('unverified');
        // Mark post-login check complete even on error (user can use app)
        setPostLoginCheckComplete(true);
      }
    };

    checkMigrationNeeded();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, isAuthenticated, userId, isSubscriptionLoading, hasActiveSubscription, pendingPostLoginCheckState, tabMayBoot]);

  // ============================================================================
  // POST-LOGIN CHECK (Cloud Mode Only)
  // ============================================================================
  // When user signs in to cloud from WelcomeScreen, we clear the pending flag
  // and log subscription status. Account is FREE - no gating here.
  //
  // This effect triggers when:
  // - User is in cloud mode AND authenticated
  // - Auth and Subscription status are loaded
  // - There's a pending post-login check flag set
  //
  // User flow:
  // - With subscription: sync works immediately
  // - Without subscription: sync paused, banner shown in CloudSyncSection
  useEffect(() => {
    // Debug: Log all relevant state for diagnosing post-login check issues
    logger.debug('[page.tsx] Post-login check effect running', {
      mode,
      isAuthenticated,
      isAuthLoading,
      isSubscriptionLoading,
      hasActiveSubscription,
      hasPendingCheck: pendingPostLoginCheckState,
    });

    // Not in a blocked tab: it would consume the shared post-login flag (review 7.19).
    if (!tabMayBoot) return;

    // Skip if not in cloud mode, not authenticated, or still loading
    if (mode !== 'cloud' || !isAuthenticated || isAuthLoading || isSubscriptionLoading) {
      logger.debug('[page.tsx] Post-login check: skipping (conditions not met)', {
        reason: mode !== 'cloud' ? 'not cloud mode' :
                !isAuthenticated ? 'not authenticated' :
                isAuthLoading ? 'auth still loading' : 'subscription still loading',
      });
      return;
    }

    // Check if there's a pending post-login check
    if (!pendingPostLoginCheckState) {
      logger.debug('[page.tsx] Post-login check: skipping (no pending flag)');
      return; // No pending check - user is returning to the app, not newly signing in
    }

    logger.info('[page.tsx] Post-login check: verifying subscription status');

    // Clear the pending flag - user is now logged in
    // Clear both state (triggers re-render for migration check) and localStorage (persistence)
    setPendingPostLoginCheckState(false);
    clearPendingPostLoginCheck();

    // Check subscription status and show upgrade modal if needed
    if (hasActiveSubscription) {
      logger.info('[page.tsx] Post-login check: user has active subscription, sync enabled');
      // Migration check will re-run now that pendingPostLoginCheck is false (it's a dep)
    } else {
      // User has account but no subscription - show upgrade modal
      logger.info('[page.tsx] Post-login check: user has no subscription, showing upgrade modal');
      setShowPostLoginUpgrade(true);
      // Mark post-login check complete so loading screen clears
      // (migration check won't run because no subscription)
      setPostLoginCheckComplete(true);
    }
  }, [mode, isAuthenticated, isAuthLoading, isSubscriptionLoading, hasActiveSubscription, pendingPostLoginCheckState, tabMayBoot]);

  // Handle post-login upgrade modal close
  const handlePostLoginUpgradeClose = useCallback(() => {
    setShowPostLoginUpgrade(false);
    // User dismissed without subscribing - sync stays paused
    // They can subscribe later via Settings > Cloud Sync
    logger.info('[page.tsx] Post-login upgrade modal dismissed');
  }, []);

  // Handle successful subscription from post-login modal
  const handlePostLoginUpgradeSuccess = useCallback(() => {
    setShowPostLoginUpgrade(false);
    logger.info('[page.tsx] Post-login upgrade successful, sync enabled');
    // Refresh to pick up new subscription status
    setRefreshTrigger(prev => prev + 1);
  }, []);

  // Handle migration wizard completion
  const handleMigrationComplete = useCallback(async () => {
    // r33 T13: from here until the refresh below, the start state read before the move is stale
    // (an empty cloud account): the setup wizard must not open on it. Set before the move wizard
    // closes, cleared in the same batch as the refresh that re-reads the moved data.
    setMoveSettling(true);
    try {
      if (userId) {
        setMigrationCompleted(userId);
        clearMigrationOfferPostponed(userId);
        // Never offer this anonymous data again, even after sign-out (review 3.2).
        const { markAnonymousDataMoved } = await import('@/services/migrationService');
        await markAnonymousDataMoved(userId);
      }
      setShowMigrationWizard(false);

      // CRITICAL: Reset factory to ensure fresh DataStore instance
      // Without this, the factory may return a stale cached DataStore
      // that was initialized before migration completed
      try {
        await resetFactory();
        logger.info('[page.tsx] Factory reset after migration complete');
      } catch (error) {
        logger.warn('[page.tsx] Factory reset failed, continuing with cache invalidation', { error });
      }

      // After migration completes (local → cloud sync), we need to pull any
      // cloud data that wasn't in local. This handles the scenario where:
      // - User had local data (e.g., 5 games from testing)
      // - User also had cloud data (e.g., 81 games from another device)
      // - Migration pushed local → cloud (now cloud has 86 games)
      // - But local still only has 5 games!
      // Hydration pulls cloud → local so local has all 86 games
      if (userId) {
        logger.info('[page.tsx] POST-MIGRATION HYDRATION: Starting cloud→local pull', { userId });
        const { hydrateLocalFromCloudWithRetry } = await import('@/services/reverseMigrationService');
        const hydrationResult = await hydrateLocalFromCloudWithRetry(userId);
        if (hydrationResult.success) {
          logger.info('[page.tsx] POST-MIGRATION HYDRATION: Success', {
            imported: hydrationResult.counts,
            skipped: hydrationResult.skipped,
          });
        } else {
          logger.warn('[page.tsx] POST-MIGRATION HYDRATION: Failed', {
            errors: hydrationResult.errors,
            imported: hydrationResult.counts,
            skipped: hydrationResult.skipped,
          });
          // Non-fatal: user can refresh to retry
          showToast(
            t('page.partialSyncComplete', 'Sync complete. Some cloud data may not have loaded - refresh to retry.'),
            'info'
          );
        }
      }

      // CRITICAL: Refetch ALL React Query queries to load fresh data
      // invalidateQueries() only marks as stale; refetchQueries() forces immediate refetch
      // Without this, the app shows stale/empty data until user manually reloads
      await queryClient.refetchQueries();
    } finally {
      // Also trigger state refresh - always, so the start state is read again even when a
      // step above failed; the settling flag goes in the same render (a new check key, so
      // the setup wizard waits for the fresh read).
      setRefreshTrigger(prev => prev + 1);
      setMoveSettling(false);
    }
  }, [userId, queryClient, showToast, t]);

  // Handle migration wizard skip - set flag so wizard doesn't reappear, continue in cloud mode
  // "Not now" is deliberately NOT recorded in the anonymous store (review 3.2): unlike
  // moving or discarding, it is no answer, so the question returns on the next sign-in.
  // Within this sign-in the completion flag below keeps it away.
  const handleMigrationSkip = useCallback(async () => {
    logger.info('[page.tsx] Migration skipped permanently');
    if (userId) clearMigrationOfferPostponed(userId); // answered (r32)
    // The offer is shown without a cloud check, so the account's own data has
    // not been pulled yet (review 7.3): pull it now, and only then set the flag.
    setCloudCheckPending('cloud');
    setShowMigrationWizard(false);

    // Continue in cloud mode — refetch data from cloud
    await queryClient.refetchQueries();
    setRefreshTrigger(prev => prev + 1);
  }, [queryClient, userId]);

  // The wizard closed after a failure (r32): the move failed or the counts could not
  // be read. That is no answer, so no completion flag: the account's own data is
  // pulled as usual ('unverified' sets no flag) and the offer comes back at the next
  // start. "Peruuta" on the error screen used to run "Not now" and never offer again.
  const handleMigrationPostpone = useCallback(async () => {
    logger.info('[page.tsx] Migration wizard closed after a failure; offer kept');
    // Part of the data may already be in the cloud, which on its own would record
    // the local data as taken and never offer it again.
    if (userId) setMigrationOfferPostponed(userId);
    setCloudCheckPending('unverified');
    setShowMigrationWizard(false);
    await queryClient.refetchQueries();
    setRefreshTrigger(prev => prev + 1);
  }, [queryClient, userId]);

  // Handle migration wizard discard - clear local data, set flag, continue in cloud mode
  const handleMigrationDiscard = useCallback(async () => {
    logger.info('[page.tsx] Discarding local data from migration wizard');
    try {
      // The wizard offered the ANONYMOUS store (pre-sign-in data), so that is what is
      // discarded. Clearing the user's own store (as before) wiped their synced cache
      // and left the offered data in place to be offered again (review 3.2).
      const { LocalDataStore } = await import('@/datastore/LocalDataStore');
      const localStore = new LocalDataStore();
      await localStore.initialize();
      await localStore.clearAllUserData();
      logger.info('[page.tsx] Local data cleared successfully');
      // Record the decision as well, so "Discard" holds even if something refills
      // that store later (the record lives in it, written after the clear).
      if (userId) {
        const { markAnonymousDataMoved } = await import('@/services/migrationService');
        await markAnonymousDataMoved(userId);
        clearMigrationOfferPostponed(userId);
      }
    } catch (error) {
      logger.error('[page.tsx] Failed to clear local data:', error);
      showToast(t('page.failedToClearLocalData', 'Failed to clear local data. Please try again.'), 'error');
      return;
    }

    // As with "Not now": pull the account's own data, then set the flag (review 7.3).
    setCloudCheckPending('cloud');
    setShowMigrationWizard(false);

    // Continue in cloud mode — refetch data from cloud
    await queryClient.refetchQueries();
    setRefreshTrigger(prev => prev + 1);
    showToast(t('page.localDataDiscarded', 'Local data cleared.'), 'info');
  }, [userId, queryClient, showToast, t]);

  // Latest values the resume handler reads, so it stays stable (no re-subscribing to
  // visibility events on every render).
  const resumeStateRef = useRef({ mode, isAuthenticated, userId, postLoginCheckComplete, screen });
  useEffect(() => {
    resumeStateRef.current = { mode, isAuthenticated, userId, postLoginCheckComplete, screen };
  }, [mode, isAuthenticated, userId, postLoginCheckComplete, screen]);
  const { rearm: rearmLaunchPullGate } = launchPullGate;

  // Memoize onResume to avoid re-subscribing to visibility events on every render
  const handleAppResume = useCallback((backgroundDuration: number) => {
    logger.log('[page.tsx] App resumed - triggering state refresh');
    backgroundCheckRef.current = true; // refresh in place; never unmount the match
    setRefreshTrigger((prev) => prev + 1);

    // A long stay away used to reload the page, and so pulled the cloud at launch.
    // Pull here instead, under the launch rules: the pull-gate holds a match opened
    // meanwhile, so it cannot autosave an older copy. When - see shouldPullCloudOnResume.
    const state = resumeStateRef.current;
    const pull = shouldPullCloudOnResume(backgroundDuration, {
      mode: state.mode,
      isAuthenticated: state.isAuthenticated,
      userId: state.userId,
      postLoginCheckComplete: state.postLoginCheckComplete,
      matchOpen: state.screen === 'home',
      migrationDone: !!state.userId && hasMigrationCompleted(state.userId),
      pullRunning: backgroundPullRunningRef.current,
    });
    if (!pull || !state.userId) return;
    logger.info('[page.tsx] Long background stay - pulling cloud changes in the background');
    rearmLaunchPullGate();
    void runBackgroundCloudPull(state.userId);
  }, [rearmLaunchPullGate, runBackgroundCloudPull]);

  // Handle app resume from background (Android TWA blank screen fix)
  // Triggers refreshTrigger to re-run checkAppState when returning from extended background
  const handleBeforeForceReload = useCallback(() => {
    // Show notification before force reload (60+ minute background)
    showToast(t('page.refreshingAfterBackground', 'Refreshing app after extended background period...'), 'info');
    return new Promise<void>(resolve => setTimeout(resolve, FORCE_RELOAD_NOTIFICATION_DELAY_MS));
  }, [showToast, t]);

  useAppResume({
    onResume: handleAppResume,
    onBeforeForceReload: handleBeforeForceReload,
    minBackgroundTime: 30000, // 30 seconds
    // 60 minutes - force full page reload. Was 5 minutes; why it could move is
    // documented on FORCE_RELOAD_AFTER_BACKGROUND_MS.
    forceReloadTime: FORCE_RELOAD_AFTER_BACKGROUND_MS,
  });

  // Listen for reload failure events from useAppResume
  // This handles the rare case where window.location.reload() fails
  useEffect(() => {
    const handleReloadFailed = () => {
      showToast(t('page.unableToRefreshApp', 'Unable to refresh app. Please close and reopen.'), 'error');
    };
    window.addEventListener('app-resume-reload-failed', handleReloadFailed);
    return () => window.removeEventListener('app-resume-reload-failed', handleReloadFailed);
  }, [showToast, t]);

  // Listen for sync queue errors from SyncedDataStore (cloud mode)
  // These fire when a background sync operation fails after local write succeeded
  useEffect(() => {
    if (mode !== 'cloud') return;

    const handleSyncQueueError = (event: Event) => {
      const detail = (event as CustomEvent).detail as { entityType?: string; error?: string } | undefined;
      const entity = detail?.entityType ?? 'data';
      const errorMsg = detail?.error ?? 'Unknown error';
      logger.warn('[page.tsx] Sync queue error:', { entity, error: errorMsg });
      // The entity type is internal (e.g. "playtimePlanLink") - logged above, not shown
      // to the coach (review 8.2).
      showToast(
        t('page.syncFailedSavedLocally', 'Some changes could not be synced to the cloud. They are saved on this device.'),
        'error'
      );
    };
    window.addEventListener('sync-queue-error', handleSyncQueueError);
    return () => window.removeEventListener('sync-queue-error', handleSyncQueueError);
  }, [mode, showToast, t]);

  // Skip start screen when a PWA shortcut deep link was detected
  useEffect(() => {
    // Deep-review: only MATCH-BOUND deep links mount the match; club-scope
    // shortcuts (new game, stats, roster, ...) open their host modal over
    // Home via DeepLinkClubRouter - closing lands on Home, not the pitch.
    if (hasDeepLink && (initialAction === 'resumeGame' || initialAction === 'explore')) {
      setScreen('home');
    }
  }, [hasDeepLink, initialAction]);

  const handleAction = useCallback((
    action: AppAction | 'getStarted'
  ) => {
    setAction(action);
    setScreen('home');
  }, [setAction, setScreen]);

  // The two-level LEVEL CROSSING (restructure L.3): freshly mount the match
  // view and let its existing boot path load the PERSISTED current game (the
  // caller persists the id first - see useLoadGameController). The key bump
  // guarantees a clean remount even when a match is already on screen, so
  // switching games never mutates a live session in place.
  const [matchInstance, setMatchInstance] = useState(0);
  const enterMatch = useCallback(() => {
    setAction('resumeGame');
    setMatchInstance((n) => n + 1);
    setScreen('home');
  }, [setAction, setScreen]);

  // A save made on an outdated copy of a game was refused and the cloud version kept
  // (review 3.7, decision: cloud wins). Tell the coach, reload the lists, and remount an
  // open match so it shows - and goes on saving from - the kept version, not the
  // outdated one still in memory.
  const lastReplacedNoticeRef = useRef<{ gameId: string; at: number } | null>(null);
  useEffect(() => {
    const onGameReplaced = async (event: Event) => {
      // One notice and reload per game at a time: a blocked match can ask repeatedly.
      const gameId = (event as CustomEvent<{ gameId?: string }>).detail?.gameId ?? '';
      const last = lastReplacedNoticeRef.current;
      if (last && last.gameId === gameId && Date.now() - last.at < 5000) return;
      lastReplacedNoticeRef.current = { gameId, at: Date.now() };
      showToast(t('page.gameReplacedByCloud', 'This game was changed on another device. Showing the latest version - the changes made on this device were not saved.'), 'info');
      try {
        await queryClient.refetchQueries({ type: 'all' }, { throwOnError: true });
      } catch {
        // The remount must not load the outdated copy from the cache: drop the cached
        // data so the match reads storage (which now holds the cloud copy).
        await queryClient.resetQueries().catch(() => {});
      }
      if (screen === 'home') enterMatch();
    };
    window.addEventListener(GAME_REPLACED_BY_CLOUD_EVENT, onGameReplaced);
    return () => window.removeEventListener(GAME_REPLACED_BY_CLOUD_EVENT, onGameReplaced);
  }, [showToast, t, queryClient, screen, enterMatch]);

  // Sync stored another device's newer copy of a player/team/season/... (or removed
  // one deleted there - review 3.13b): re-read, so an open form cannot save the
  // older copy back as a fresh edit.
  useEffect(() => {
    const onCloudCopyAdopted = () => {
      void queryClient.invalidateQueries();
    };
    window.addEventListener(CLOUD_COPY_ADOPTED_EVENT, onCloudCopyAdopted);
    return () => window.removeEventListener(CLOUD_COPY_ADOPTED_EVENT, onCloudCopyAdopted);
  }, [queryClient]);

  // Open a specific game (Home dashboard recent strip). Same level-crossing as
  // the Load Game modal: persist the id first, then freshly mount the match,
  // whose boot loads the persisted current game.
  /**
   * This match's own arrival buffer, or the drive time the coach just measured.
   *
   * Written straight to the saved game and the summary rebuilt, because both
   * numbers change what the card says immediately - a coach correcting "that
   * took 90 minutes" expects the departure time to move while they are looking
   * at it. The measured drive is then found by VENUE for every later fixture
   * there, so it is only ever entered once.
   */
  // One travel save at a time: the departure sheet can fire two back to back
  // (leaving the drive-time field by tapping a buffer chip), and two parallel
  // read-modify-writes of the same game would each drop the other's change.
  const travelSaveChainRef = useRef<Promise<void>>(Promise.resolve());
  const handleAdjustTravel = useCallback((
    id: string,
    next: { arrivalBufferMinutes?: number; travelMinutes?: number },
  ): Promise<void> => {
    const run = travelSaveChainRef.current.then(async () => {
      try {
        const games = await getSavedGames(userId);
        const game = games?.[id];
        if (!game) return;
        const saved = await utilSaveGame(id, { ...game, ...next }, userId);
        // The match's autosave carries travel from this cache (review 4.6): without the
        // update, its next full save wrote the old values back over the coach's change.
        queryClient.setQueryData<SavedGamesCollection>(
          [...queryKeys.savedGames, userId],
          (prev) => (prev ? { ...prev, [id]: saved ?? { ...game, ...next } } : prev),
        );
        await refreshSetupSignals();
      } catch (err) {
        logger.warn('Could not save the travel adjustment', { error: err });
      }
    });
    travelSaveChainRef.current = run;
    return run;
  }, [userId, refreshSetupSignals, queryClient]);

  /**
   * Venues pinned before migration 049 kept their position and lost their
   * address, so the next-match card has no town to show. Looked up from the
   * coordinates once, in the background, rather than asking the coach to
   * re-pin a place the app already knows the location of.
   *
   * Runs once per session and only when something actually needs it; after the
   * first pass there is nothing left to find and it costs one array scan.
   */
  // Keyed by user, not a bare boolean: a second account signing in on the same
  // tab never reloads the page, and a shared flag would leave their venues
  // unhealed for the rest of the session.
  const healedAddressesForRef = useRef<string | null | undefined>(undefined);
  const healVenueAddressesOnce = useCallback(async (games: SavedGamesCollection) => {
    const who = userId ?? null;
    if (healedAddressesForRef.current === who) return;
    healedAddressesForRef.current = who;
    try {
      const repaired = await healVenueAddresses(games);
      if (Object.keys(repaired).length === 0) return;

      // Re-reads before writing - see persistHealedAddresses for why that
      // ordering is what keeps a background tidy-up from eating an edit.
      const written = await persistHealedAddresses(
        repaired,
        () => getSavedGames(userId),
        (id, game) => utilSaveGame(id, game as AppState, userId),
      );
      if (written > 0) await refreshSetupSignals();
    } catch (err) {
      // Tidying old data is never worth an error in front of the coach.
      logger.warn('Could not fill in missing venue addresses', { error: err });
    }
  }, [userId, refreshSetupSignals]);

  // Runs once, after the app has settled, so tidying old data never delays a
  // boot. Its own effect rather than a call inside checkAppState, which is
  // defined before refreshSetupSignals and so cannot reach it.
  useEffect(() => {
    if (!userId && mode === 'cloud') return;
    let cancelled = false;
    void (async () => {
      // The read sits inside the try too: at start-up the store for the first
      // user scope can close under it (userId settling), and an uncaught
      // NotInitializedError here was an unhandled rejection on every boot with
      // data. The effect runs again for the settled scope.
      let games: SavedGamesCollection;
      try {
        games = await getSavedGames(userId);
      } catch (err) {
        if (!cancelled) logger.warn('Could not read games for the venue address tidy-up', { error: err });
        return;
      }
      if (!cancelled) await healVenueAddressesOnce(games);
    })();
    return () => { cancelled = true; };
  }, [userId, mode, healVenueAddressesOnce]);

  // Home draws its top card from a snapshot taken when a setup modal closes,
  // and a match edited in Ottelutiedot (date, time, venue) closes no such
  // modal: the coach went back to Home and the card still showed the match as
  // it had been until a reload. Re-read on every real match -> Home exit.
  // AFTER the match's last save has landed, not at the same instant: the
  // match unmounts on this exit and flushes any pending autosave, but that
  // write is async, and a read fired in the same commit can still see the
  // match as it was. One second is longer than the 500 ms debounce plus the
  // write on any phone this has been tried on.
  const prevScreenForHomeRef = useRef(screen);
  useEffect(() => {
    const cameFromMatch = prevScreenForHomeRef.current === 'home' && screen === 'start';
    prevScreenForHomeRef.current = screen;
    if (!cameFromMatch) return;
    const id = setTimeout(() => { void refreshSetupSignals(); }, 1000);
    return () => clearTimeout(id);
  }, [screen, refreshSetupSignals]);

  const handleOpenGameById = useCallback(async (id: string) => {
    // The match view boots whatever id is persisted. If persisting THIS id fails
    // (review 4.19; saveCurrentGameIdSetting reports it as `false`), entering would
    // open the previously-loaded game and anything recorded would land in it - stay
    // on Home and say so, as Load Game does.
    let persisted = false;
    try {
      persisted = await utilSaveCurrentGameIdSetting(id, userId);
    } catch (err) {
      logger.warn('Failed to persist current game id before opening', { error: err });
    }
    if (!persisted) {
      showToast(t('loadGameModal.errors.loadFailed', 'Error loading game state. Please try again.'), 'error');
      return;
    }
    // Invalidate the cached current-game-id so the fresh match mount boots
    // the game we just persisted - without this the remount reads the STALE
    // cached id and every recent card opens the previously-loaded game. A failed
    // invalidation is non-fatal: the persisted id is correct.
    try {
      await queryClient.invalidateQueries({
        queryKey: [...queryKeys.appSettingsCurrentGameId, userId],
      });
    } catch (err) {
      logger.warn('Failed to refresh current game id before opening', { error: err });
    }
    enterMatch();
  }, [userId, queryClient, enterMatch, showToast, t]);
  // A live match whose game was just deleted must remount (its boot falls
  // back to the persisted next-latest game); on the start screen this is a
  // no-op - deleting from Home must not navigate.
  const handleActiveGameDeleted = useCallback(() => {
    if (screen === 'home') enterMatch();
  }, [screen, enterMatch]);

  // "Kirjaa tulos" (after-record mode): the game on that screen. Page state so
  // both Kaikki ottelut (in ClubModalsHost) and Home's card can open it; held
  // per account, so a screen left open never reappears for another sign-in.
  const [afterRecord, setAfterRecord] = useState<{ gameId: string; userId: string | undefined } | null>(null);
  const afterRecordGameId = afterRecord && afterRecord.userId === userId ? afterRecord.gameId : null;
  /** Opens "Kirjaa tulos" for a game. Home's card takes this as `onRecordResult`. */
  const openAfterRecord = useCallback((gameId: string) => setAfterRecord({ gameId, userId }), [userId]);
  const closeAfterRecord = useCallback((changed: boolean) => {
    setAfterRecord(null);
    // Editing an already recorded game changes its result: Home follows.
    if (changed) void refreshSetupSignals();
  }, [refreshSetupSignals]);
  /** "Valmis": the game is recorded - Home's card and counts follow it. */
  const handleRecorded = useCallback((_gameId: string) => {
    void refreshSetupSignals();
  }, [refreshSetupSignals]);

  // Front-page planner entry LIFTED (L.3c): the bridge opens the host-level
  // planner in place - no game mount, no session-key arming.

  // Show login screen in cloud mode when not authenticated
  const needsAuth = mode === 'cloud' && !isAuthenticated;

  // Determine loading message based on state
  const loadingMessage = useMemo(() => {
    if (isSigningOut) return t('page.signingOut', 'Signing out...');
    if (isPostLoginLoading) return t('page.loadingYourData', 'Loading your data...');
    return t('page.loading', 'Loading...');
  }, [isSigningOut, isPostLoginLoading, t]);


  // Compute whether to show loading screen
  const showLoadingScreen = isAuthLoading || isCheckingState || isPostLoginLoading || isSigningOut
    || launchPullGate.matchWaits;
  // Launch timing: the first moment the app (or the sign-in screen) is on screen.
  useEffect(() => {
    if (!showLoadingScreen) markLaunch('app_visible');
  }, [showLoadingScreen]);
  // The day's automatic restore point, for every coach (r32): it ran only when a match
  // view opened, so a Treenit-only coach never got one. After the start state has
  // been read for this account, with no loading screen or migration on screen.
  useDailyRestorePoint(
    tabMayBoot &&
      !showLoadingScreen &&
      !showMigrationWizard &&
      (mode !== 'cloud' || (isAuthenticated && !!userId)) &&
      stateCheckedFor === `${userId ?? 'local'}:${refreshTrigger}`,
    userId,
  );

  // Splash hand-off: when loading ends, the SAME LoadingScreen instance stays
  // mounted for LOADING_SCREEN_EXIT_MS as a non-interactive overlay that fades
  // out over the screen that already rendered underneath (Home is not delayed).
  // Set during render (previous-value pattern) so no frame paints without it.
  const [prevShowLoadingScreen, setPrevShowLoadingScreen] = useState(showLoadingScreen);
  const [loadingScreenExiting, setLoadingScreenExiting] = useState(false);
  if (prevShowLoadingScreen !== showLoadingScreen) {
    setPrevShowLoadingScreen(showLoadingScreen);
    setLoadingScreenExiting(!showLoadingScreen);
  }
  useEffect(() => {
    if (!loadingScreenExiting) return;
    const id = window.setTimeout(() => setLoadingScreenExiting(false), LOADING_SCREEN_EXIT_MS);
    return () => window.clearTimeout(id);
  }, [loadingScreenExiting]);

  // Onboarding v2: first-sign-in setup wizard (CLOUD ONLY, owner decision).
  // Shows exactly once per account, on the same readiness terms the app screens
  // use, and only for a truly empty account (no roster, no games, no team).
  // Finishing or skipping sets the durable per-user flag; the session state
  // hides it immediately without waiting for the signal refresh.
  const setupWizardScreenGates =
    !isBlockedByOtherTab && !showLoadingScreen && !showWelcome &&
    !(initTimedOut && mode === 'cloud') && !needsAuth && !showMigrationWizard &&
    screen === 'start' && mode === 'cloud';
  const setupWizardKey = userId ?? 'local';
  // Review R9: only once EVERYTHING the account holds has been read for this
  // (account, refresh) and all of it is empty, and the account itself has never
  // seen the wizard - see isSetupWizardEligible. An existing account must never
  // reach the wizard: opening it flips the layout to basic.
  const setupWizardEligible =
    setupWizardScreenGates &&
    isSetupWizardEligible({
      checkKey: `${userId ?? 'local'}:${refreshTrigger}`,
      stateCheckedFor,
      setupSignalsCheckedFor,
      isFirstTimeUser,
      hasTeam,
      hasCompetition,
      hasTrainingData,
      accountWizardSeen,
      deviceWizardSeen: setupWizardDismissedFor === setupWizardKey || isSetupWizardDone(userId),
      moveSettling,
    });
  // Onboarding v3: once open, the wizard stays until IT says it is done. Its
  // later steps (next game, plan) run after "Valmis" created the team and
  // players, which ends "first-time user" the moment any signal refresh runs;
  // without this latch a refresh would swap the plan screen for Home mid-flow.
  // Set during render (previous-value pattern) so no frame shows Home.
  const [setupWizardOpenFor, setSetupWizardOpenFor] = useState<string | null>(null);
  if (setupWizardEligible && setupWizardOpenFor !== setupWizardKey) {
    setSetupWizardOpenFor(setupWizardKey);
  }
  const showSetupWizard =
    setupWizardScreenGates &&
    (setupWizardEligible || setupWizardOpenFor === setupWizardKey) &&
    setupWizardDismissedFor !== setupWizardKey;

  // Onboarding v3: an account that reaches the wizard is NEW (the wizard only
  // opens after the empty-account check succeeded), so it gets the basic
  // layout and its sign-up time is recorded - once, when the wizard opens, so
  // a coach who closes the app mid-wizard is still a basic-layout account.
  // Existing accounts never get here and keep the full layout (OD4, D14).
  const onboardingBegunForRef = useRef<string | null>(null);
  const userCreatedAt = user?.createdAt;
  useEffect(() => {
    if (setupWizardOpenFor !== setupWizardKey) return;
    if (onboardingBegunForRef.current === setupWizardKey) return;
    onboardingBegunForRef.current = setupWizardKey;
    void beginNewAccountOnboarding(userId, userCreatedAt ? new Date(userCreatedAt) : undefined).then(() =>
      queryClient.invalidateQueries({ queryKey: [...queryKeys.settings.detail(), userId] }),
    );
  }, [setupWizardOpenFor, setupWizardKey, userId, userCreatedAt, queryClient]);

  // The basic-layout notice's session record (utils/layoutNotice.ts): the first
  // read of the account's games is the baseline, later reads note when a
  // reminder's finished-game count was reached during this session. Runs on
  // every screen (a launch straight into a match included), not only on Home.
  const observedFactsRef = useRef<LayoutNoticeFacts | null>(null);
  useEffect(() => {
    if (!layoutNoticeFactsState || observedFactsRef.current === layoutNoticeFactsState) return;
    observedFactsRef.current = layoutNoticeFactsState;
    observeFinishedGames(userId ?? 'local', layoutNoticeFactsState.finishedGames);
  }, [layoutNoticeFactsState, userId]);

  // Publish the first-game signal for the marketing-consent prompt's re-gate
  // (PR 22): the prompt waits until the coach has actually arrived.
  useEffect(() => {
    setFirstGameExists(hasSavedGames);
  }, [hasSavedGames]);

  // ...and opens on Home only, never over a match (review 7.5).
  // Same gates as the Home render below: Welcome, sign-in and the migration wizard
  // all take Home's place while `screen` is still 'start'.
  const homeOnScreen = screen === 'start' && !showLoadingScreen && !isBlockedByOtherTab &&
    !showWelcome && !needsAuth && !showMigrationWizard;
  useEffect(() => {
    setHomeShowing(homeOnScreen);
  }, [homeOnScreen]);

  // Publish the SETTLED user id for the per-user wizard hints: undefined while
  // auth is resolving (no 'local'-key misfiling).
  useEffect(() => {
    setOnboardingUserId(isAuthLoading ? undefined : (userId ?? null));
  }, [isAuthLoading, userId]);

  const handleSetupWizardComplete = useCallback(() => {
    setSetupWizardDismissedFor(userId ?? 'local');
    // Refresh Home signals so the start screen reflects what the wizard created
    // (team + roster) without a loading-screen round-trip.
    void refreshSetupSignals();
  }, [userId, refreshSetupSignals]);

  return (
    <ErrorBoundary onError={(error, errorInfo) => {
      logger.error('App-level error caught:', error, errorInfo);
    }}>
      <ModalProvider currentUserId={userId}>
        {/* Club/app-scope modals render at PAGE level (two-level restructure
            L-waves): opening them from Home never mounts the match view.
            Gated behind the SAME readiness checks as the app screens below:
            useAppSettingsController's storage effects (language persist,
            team-name read) must not fire on the multi-tab-block, loading,
            welcome, auth or migration screens - matching where these effects
            lived (post-gates) before the L.0b lift. */}
        {!isBlockedByOtherTab && !showLoadingScreen && !showWelcome &&
          !(initTimedOut && mode === 'cloud') && !needsAuth && !showMigrationWizard && (
          <>
            <ClubModalsHost
              onEnterMatch={enterMatch}
              onActiveGameDeleted={handleActiveGameDeleted}
              afterRecordGameId={afterRecordGameId}
              onOpenAfterRecord={openAfterRecord}
              onCloseAfterRecord={closeAfterRecord}
              onRecorded={handleRecorded}
              // Same remount as a deleted game: the match reloads from storage.
              onActiveGameRewritten={handleActiveGameDeleted}
            />
            {screen === 'start' && hasDeepLink && initialAction && (
              <DeepLinkClubRouter action={initialAction} onConsumed={clearAction} />
            )}
          </>
        )}
        {/* Compensate for fixed grace period banner height so content isn't obscured on mobile.
            pt-10 = 2.5rem = 40px, matching banner: py-2 (0.5rem×2) + text-sm line-height (~1.25rem) ≈ 2.25rem.
            Valid for single-line banner text. If banner wraps on very narrow screens (<320px),
            content may be partially obscured — acceptable since the banner is dismissable on reconnect.
            Excludes isBlockedByOtherTab — that screen is full-viewport centered and needs no compensation. */}
        <div className={isAuthGracePeriod && !isBlockedByOtherTab ? 'pt-10' : undefined}>
        {isBlockedByOtherTab ? (
          // Multi-tab block: another tab is already running the app
          <div className="s1-canvas relative flex flex-col min-h-screen min-h-[100dvh] font-ui text-ink overflow-hidden">
            <div className="relative z-10 flex-1 flex flex-col items-center justify-center px-6 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]">
              <h1 className="font-[family-name:var(--font-rajdhani)] text-6xl font-bold tracking-[0.01em] text-action mb-4">MatchOps</h1>
              <div className="max-w-sm text-center">
                <h2 className="font-display text-3xl font-bold text-ink mb-2">
                  {t('page.alreadyOpen', 'Already Open')}
                </h2>
                <p className="text-ink-2 mb-6">
                  {t('page.alreadyOpenDesc', 'MatchOps is already open in another tab. Please close this tab or the other one to continue.')}
                </p>
                <button
                  onClick={() => window.location.reload()}
                  className={`${primaryButtonStyle} w-full min-h-12`}
                >
                  {t('page.tryAgain', 'Try Again')}
                </button>
              </div>
            </div>
          </div>
        ) : showLoadingScreen ? (
          // Loading state while checking auth, data, or during sign-out: the
          // LoadingScreen itself renders below, outside this chain, so it can
          // outlive the loading state for its fade-out.
          null
        ) : showWelcome ? (
          // First install: show welcome screen for onboarding choice
          <ErrorBoundary>
            <WelcomeScreen
              onStartLocal={handleWelcomeStartLocal}
              onUseCloudSync={handleWelcomeUseCloudSync}
              onImportBackup={handleWelcomeImportBackup}
              isCloudAvailable={isCloudAvailable()}
              isImporting={isImportingBackup}
              hideLocalModeOptions={hideLocalModeEntry}
            />
          </ErrorBoundary>
        ) : initTimedOut && mode === 'cloud' ? (
          // Cloud mode: auth initialization timed out - show retry screen
          // This prevents users from being stuck in a login loop when PWA resumes from background
          <ErrorBoundary>
            <div className="s1-canvas relative flex flex-col min-h-screen min-h-[100dvh] font-ui text-ink overflow-hidden">
              <div className="relative z-10 flex-1 flex flex-col items-center justify-center px-6 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]">
                <h1 className="font-[family-name:var(--font-rajdhani)] text-6xl font-bold tracking-[0.01em] text-action mb-4">MatchOps</h1>
                <div className="max-w-sm text-center">
                  <h2 className="font-display text-3xl font-bold text-ink mb-2">
                    {t('page.connectionTimeout', 'Connection Timeout')}
                  </h2>
                  <p className="text-ink-2 mb-6">
                    {t('page.connectionTimeoutDesc', 'Unable to connect to the server. This can happen after the app has been in the background for a while.')}
                  </p>
                  <div className="space-y-3">
                    <button
                      onClick={retryAuthInit}
                      className={`${primaryButtonStyle} w-full min-h-12`}
                    >
                      {t('page.tryAgain', 'Try Again')}
                    </button>
                    {(!skipWelcomeScreen || cameToCloudFromLocal()) && (
                      <button
                        onClick={handleLoginUseLocalMode}
                        className={`${secondaryButtonStyle} w-full min-h-12`}
                      >
                        {t('page.useLocalModeInstead', 'Use Local Mode Instead')}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </ErrorBoundary>
        ) : needsAuth ? (
          // Cloud mode: show login screen when not authenticated
          <ErrorBoundary>
            <LoginScreen
              // A device that has held a session once opens on Sign in; a fresh
              // device stays on the new-coach funnel. Keyed so a post-hydration
              // flip remounts the form instead of being ignored by its seed state.
              key={isReturningDevice ? 'returning-device' : 'new-device'}
              onBack={skipWelcomeScreen ? undefined : handleLoginBack}
              // A coach who switched here from local mode can always go back to the
              // games on this device (review 7.4), even where new users get no
              // local option.
              onUseLocalMode={hideLocalModeEntry && !cameToCloudFromLocal() ? undefined : handleLoginUseLocalMode}
              allowRegistration={true}  // Account creation is free on all platforms
              initialMode={isReturningDevice ? 'signIn' : 'signUp'}
            />
          </ErrorBoundary>
        ) : showMigrationWizard ? (
          // Cloud mode: show simplified migration wizard to sync local data
          <ErrorBoundary>
            <MigrationWizard
              onComplete={handleMigrationComplete}
              onSkip={handleMigrationSkip}
              onPostpone={handleMigrationPostpone}
              onDiscard={handleMigrationDiscard}
            />
          </ErrorBoundary>
        ) : showSetupWizard ? (
          <ErrorBoundary>
            <SetupWizard onComplete={handleSetupWizardComplete} />
          </ErrorBoundary>
        ) : screen === 'start' ? (
          <ErrorBoundary>
            {cloudCheckPending !== null && (
              // Review 7.3: an empty Home is "still coming", not "new coach".
              <div
                role="status"
                data-testid="cloud-data-pending"
                className="fixed inset-x-0 top-[calc(0.75rem+env(safe-area-inset-top,0px))] z-[25] flex justify-center px-4 pointer-events-none"
              >
                <span className="pointer-events-auto rounded-2xl bg-surface-2 font-ui shadow-[inset_0_0_0_1px_rgb(255_255_255/0.10),0_16px_32px_-8px_rgb(2_6_23/0.9)] pl-4 pr-2 py-2 min-h-12 text-[15px] text-ink flex items-center gap-3">
                  {/* After a few failed tries, say so and offer a manual retry. */}
                  {pendingCloudPull.failures >= 3
                    ? t('page.couldNotCheckCloudData', 'Could not check cloud data. Your data will load automatically.')
                    : t('page.loadingYourData', 'Loading your data...')}
                  {pendingCloudPull.failures >= 3 && (
                    <button
                      type="button"
                      data-testid="cloud-data-retry"
                      onClick={pendingCloudPull.retryNow}
                      className={`${primaryButtonStyle} shrink-0`}
                    >
                      {t('errors.tryAgain', 'Try Again')}
                    </button>
                  )}
                </span>
              </div>
            )}
            {/* L.2: lifted-modal entries open IN PLACE via the bridge (no
                screen switch, no game mount); only match-bound actions still
                route through handleAction. */}
            <StartScreenLiftedBridge
              onResumeGame={() => handleAction('resumeGame')}
              onGetStarted={() => handleAction('getStarted')}
              canResume={canResume}
              hasSavedGames={hasSavedGames}
              isFirstTimeUser={isFirstTimeUser}
              // While the account's data is not known yet, no setup checklist and
              // no "create your team" hero (review 7.3): on an empty device it would
              // lead a returning coach into duplicating their team.
              consentHasPlan={cloudCheckPending !== null ? undefined : hasPlan}
              setupProgress={cloudCheckPending !== null ? undefined : {
                players: hasPlayers,
                competition: hasCompetition,
                team: hasTeam,
                teamLinkedGame: hasTeamLinkedGame,
                plan: hasPlan ?? false,
              }}
              onEnableCloudSync={handleEnableCloudSync}
              onSignInExistingSubscriber={handleSignInExistingSubscriber}
              // With local entry hidden, Welcome offers no choice - only a one-way
              // switch to cloud - so the link is not shown (review 7.4).
              onShowWelcome={hideLocalModeEntry ? undefined : () => setShowWelcome(true)}
              onSignOut={requestSignOut}
              isCloudAvailable={isCloudAvailable()}
              homeSummary={homeSummary}
              homeStatsSummary={homeStatsSummary}
              teamScopeOptions={teamScopeOptions}
              teamScope={teamScope}
              onTeamScopeChange={handleTeamScopeChange}
              onOpenGameById={handleOpenGameById}
              onRecordResult={openAfterRecord}
              onAdjustTravel={handleAdjustTravel}
              onSetupModalsClosed={refreshSetupSignals}
              layoutNoticeFacts={layoutNoticeFactsState}
            />
            {/* Existing local-mode user where cloud is required: a dismissible
                invitation to move to the cloud. Home only - never in the match
                view - and gone once they are in cloud mode. */}
            {shouldInviteToCloud(mode) && (
              <CloudInvitationBanner onMoveToCloud={handleEnableCloudSync} />
            )}
            {/* Samsung Internet only: its force dark repaints our colours and
                no page-side switch stops it. Home only, like the card above.
                Waits while the cloud-data status card holds the same top spot,
                so it never covers that card's retry button. */}
            {cloudCheckPending === null && <SamsungDarkNotice />}
            {signOutWarning}
          </ErrorBoundary>
        ) : (
          <>
            <BackupReminderBanner hasSavedGames={hasSavedGames} />
            <ErrorBoundary>
              <HomePage
                key={matchInstance}
                initialAction={initialAction ?? undefined}
                skipInitialSetup
                isFirstTimeUser={isFirstTimeUser}
                onGoToStartScreen={handleGoToStartScreen}
                initialGameType={lastGameType}
              />
            </ErrorBoundary>
          </>
        )}
        </div>

        {/* Launch / auth-transition screen (fixed, full viewport). Kept outside the
            chain above so the same instance fades out over the next screen. */}
        {!isBlockedByOtherTab && (showLoadingScreen || loadingScreenExiting) && (
          <LoadingScreen
            message={loadingMessage}
            hideMessage={!isSigningOut && !isPostLoginLoading}
            exiting={!showLoadingScreen}
          />
        )}

        {/* Auth grace period banner — offline with cached session (see component for z-index and height notes). */}
        {isAuthGracePeriod && <OfflineGraceBanner />}

        {/* Migration status overlay */}
        <MigrationStatus />

        {/* Post-login upgrade modal - shown when user authenticates without subscription */}
        <UpgradePromptModal
          isOpen={showPostLoginUpgrade}
          onClose={handlePostLoginUpgradeClose}
          variant="cloudUpgrade"
          onUpgradeSuccess={handlePostLoginUpgradeSuccess}
        />

        {transitionMessage && <TransitionOverlay message={transitionMessage} />}
      </ModalProvider>
    </ErrorBoundary>
  );
}
