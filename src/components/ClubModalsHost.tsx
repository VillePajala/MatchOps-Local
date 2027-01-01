'use client';

/**
 * ClubModalsHost - the page-level home for club/app-scope modals (two-level
 * restructure, L-waves). Rendered on BOTH screens (Home and match), so
 * opening these from Home never mounts the match view, and closing them
 * lands back on whatever screen the user was on.
 *
 * Wave L.0a: TrainingResources + RulesDirectory (self-contained; open-state
 * already lives in ModalProvider).
 * Wave L.0b: Settings + Instructions (handlers extracted to
 * useAppSettingsController; Instructions open-state moved to ModalProvider),
 * plus the Settings-owned hard-reset confirm dialog and resetting overlay.
 * Wave L.1: SeasonTournament + Personnel (query-backed CRUD; hook instances
 * useSeasonTournamentManagement/usePersonnelManager live here - query keys
 * are shared with the game side, so React Query dedupes).
 * Wave L.2: Roster + TeamManager (useRosterSettingsController owns the club
 * roster editing; the game side consumes roster changes via the query cache
 * and prunes deleted players from the live field/selection itself). The
 * roster modal's player-stats shortcut sets the shared player deep-link and
 * asks the page (onEnterMatch) to mount the match view, where GameStats
 * still renders until L.4.
 * Wave L.3a: LoadGame - the first LEVEL CROSSING. Picking a saved game
 * persists it as current, then onEnterMatch mounts a FRESH match whose
 * existing boot path loads it (useLoadGameController). Cancel stays put.
 * Wave L.3b: NewGameSetup - the create-side crossing. Confirming persists
 * the new game as current (useNewGameSetupController) and enters the match
 * fresh; the old match-side session apply is gone. Match-side flows (control
 * bar, save-before-new) open this same instance via the shared provider flag
 * + playerIdsForNewGame prefill. An empty club roster swaps the modal for
 * the add-players confirm (same guard the match applies before opening).
 * Wave L.3c: PlaytimePlanner - already fully self-contained (own storage,
 * own data loading); only the open-state moved to ModalProvider, retiring
 * GameContainer's PLANNER_OPEN_KEY sessionStorage hack (provider state
 * survives the resume-from-background flash that hack existed for). The
 * match view registers plannerLiveGameHooks while mounted so bulk re-apply
 * can still flush/refresh a live game; from Home they are null and the
 * planner works on storage alone.
 * Wave L.4: GameStats AGGREGATE side (aggregateOnly mode + isClubStatsOpen)
 * - team stats from Home with no game mounted; tapping a game row in the log
 * is the LoadGame level crossing (persist + fresh mount). The current-game
 * tab stays with the match modal (isGameStatsModalOpen), and the roster
 * modal's player-stats shortcut now lands HERE - the L.2 enter-the-match
 * interim is retired.
 * Later waves move the remaining club modals here - see
 * two-level-app-structure.md §6. A modal must NEVER render both here and in
 * ModalManager (dual-render guard: the ModalManager block is deleted in the
 * same PR that lifts a modal).
 *
 * NOTE: there is deliberately no <ModalPortal> wrapper here - every lifted
 * modal must position itself with `fixed inset-0` (all current ones do).
 * A future lifted modal without that styling would clip inside this host.
 */
import React from 'react';
import { lazyModal, warmLazyModals } from '@/components/lazyModal';
import MessagePage, { MessageSpinner } from '@/components/MessagePage';
import { useTranslation } from 'react-i18next';
import { preferredRulesContext } from '@/utils/rulesContext';
import { useModalContext, type AttendanceRequest, type PlanQuickViewTarget } from '@/contexts/ModalProvider';
import { useModalHardwareBack, useHardwareBackSubLevel } from '@/hooks/useModalHardwareBack';
import { useKnownVenues } from '@/hooks/useKnownVenues';
import { useAppSettingsController } from '@/hooks/useAppSettingsController';
import { useSeasonTournamentManagement } from '@/hooks/useSeasonTournamentManagement';
import { addOpponentToList, knownOpponentPool, playedOpponentsByCompetition as playedOpponentsFromGames } from '@/utils/opponentNames';
import { usePersonnelManager } from '@/hooks/usePersonnelManager';
import { useRosterSettingsController } from '@/hooks/useRosterSettingsController';
import { useLoadGameController } from '@/hooks/useLoadGameController';
import { useClubStatsController } from '@/hooks/useClubStatsController';
import { useNewGameSetupController } from '@/hooks/useNewGameSetupController';
import { useTeamsQuery, useAllTeamsQuery } from '@/hooks/useTeamQueries';
import { useOpponentRename } from '@/hooks/useOpponentRename';
import ConfirmationModal from '@/components/ConfirmationModal';
import AttendanceSheet from '@/components/AttendanceSheet';
// Not lazy: the wizard already bundles it, and a lazy layer that failed to
// load would leave an empty full-screen layer with no way to close it.
import PlanQuickView from '@/components/PlanQuickView';
import AfterRecordModal from '@/components/AfterRecordModal';
import { useQueryClient } from '@tanstack/react-query';
import { useDataStore } from '@/hooks/useDataStore';
import { queryKeys } from '@/config/queryKeys';
import { Z_LAYER } from '@/styles/modalStyles';
import type { PlaytimePlan } from '@/utils/playtimePlanner/types';

const TrainingResourcesModal = lazyModal(() => import('@/components/TrainingResourcesModal'));
const RulesDirectoryModal = lazyModal(() => import('@/components/RulesDirectoryModal'));
const SettingsModal = lazyModal(() => import('@/components/SettingsModal'));
const InstructionsModal = lazyModal(() => import('@/components/InstructionsModal'));
const SeasonTournamentManagementModal = lazyModal(() => import('@/components/SeasonTournamentManagementModal'));
const PersonnelManagerModal = lazyModal(() => import('@/components/PersonnelManagerModal'));
const RosterSettingsModal = lazyModal(() => import('@/components/RosterSettingsModal'));
const TeamManagerModal = lazyModal(() => import('@/components/TeamManagerModal'));
const ExternalGamesModal = lazyModal(() => import('@/components/ExternalGamesModal'));
const LoadGameModal = lazyModal(() => import('@/components/LoadGameModal'));
const NewGameSetupModal = lazyModal(() => import('@/components/NewGameSetupModal'));
const PlaytimePlannerModal = lazyModal(() => import('@/components/PlaytimePlannerModal'));
const GameStatsModal = lazyModal(() => import('@/components/GameStatsModal'));

export interface ClubModalsHostProps {
  /** The page's level crossing: freshly mount the match view (its boot path
   *  loads the persisted current game). Used by the LoadGame pick (L.3a) and
   *  by the roster modal's player-stats shortcut (GameStats is match-side
   *  until L.4). */
  onEnterMatch?: () => void;
  /** The persisted current game was deleted - the page remounts a live match
   *  so it cannot keep autosaving a ghost. No-op on the start screen. */
  onActiveGameDeleted?: () => void;
  /**
   * "Kirjaa tulos" (after-record mode): the game on that screen, or null. The
   * state lives in page.tsx so Home's card can open it too (`openAfterRecord`).
   */
  afterRecordGameId?: string | null;
  /** Kaikki ottelut's "⋯" entry opens the screen through this. */
  onOpenAfterRecord?: (gameId: string) => void;
  /** The screen closed; `changed` = a save happened that "Valmis" did not report. */
  onCloseAfterRecord?: (changed: boolean) => void;
  /** "Valmis": the game is now recorded. */
  onRecorded?: (gameId: string) => void;
  /**
   * The after-record screen rewrote the game the live match has loaded: the
   * page remounts the match so it reads the stored game, instead of saving
   * its stale copy back over the record.
   */
  onActiveGameRewritten?: () => void;
}

/**
 * The attendance sheet at host level. Its own component so the query client
 * and the account are read only while it is open.
 */
function HostAttendanceSheet({ request, onClose, onLiveGameChanged }: {
  request: AttendanceRequest;
  onClose: () => void;
  onLiveGameChanged?: (gameIds: string[]) => void;
}) {
  const queryClient = useQueryClient();
  const { userId } = useDataStore();
  return (
    <AttendanceSheet
      gameId={request.gameId}
      mode={request.mode}
      userId={userId}
      onClose={onClose}
      onSaved={(gameId) => {
        // The live match, when it is this game (the planner's re-apply hook),
        // and every saved-games reader.
        onLiveGameChanged?.([gameId]);
        void queryClient.invalidateQueries({ queryKey: [...queryKeys.savedGames, userId] });
      }}
      onStart={request.onStart}
    />
  );
}

/**
 * "Kirjaa tulos" at host level. It never loads the game into the match
 * session; when the match on screen IS this game, its pending autosave is
 * landed first, and it is remounted from storage after a change.
 */
function HostAfterRecord({ gameId, liveGameId, onFlushLiveGame, onClose, onRecorded, onActiveGameRewritten }: {
  gameId: string;
  liveGameId: string | null | undefined;
  onFlushLiveGame?: () => Promise<void>;
  onClose: (changed: boolean) => void;
  onRecorded?: (gameId: string) => void;
  onActiveGameRewritten?: () => void;
}) {
  const queryClient = useQueryClient();
  const { userId } = useDataStore();
  const [ready, setReady] = React.useState(!onFlushLiveGame);
  const changedRef = React.useRef(false);
  const recordedRef = React.useRef(false);
  React.useEffect(() => {
    if (ready || !onFlushLiveGame) return;
    let cancelled = false;
    void onFlushLiveGame()
      .catch(() => undefined)
      .then(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [ready, onFlushLiveGame]);
  if (!ready) return null;
  return (
    <AfterRecordModal
      gameId={gameId}
      userId={userId}
      onSaved={() => {
        changedRef.current = true;
        void queryClient.invalidateQueries({ queryKey: [...queryKeys.savedGames, userId] });
      }}
      onRecorded={(id) => {
        recordedRef.current = true;
        onRecorded?.(id);
      }}
      onClose={() => {
        const changed = changedRef.current;
        onClose(changed && !recordedRef.current);
        // The live match holds its own copy of this game: reload it.
        if (changed && onFlushLiveGame && liveGameId === gameId) {
          void queryClient
            .invalidateQueries({ queryKey: [...queryKeys.savedGames, userId] })
            .finally(() => onActiveGameRewritten?.());
        }
      }}
    />
  );
}

/** The compact plan screen as a full-screen layer over Home. */
function HostPlanQuickView({ target, onClose }: { target: PlanQuickViewTarget; onClose: () => void }) {
  const { userId } = useDataStore();
  // Hardware back closes the layer like any other surface.
  useModalHardwareBack(true, onClose);
  return (
    <div className={`fixed inset-0 ${Z_LAYER.modal}`} data-testid="plan-quick-view-layer">
      <PlanQuickView planId={target.planId} gameId={target.gameId} userId={userId} onDone={onClose} />
    </div>
  );
}

export default function ClubModalsHost({
  onEnterMatch,
  onActiveGameDeleted,
  afterRecordGameId = null,
  onOpenAfterRecord,
  onCloseAfterRecord,
  onRecorded,
  onActiveGameRewritten,
}: ClubModalsHostProps = {}) {
  const { t } = useTranslation();
  const {
    isTrainingResourcesOpen,
    setIsTrainingResourcesOpen,
    isRulesDirectoryOpen,
    setIsRulesDirectoryOpen,
    isInstructionsModalOpen,
    setIsInstructionsModalOpen,
    isSettingsModalOpen,
    setIsSettingsModalOpen,
    settingsInitialTab,
    isSeasonTournamentModalOpen,
    setIsSeasonTournamentModalOpen,
    competitionManagerKind,
    competitionManagerTarget,
    isPersonnelManagerOpen,
    setIsPersonnelManagerOpen,
    isRosterModalOpen,
    setIsRosterModalOpen,
    isTeamManagerOpen,
    setIsTeamManagerOpen,
    isExternalGamesOpen,
    setIsExternalGamesOpen,
    externalGamesPlayerId,
    setExternalGamesPlayerId,
    isLoadGameModalOpen,
    setIsLoadGameModalOpen,
    isNewGameSetupModalOpen,
    setIsNewGameSetupModalOpen,
    playerIdsForNewGame,
    setPlayerIdsForNewGame,
    keptNewGameFormRef,
    isPlaytimePlannerOpen,
    setIsPlaytimePlannerOpen,
    plannerTarget,
    setPlannerTarget,
    plannerLiveGameHooks,
    attendanceRequest,
    setAttendanceRequest,
    planQuickViewTarget,
    setPlanQuickViewTarget,
    isClubStatsOpen,
    setIsClubStatsOpen,
    clubStatsInitialTab,
    clubStatsInitialTeamId,
    clubStatsInitialCompetitionId,
    openClubStatsToTab,
    selectedPlayerForStats,
    setSelectedPlayerForStats,
  } = useModalContext();

  // After an update the modals' new code is only on the device once fetched. Fetch it
  // in the background (idle + online) so the service worker has it for offline use.
  // Production only: in dev it would compile every modal up front.
  React.useEffect(() => {
    if (process.env.NODE_ENV === 'production') warmLazyModals();
  }, []);

  const settings = useAppSettingsController();
  const seasonTournament = useSeasonTournamentManagement(isSeasonTournamentModalOpen);
  const personnelManager = usePersonnelManager();
  const rosterSettings = useRosterSettingsController();
  const { data: teams = [], isLoading: isTeamsLoading } = useTeamsQuery();
  const { data: allTeams = [], isLoading: isLoadingAllTeams, isLoadingError: allTeamsLoadFailed } = useAllTeamsQuery(isTeamManagerOpen);
  // The match registers this while mounted (L.3c hooks) - the crossings
  // reuse it to land pending edits before switching games.
  const flushLiveMatch = plannerLiveGameHooks
    ? async () => { await plannerLiveGameHooks.onFlushLiveGame(); }
    : undefined;
  const loadGame = useLoadGameController({
    flushLiveMatch,
    onEnterMatch: () => {
      // Fires only on a SUCCESSFUL load: close whichever surface initiated
      // it (the LoadGame modal or the club-stats game log) - a failed pick
      // keeps the surface open with the error visible.
      setIsLoadGameModalOpen(false);
      setIsClubStatsOpen(false);
      // A competition summary's game row (#34).
      setIsSeasonTournamentModalOpen(false);
      setSelectedPlayerForStats(null);
      onEnterMatch?.();
    },
    onActiveGameDeleted,
  });

  /**
   * What the Rules screen should open on. Derived from the coach's own games:
   * the futsal formats table used to sit on screen for everyone, which reflected
   * what was available to build rather than what anyone plays.
   */
  const rulesContext = React.useMemo(
    () => preferredRulesContext(loadGame.savedGames, teams),
    [loadGame.savedGames, teams],
  );
  const clubStats = useClubStatsController();
  /**
   * The planner's "Luo ottelu": the plan + planned game the open new-game form
   * was started from. The planner closes while the form is open (one surface
   * at a time); cancelling the form returns to that plan.
   */
  const [newGamePlanSource, setNewGamePlanSource] = React.useState<
    { plan: PlaytimePlan; planGameId: string } | null
  >(null);
  const newGameSetup = useNewGameSetupController({
    flushLiveMatch,
    onGameCreated: () => {
      setIsNewGameSetupModalOpen(false);
      setPlayerIdsForNewGame(null);
      setNewGamePlanSource(null);
      keptNewGameFormRef.current = null;
      onEnterMatch?.();
    },
  });

  // The venue book, kept in settings so a deleted match forgets nothing.
  const knownVenues = useKnownVenues(newGameSetup.savedGames);

  // Every opponent name this coach has used: the competition lists they
  // curated, plus whatever they typed into past games. Derived, never stored -
  // a global opponent list with an edit button is the first step back toward
  // treating opponents as entities, which is what the design rejects.
  const knownOpponents = React.useMemo(
    () => knownOpponentPool(seasonTournament.seasons, Object.values(newGameSetup.savedGames ?? {}), seasonTournament.tournaments),
    [seasonTournament.seasons, seasonTournament.tournaments, newGameSetup.savedGames],
  );

  /**
   * Opponent names each competition has ALREADY MET, keyed by season or
   * tournament id. Derived, never stored, exactly like knownOpponents above.
   *
   * WHY THIS EXISTS AT ALL. A season carries a curated `opponents` list, but
   * prod says 0 of 9 seasons have one - curating twelve names up front is
   * homework, and typing the opponent takes two seconds, so the homework does
   * not happen and the list stays empty forever. Games already record who was
   * played; that IS the league's team list, arriving for free, one fixture at
   * a time. The dropdown becomes useful on game two instead of after a chore.
   *
   * It covers tournaments too, which is deliberate: prod shows only 6.5% of
   * tournament games are against a team met again in the same tournament, so
   * asking a coach to curate a tournament list would never pay - but deriving
   * one costs nothing and helps the cases that do repeat.
   */
  // Enabled only while the new-game form is open: nothing else on this host
  // renames an opponent, so the queries behind it stay idle otherwise.
  const { renameOpponent } = useOpponentRename(isNewGameSetupModalOpen);

  const playedOpponentsByCompetition = React.useMemo(
    () => playedOpponentsFromGames(Object.values(newGameSetup.savedGames ?? {})),
    [newGameSetup.savedGames],
  );

  // Cancel/close for NewGameSetup: reset the controller's slider state and
  // clear the shared prefill so the next open starts from modal defaults.
  const handleCloseNewGameSetup = () => {
    newGameSetup.handleCancelNewGameSetup();
    setIsNewGameSetupModalOpen(false);
    setPlayerIdsForNewGame(null);
    setNewGamePlanSource(null);
  };
  // "Aloita alusta": drop the kept form and mount a new one, so nothing of the
  // old form (typed text, open pickers, errors) can linger.
  const [newGameFormKey, setNewGameFormKey] = React.useState(0);
  const handleStartNewGameOver = () => {
    newGameSetup.handleCancelNewGameSetup();
    keptNewGameFormRef.current = null;
    setNewGameFormKey((key) => key + 1);
  };
  /**
   * Cancel / back out of the form. Started from the planner's "Luo ottelu":
   * return to that plan's game list rather than dropping the coach on Home.
   * Only the form's own Cancel: leaving for the team manager must not reopen
   * the planner on top of it, and hardware back stays a plain close (opening
   * another layer inside a back navigation fights the history guards).
   */
  const handleCancelNewGameSetup = () => {
    const source = newGamePlanSource;
    handleCloseNewGameSetup();
    if (source) {
      setPlannerTarget({ planId: source.plan.id, planGameId: source.planGameId, tab: 'plan' });
      setIsPlaytimePlannerOpen(true);
    }
  };

  const handleCloseRosterModal = () => setIsRosterModalOpen(false);

  // An empty club roster opens the setup as usual: its player list shows
  // "Joukkueessa ei vielä pelaajia" with an inline add (review C4), so there is
  // no add-players detour. While the roster query is LOADING the setup waits,
  // so an empty list never flashes over a populated roster.
  // The form's defaults (team, players, previous game, competition) are applied
  // ONCE when it opens, so it also waits for the teams, games and competitions
  // while they are LOADING (a cold start). A failed query is not loading: the
  // form then opens with whatever loaded, never stuck.
  const isNewGameDefaultsDataLoading =
    isTeamsLoading || !!newGameSetup.isSavedGamesLoading || !!seasonTournament.isCompetitionsLoading;
  const showNewGameSetup =
    isNewGameSetupModalOpen &&
    !newGameSetup.isRosterLoading &&
    !isNewGameDefaultsDataLoading;

  // Roster modal's per-player stats shortcut: set the shared deep-link and
  // open the HOST-level club stats on the player tab (L.4) - no match mount.
  const handleOpenPlayerStats = (playerId: string) => {
    const player = rosterSettings.availablePlayers.find((p) => p.id === playerId);
    if (!player) return;
    setSelectedPlayerForStats(player);
    setIsRosterModalOpen(false);
    openClubStatsToTab('player');
  };

  // Roster menu's "Ulkoiset pelit": the same sideways move as the stats
  // shortcut, into the dedicated modal with the player already picked.
  const handleOpenExternalGames = (playerId: string) => {
    setExternalGamesPlayerId(playerId);
    setIsRosterModalOpen(false);
    setIsExternalGamesOpen(true);
  };
  const handleCloseExternalGames = () => {
    setIsExternalGamesOpen(false);
    setExternalGamesPlayerId(null);
  };

  // Closing club stats clears the player deep-link so the NEXT open (from
  // any entry) starts fresh instead of landing on a stale player tab.
  const handleCloseClubStats = () => {
    setIsClubStatsOpen(false);
    setSelectedPlayerForStats(null);
  };

  // Hardware-back contract (modal governance): back closes the topmost modal.
  // Training, Rules and Club stats can be opened from the MATCH menu, so they
  // stack ON TOP of the match view's Home sentinel (page.tsx: screen==='home').
  // They must be PREEMPTIVE sub-guards so back#1 closes them without re-arming
  // the sentinel below (the setTimeout re-arm fails on Android WebViews, which
  // made back#2 exit the app). As sub-guards they also work when opened from
  // club Home (single level - back closes them, then back exits at the root).
  useHardwareBackSubLevel(isTrainingResourcesOpen, () => setIsTrainingResourcesOpen(false));
  useHardwareBackSubLevel(isRulesDirectoryOpen, () => setIsRulesDirectoryOpen(false));
  useModalHardwareBack(isInstructionsModalOpen, () => setIsInstructionsModalOpen(false));
  // Settings opened FROM club stats ("Määritä ajanjakso") sits above club stats'
  // sub-guard entry, so it needs a sub-guard of its own (review 7.8): on the shared
  // sentinel, back reached club stats' guard first and closed the stats underneath
  // instead of Settings on top. Anywhere else it uses the sentinel as before.
  useModalHardwareBack(isSettingsModalOpen && !isClubStatsOpen, () => setIsSettingsModalOpen(false));
  useHardwareBackSubLevel(isSettingsModalOpen && isClubStatsOpen, () => setIsSettingsModalOpen(false));
  useModalHardwareBack(isSeasonTournamentModalOpen, () => setIsSeasonTournamentModalOpen(false));
  useModalHardwareBack(isPersonnelManagerOpen, () => setIsPersonnelManagerOpen(false));
  useModalHardwareBack(isRosterModalOpen, handleCloseRosterModal);
  useModalHardwareBack(isTeamManagerOpen, () => setIsTeamManagerOpen(false));
  useModalHardwareBack(isExternalGamesOpen, handleCloseExternalGames);
  useModalHardwareBack(isLoadGameModalOpen, () => setIsLoadGameModalOpen(false));
  useModalHardwareBack(isNewGameSetupModalOpen, handleCloseNewGameSetup);
  // Planner hardware-back is owned by PlaytimePlannerModal itself (one
  // branching entry: plan->manager->close). Not registered here.
  // Club stats ("Joukkueen tilastot") opens over the match from the match menu -
  // preemptive sub-guard so back#1 closes it and back#2 reaches Home (see above).
  useHardwareBackSubLevel(isClubStatsOpen, handleCloseClubStats);
  // The hard-reset confirm stacks ON TOP of Settings. A PREEMPTIVE sub-guard
  // (not useModalHardwareBack): back#1 dismisses the confirm and leaves the
  // Settings sentinel intact, so back#2 closes Settings. useModalHardwareBack
  // would re-push Settings' sentinel via setTimeout after back#1 - a re-arm that
  // fails on Android WebViews, exiting the app on back#2.
  useHardwareBackSubLevel(settings.showHardResetConfirm, () => settings.setShowHardResetConfirm(false));

  if (settings.isResetting) {
    // Defense-in-depth during a data wipe: render ONLY the blocking overlay.
    // All lifted modals (incl. the Settings modal the reset was launched
    // from) unmount so nothing under the overlay can touch storage.
    return (
      <MessagePage
        overlay
        className="z-[9999]"
        role="alert"
        aria-live="assertive"
        data-testid="reset-overlay"
        title={t('reset.resetting', 'Resetting Application...')}
        actions={<MessageSpinner />}
      >
        <p>{t('reset.pleaseWait', 'Please wait while we clear all data')}</p>
      </MessagePage>
    );
  }

  return (
    <>
      {isTrainingResourcesOpen && (
        <TrainingResourcesModal isOpen onClose={() => setIsTrainingResourcesOpen(false)} />
      )}
      {isRulesDirectoryOpen && (
        <RulesDirectoryModal
          isOpen
          onClose={() => setIsRulesDirectoryOpen(false)}
          // Defaults from the coach's OWN games, not from what happened to be
          // easiest to build. See utils/rulesContext.
          defaultSport={rulesContext.sport}
          defaultAgeGroup={rulesContext.ageGroup}
        />
      )}
      {isInstructionsModalOpen && (
        <InstructionsModal isOpen onClose={() => setIsInstructionsModalOpen(false)} />
      )}
      {isSeasonTournamentModalOpen && (
        <SeasonTournamentManagementModal
          isOpen
          kind={competitionManagerKind}
          openItemId={competitionManagerTarget && 'itemId' in competitionManagerTarget ? competitionManagerTarget.itemId : undefined}
          openCreate={!!competitionManagerTarget && 'create' in competitionManagerTarget}
          onClose={() => setIsSeasonTournamentModalOpen(false)}
          // Archived ones too: "Show archived" restores them (review 7.20).
          seasons={seasonTournament.allSeasons}
          tournaments={seasonTournament.allTournaments}
          masterRoster={seasonTournament.masterRoster}
          addSeasonMutation={seasonTournament.addSeasonMutation}
          addTournamentMutation={seasonTournament.addTournamentMutation}
          updateSeasonMutation={seasonTournament.updateSeasonMutation}
          deleteSeasonMutation={seasonTournament.deleteSeasonMutation}
          updateTournamentMutation={seasonTournament.updateTournamentMutation}
          deleteTournamentMutation={seasonTournament.deleteTournamentMutation}
          /* The summary page (#34): the games from the saved-games query this
             host already holds; a row is the LoadGame level crossing (the
             manager closes on SUCCESS via onEnterMatch above). */
          savedGames={loadGame.savedGames}
          gamesLoading={loadGame.isLoadingGamesList}
          gamesLoadFailed={!!loadGame.loadGamesListError}
          onOpenGame={(gameId) => { void loadGame.handleLoadGame(gameId); }}
          /* "Näytä kaikki tilastot": sideways into club stats, filtered to
             this competition (as the roster's player-stats shortcut). */
          onOpenStats={(competitionKind, competitionId) => {
            setIsSeasonTournamentModalOpen(false);
            openClubStatsToTab(competitionKind, { competitionId });
          }}
        />
      )}
      {isLoadGameModalOpen && (
        <LoadGameModal
          isOpen
          onClose={() => setIsLoadGameModalOpen(false)}
          savedGames={loadGame.savedGames}
          onLoad={loadGame.handleLoadGame}
          onDelete={loadGame.handleDeleteGame}
          onExportOneJson={loadGame.handleExportOneJson}
          onExportOneExcel={loadGame.handleExportOneExcel}
          onAfterRecord={onOpenAfterRecord}
          currentGameId={loadGame.currentGameId}
          seasons={seasonTournament.seasons}
          tournaments={seasonTournament.tournaments}
          teams={teams}
          isLoadingGamesList={loadGame.isLoadingGamesList}
          loadGamesListError={loadGame.loadGamesListError}
          isGameLoading={loadGame.isGameLoading}
          gameLoadError={loadGame.gameLoadError}
          isGameDeleting={loadGame.isGameDeleting}
          gameDeleteError={loadGame.gameDeleteError}
          processingGameId={loadGame.processingGameId}
        />
      )}
      {/* "Kirjaa tulos": over Kaikki ottelut or Home; closing returns there. */}
      {afterRecordGameId && (
        <HostAfterRecord
          key={afterRecordGameId}
          gameId={afterRecordGameId}
          liveGameId={loadGame.currentGameId}
          onFlushLiveGame={plannerLiveGameHooks?.onFlushLiveGame}
          onClose={(changed) => onCloseAfterRecord?.(changed)}
          onRecorded={onRecorded}
          onActiveGameRewritten={onActiveGameRewritten}
        />
      )}
      {showNewGameSetup && (
        <NewGameSetupModal
          key={newGameFormKey}
          isOpen
          keptFormRef={keptNewGameFormRef}
          onStartOver={handleStartNewGameOver}
          knownVenues={knownVenues}
          initialPlayerSelection={playerIdsForNewGame}
          demandFactor={newGameSetup.newGameDemandFactor}
          onDemandFactorChange={newGameSetup.setNewGameDemandFactor}
          onManageTeamRoster={() => {
            handleCloseNewGameSetup();
            setIsTeamManagerOpen(true);
          }}
          onStart={newGameSetup.handleStartNewGameWithSetup}
          onAddPlayerToRoster={(name, nickname) => rosterSettings.handleAddPlayerReturning({ name, nickname })}
          onCancel={handleCancelNewGameSetup}
          planSource={newGamePlanSource}
          masterRoster={newGameSetup.masterRoster}
          seasons={seasonTournament.seasons}
          tournaments={seasonTournament.tournaments}
          teams={teams}
          personnel={personnelManager.personnel}
          savedGames={newGameSetup.savedGames}
          /* Remember a newly typed opponent on the league, so the next game
             can pick it from the list. Uses the mutation this host already
             owns; the modal itself stays free of a QueryClient dependency. */
          onAddOpponentToSeason={async (seasonId, opponentName) => {
            const season = seasonTournament.seasons.find((s) => s.id === seasonId);
            if (!season) return;
            await seasonTournament.updateSeasonMutation.mutateAsync({
              ...season,
              opponents: addOpponentToList(season.opponents ?? [], opponentName),
            });
          }}
          knownOpponents={knownOpponents}
          playedOpponentsByCompetition={playedOpponentsByCompetition}
          /* Lets a coach refuse an adopted spelling and push their own over
             the history. Same hook the sweep tool uses, so the two entry
             points cannot do different things to the data. */
          onRenameOpponent={renameOpponent}
        />
      )}
      {/* "Ketkä ovat paikalla?" - from Home's next-game card or the match
          menu before kick-off. A save that changed the game refreshes the
          live match when it is the one on screen (the same hook the
          planner's re-apply uses) and every saved-games reader. */}
      {attendanceRequest && (
        <HostAttendanceSheet
          key={attendanceRequest.gameId}
          request={attendanceRequest}
          onClose={() => setAttendanceRequest(null)}
          onLiveGameChanged={plannerLiveGameHooks?.onLinkedGamesUpdated}
        />
      )}
      {/* Home's "Näytä suunnitelma": the one-game plan screen as a layer. */}
      {planQuickViewTarget && (
        <HostPlanQuickView target={planQuickViewTarget} onClose={() => setPlanQuickViewTarget(null)} />
      )}
      {isPlaytimePlannerOpen && (
        <PlaytimePlannerModal
          isOpen
          onClose={() => setIsPlaytimePlannerOpen(false)}
          onFlushLiveGame={plannerLiveGameHooks?.onFlushLiveGame}
          onLinkedGamesUpdated={plannerLiveGameHooks?.onLinkedGamesUpdated}
          initialTarget={plannerTarget}
          onTargetConsumed={() => setPlannerTarget(null)}
          /* The round trip's return leg: close the planner and load the game,
             so a coach moves plan -> match in one tap instead of backing out
             to Home and hunting through saved games. */
          onOpenGame={(gameId) => {
            setIsPlaytimePlannerOpen(false);
            setPlannerTarget(null);
            void loadGame.handleLoadGame(gameId);
          }}
          /* "Luo ottelu": the new-game form, prefilled from this planned game. */
          onCreateGame={(plan, planGameId) => {
            setIsPlaytimePlannerOpen(false);
            setPlannerTarget(null);
            setPlayerIdsForNewGame(null);
            setNewGamePlanSource({ plan, planGameId });
            setIsNewGameSetupModalOpen(true);
          }}
        />
      )}
      {isClubStatsOpen && (
        <GameStatsModal
          isOpen
          onClose={handleCloseClubStats}
          aggregateOnly
          /* Neutral current-game props: the current-game tab is hidden in
             aggregateOnly mode and there is no live match behind this
             surface. */
          teamName=""
          opponentName=""
          gameDate=""
          homeScore={0}
          awayScore={0}
          homeOrAway="home"
          availablePlayers={[]}
          gameEvents={[]}
          selectedPlayerIds={[]}
          savedGames={clubStats.savedGames}
          gamesLoading={clubStats.gamesLoading}
          gamesLoadFailed={clubStats.gamesLoadFailed}
          currentGameId={null}
          masterRoster={clubStats.masterRoster}
          personnelDirectory={personnelManager.personnel}
          onExportAggregateExcel={clubStats.handleExportAggregateExcel}
          onExportPlayerExcel={clubStats.handleExportPlayerExcel}
          initialSelectedPlayerId={selectedPlayerForStats?.id}
          initialTab={clubStatsInitialTab}
          initialTeamId={clubStatsInitialTeamId}
          initialCompetitionId={clubStatsInitialCompetitionId}
          onGameClick={(gameId) => {
            /* The log's game rows are the LoadGame level crossing. The
               surface closes via the load controller's onEnterMatch - i.e.
               only on SUCCESS; a stale row (game deleted elsewhere) keeps
               it open and the controller toasts the error. */
            void loadGame.handleLoadGame(gameId);
          }}
          onOpenSettings={() => setIsSettingsModalOpen(true)}
        />
      )}
      {isRosterModalOpen && (
        <RosterSettingsModal
          isOpen
          onClose={handleCloseRosterModal}
          availablePlayers={rosterSettings.availablePlayers}
          onUpdatePlayer={rosterSettings.handleUpdatePlayerForModal}
          onRenamePlayer={rosterSettings.handleRenamePlayerForModal}
          onSetJerseyNumber={rosterSettings.handleSetJerseyNumberForModal}
          onSetPlayerNotes={rosterSettings.handleSetPlayerNotesForModal}
          onRemovePlayer={rosterSettings.handleRemovePlayerForModal}
          onAddPlayer={rosterSettings.handleAddPlayerForModal}
          isRosterUpdating={rosterSettings.isRosterUpdating}
          rosterError={rosterSettings.rosterError}
          isRosterLoading={rosterSettings.isRosterLoading}
          rosterLoadFailed={rosterSettings.rosterLoadFailed}
          onOpenPlayerStats={handleOpenPlayerStats}
          onOpenExternalGames={handleOpenExternalGames}
        />
      )}
      {isExternalGamesOpen && (
        <ExternalGamesModal
          isOpen
          onClose={handleCloseExternalGames}
          players={rosterSettings.availablePlayers}
          seasons={seasonTournament.seasons}
          tournaments={seasonTournament.tournaments}
          teams={teams}
          initialPlayerId={externalGamesPlayerId}
          playersLoading={newGameSetup.isRosterLoading}
          opponentPool={knownOpponents}
        />
      )}
      {isTeamManagerOpen && (
        <TeamManagerModal
          isOpen
          onClose={() => setIsTeamManagerOpen(false)}
          // Archived teams too: "Show Archived" restores them (review 7.20).
          teams={allTeams}
          isLoadingTeams={isLoadingAllTeams}
          teamsLoadFailed={allTeamsLoadFailed}
          masterRoster={rosterSettings.availablePlayers}
          onAddPlayerToRoster={(name, nickname) => rosterSettings.handleAddPlayerReturning({ name, nickname })}
        />
      )}
      {isPersonnelManagerOpen && (
        <PersonnelManagerModal
          isOpen
          onClose={() => setIsPersonnelManagerOpen(false)}
          personnel={personnelManager.personnel}
          onAddPersonnel={personnelManager.addPersonnel}
          onUpdatePersonnel={personnelManager.updatePersonnel}
          onRemovePersonnel={personnelManager.removePersonnel}
          isUpdating={personnelManager.isLoading}
          isLoadingList={personnelManager.isLoadingList}
          listLoadFailed={personnelManager.listLoadFailed}
        />
      )}
      {isSettingsModalOpen && (
        <SettingsModal
          isOpen
          onClose={() => setIsSettingsModalOpen(false)}
          language={settings.appLanguage}
          onLanguageChange={settings.setAppLanguage}
          defaultTeamName={settings.defaultTeamNameSetting}
          onDefaultTeamNameChange={settings.setDefaultTeamNameSetting}
          onHardResetApp={settings.handleHardResetApp}
          onCreateBackup={settings.handleCreateBackup}
          onCloudDataDownload={settings.handleCloudDataDownload}
          initialTab={settingsInitialTab}
          onResyncFromCloud={settings.handleResyncFromCloud}
          onFactoryReset={settings.handleFactoryReset}
        />
      )}

      <ConfirmationModal
        isOpen={settings.showHardResetConfirm}
        title={t('controlBar.hardResetTitle', 'Reset Application')}
        message={t('controlBar.hardResetConfirmation', 'Are you sure you want to completely reset the application? All saved data (players, stats, positions) will be permanently lost.')}
        warningMessage={t('controlBar.hardResetWarning', 'This action cannot be undone. All your data will be permanently deleted.')}
        onConfirm={settings.handleHardResetConfirmed}
        onCancel={() => settings.setShowHardResetConfirm(false)}
        confirmLabel={t('common.reset', 'Reset')}
        variant="danger"
      />
    </>
  );
}
