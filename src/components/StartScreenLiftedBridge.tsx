'use client';

/**
 * Bridges Home-screen taps for LIFTED modals straight to ModalProvider state
 * (two-level restructure, L.2). Before this, every StartScreen entry routed
 * through page.tsx's handleAction -> setScreen('home'), which mounted the
 * whole match view just to float a modal over it - the facade the L-waves
 * exist to remove. Match-bound actions (resume, the first-time Get Started)
 * still come in via props from page.tsx and switch screens; New Game (L.3b)
 * and Load Game (L.3a) open in place and only enter the match once a game
 * is actually picked/created; the planner (L.3c) and team stats (L.4) open
 * in place with no game mount at all.
 *
 * Lives as its own component because the page component renders OUTSIDE
 * ModalProvider and cannot call useModalContext itself.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import StartScreen from '@/components/StartScreen';
import { lazyModal } from '@/components/lazyModal';
import { useBasicHomeActions } from '@/hooks/useBasicHomeActions';
import { useOnboardingUserId } from '@/components/setupWizardActive';
import { readNextGameStepDraft } from '@/utils/nextGameStepDraft';
import { Z_LAYER } from '@/styles/modalStyles';
import { useModalContext } from '@/contexts/ModalProvider';
import { useAppLayout, useSetAppLayout } from '@/hooks/useAppLayout';
import { useToast } from '@/contexts/ToastProvider';
import { useTranslation } from 'react-i18next';
import { LayoutNoticeHost } from '@/components/LayoutNoticeDialog';
import MarketingConsentPrompt from '@/components/MarketingConsentPrompt';
import type { LayoutNoticeFacts } from '@/utils/layoutNotice';
import { getGame } from '@/utils/savedGames';
import { buildGameRecap } from '@/utils/gameRecap';
import { ScoreHero, type ScoreHeroGame } from '@/components/ReportHero';
import logger from '@/utils/logger';

/** "Milloin seuraava peli?" + the plan screen (basic Home's "Uusi ottelu", R1). */
const NextGameFlow = lazyModal(() => import('@/components/NextGameFlow'));
/** The ended-match card's "Jaa otteluraportti": the same report the match's stats share. */
const GameRecapModal = lazyModal(() => import('@/components/GameRecapModal'));

type StartScreenProps = React.ComponentProps<typeof StartScreen>;

/** The entries whose modals render in ClubModalsHost - opened in place. */
type LiftedHandlerProps =
  | 'onLoadGame'
  | 'onAddExternalGame'
  | 'onNewGame'
  | 'onOpenPlanner'
  | 'onViewStats'
  | 'onViewStatsTab'
  | 'onViewTeamStats'
  | 'onViewCompetitionStats'
  | 'onAddCompetition'
  | 'onManageRoster'
  | 'onManageTeams'
  | 'onManagePersonnel'
  | 'onManageSeasons'
  | 'onManageTournaments'
  | 'onOpenTraining'
  | 'onOpenBackup'
  | 'onOpenAccount'
  | 'onOpenRules'
  | 'onOpenGuide'
  | 'onOpenSettings'
  | 'appLayout'
  | 'onSwitchToFullLayout'
  | 'onOpenAttendance'
  | 'onShowPlan'
  | 'onOpenPlannerAt'
  | 'onCreatePlanMatches'
  | 'onDeleteGame'
  | 'onPlanGame'
  | 'onEndMatch'
  | 'onShareReport'
  | 'onAddPlayers';

export type StartScreenLiftedBridgeProps = Omit<StartScreenProps, LiftedHandlerProps> & {
  /** Called after a setup-relevant modal (roster/teams/competitions/new game)
      closes, so page.tsx can re-check its Home flags - adding players there must
      graduate a first-time user off the first-run panel to the normal Home. */
  onSetupModalsClosed?: () => void;
  /** Facts for the basic-layout notice (see utils/layoutNotice.ts); null until read. */
  layoutNoticeFacts?: LayoutNoticeFacts | null;
  /** Whether a plan exists; undefined until the plans have been read. */
  consentHasPlan?: boolean;
};

export default function StartScreenLiftedBridge({ onSetupModalsClosed, layoutNoticeFacts = null, consentHasPlan, ...props }: StartScreenLiftedBridgeProps) {
  const {
    setIsLoadGameModalOpen,
    setIsExternalGamesOpen,
    setExternalGamesPlayerId,
    setIsNewGameSetupModalOpen,
    setPlayerIdsForNewGame,
    setIsPlaytimePlannerOpen,
    openClubStatsToTab,
    setIsRosterModalOpen,
    setIsTeamManagerOpen,
    setIsPersonnelManagerOpen,
    setIsSeasonTournamentModalOpen,
    setCompetitionManagerKind,
    setCompetitionManagerTarget,
    setIsTrainingResourcesOpen,
    setIsRulesDirectoryOpen,
    setIsInstructionsModalOpen,
    setIsSettingsModalOpen,
    openSettingsToTab,
    isRosterModalOpen,
    isNewGameSetupModalOpen,
    isSeasonTournamentModalOpen,
    isTeamManagerOpen,
    isPersonnelManagerOpen,
    isLoadGameModalOpen,
    isSettingsModalOpen,
    isExternalGamesOpen,
    isClubStatsOpen,
    setPlannerTarget,
    attendanceRequest,
    setAttendanceRequest,
    planQuickViewTarget,
    setPlanQuickViewTarget,
    isPlaytimePlannerOpen,
    isTrainingResourcesOpen,
    isRulesDirectoryOpen,
    isInstructionsModalOpen,
  } = useModalContext();
  const { t } = useTranslation();
  const { showToast } = useToast();
  // The account's layout (Onboarding v3); undefined while settings load.
  const layout = useAppLayout();
  const setAppLayout = useSetAppLayout();
  const isBasic = layout === 'basic';
  // The settled account id (undefined while auth resolves) - the key the
  // next-game step's answers are kept under.
  const accountId = useOnboardingUserId();

  /**
   * Basic Home's "Uusi ottelu" (R1): the short next-game step, not the full
   * form. Open while its answers are kept on the device, so a reload or an
   * app kill brings the coach back to it (R3).
   */
  const [nextGameFlowOpen, setNextGameFlowOpen] = React.useState(false);
  const reopenCheckedForRef = React.useRef<string | null | undefined>(undefined);
  React.useEffect(() => {
    if (!isBasic || accountId === undefined || reopenCheckedForRef.current === accountId) return;
    reopenCheckedForRef.current = accountId;
    // Reading a device store after mount (it is client-only), once per account.
    if (readNextGameStepDraft(accountId)) setNextGameFlowOpen(true);
  }, [isBasic, accountId]);
  const basicActions = useBasicHomeActions(onSetupModalsClosed);

  const planGame = async (gameId: string) => {
    const pair = await basicActions.planGame(gameId);
    if (!pair) return;
    setPlanQuickViewTarget({ planId: pair.planId, gameId: pair.gameId });
  };

  const [report, setReport] = React.useState<{ text: string; game: ScoreHeroGame } | null>(null);
  const shareReport = async (gameId: string) => {
    try {
      const game = await getGame(gameId, accountId ?? undefined);
      if (!game) throw new Error('game not found');
      setReport({
        text: buildGameRecap(game, game.availablePlayers ?? [], (key, fallback, options) =>
          (options ? t(key, { defaultValue: fallback, ...options }) : t(key, fallback)) as string),
        game,
      });
    } catch (error) {
      logger.error('[StartScreenLiftedBridge] match report failed:', error);
      showToast(t('basicHome.reportError', 'Could not open the match report. Please try again.'), 'error');
    }
  };

  // The page's Home flags (hasPlayers -> isFirstTimeUser, the setup tracker) and
  // its summary are snapshotted in checkAppState, which re-runs only on mount
  // and on auth changes - not when a modal closes. So every modal that can
  // change what Home shows has to say so on its way out.
  //
  // THE LOAD-GAME MODAL IS IN THIS LIST because it is the only place a game can
  // be DELETED, and leaving it out was a real bug: the owner deleted the
  // fixture Home was advertising as the next match and Home went on advertising
  // it, because the summary still held the copy fetched before the deletion.
  // Deleting is not the only reason either - loading a different game moves the
  // Jatka card, and both are invisible until something asks for fresh data.
  //
  // SO IS SETTINGS, for the same reason and found the same way: the starting
  // point and the arrival buffer both feed the departure time on the card, and
  // setting them left Home showing what it had worked out before they existed.
  //
  // AND THE EXTERNAL GAMES WINDOW (review 5.8): its goals count toward the Home top
  // scorer, so a game added from "Täydennä pelaajan tilastoja" must show on closing.
  //
  // AND TEAM STATISTICS (review 7.18): its "Check team names" renames opponents in
  // games, and Home's recent-results strip and last-opened card kept the old spelling.
  //
  // AND THE ATTENDANCE SHEET, THE PLAN SCREEN AND THE PLANNER (Onboarding v3):
  // each can change the next game's squad or plan, which the basic card shows.
  const anyHomeAffectingModalOpen = isRosterModalOpen || isNewGameSetupModalOpen ||
    isSeasonTournamentModalOpen || isTeamManagerOpen || isPersonnelManagerOpen ||
    isLoadGameModalOpen || isSettingsModalOpen || isExternalGamesOpen || isClubStatsOpen ||
    !!attendanceRequest || !!planQuickViewTarget || isPlaytimePlannerOpen || nextGameFlowOpen;
  const prevOpen = React.useRef(anyHomeAffectingModalOpen);
  React.useEffect(() => {
    if (prevOpen.current && !anyHomeAffectingModalOpen) onSetupModalsClosed?.();
    prevOpen.current = anyHomeAffectingModalOpen;
  }, [anyHomeAffectingModalOpen, onSetupModalsClosed]);

  // "Kaikki toiminnot" and the basic-layout notice switch the same way.
  const switchToFullLayout = () => {
    void setAppLayout('full').then((ok) => {
      if (!ok) showToast(t('settingsModal.saveSettingError', 'Failed to save setting. Please try again.'), 'error');
      // Home's summary depends on the layout (R2): rebuild it.
      else onSetupModalsClosed?.();
    });
  };

  const openFullNewGame = () => {
    // From Home there is no live selection to carry over - null lets the
    // modal default to the full roster. (Match-side openers prefill the
    // current game's selection through the same shared state.)
    setPlayerIdsForNewGame(null);
    setIsNewGameSetupModalOpen(true);
  };

  return (
    <>
    <StartScreen
      {...props}
      onLoadGame={() => setIsLoadGameModalOpen(true)}
      onAddExternalGame={() => {
        setExternalGamesPlayerId(null);
        setIsExternalGamesOpen(true);
      }}
      // Basic: the short next-game step; full: the New Game form as before.
      onNewGame={isBasic ? () => setNextGameFlowOpen(true) : openFullNewGame}
      onOpenPlanner={() => setIsPlaytimePlannerOpen(true)}
      onViewStats={() => openClubStatsToTab('season')}
      onViewStatsTab={(tab) => openClubStatsToTab(tab)}
      // Tilastot's "Joukkueet" rows: overall stats with that team's filter
      // set ('' = the games naming no team, the stats filter's 'legacy').
      onViewTeamStats={(teamId) => openClubStatsToTab('overall', { teamId: teamId || 'legacy' })}
      // Kilpailut's rows: that league's or tournament's own stats.
      onViewCompetitionStats={(kind, competitionId) => openClubStatsToTab(kind, { competitionId })}
      onManageRoster={() => setIsRosterModalOpen(true)}
      onManageTeams={() => setIsTeamManagerOpen(true)}
      onManagePersonnel={() => setIsPersonnelManagerOpen(true)}
      onManageSeasons={() => {
        setCompetitionManagerKind('season');
        setCompetitionManagerTarget(null);
        setIsSeasonTournamentModalOpen(true);
      }}
      onManageTournaments={() => {
        setCompetitionManagerKind('tournament');
        setCompetitionManagerTarget(null);
        setIsSeasonTournamentModalOpen(true);
      }}
      // Kilpailut's empty "Lisää sarja / turnaus" rows: the manager opens
      // straight onto adding one, and closing it comes back here.
      onAddCompetition={(kind) => {
        setCompetitionManagerKind(kind);
        setCompetitionManagerTarget({ create: true });
        setIsSeasonTournamentModalOpen(true);
      }}
      onOpenTraining={() => setIsTrainingResourcesOpen(true)}
      onOpenRules={() => setIsRulesDirectoryOpen(true)}
      onOpenGuide={() => setIsInstructionsModalOpen(true)}
      onOpenBackup={() => openSettingsToTab('data')}
      onOpenAccount={() => openSettingsToTab('account')}
      onOpenSettings={() => setIsSettingsModalOpen(true)}
      appLayout={layout ?? 'loading'}
      onSwitchToFullLayout={switchToFullLayout}
      onOpenAttendance={(gameId, mode) =>
        setAttendanceRequest({
          gameId,
          mode,
          // "Aloita": the game opens on the pitch once the sheet is saved.
          onStart: mode === 'start' ? () => props.onOpenGameById?.(gameId) : undefined,
        })
      }
      onShowPlan={(planId, gameId) => setPlanQuickViewTarget({ planId, gameId })}
      onOpenPlannerAt={(planId, planGameId) => {
        setPlannerTarget({ planId, planGameId });
        setIsPlaytimePlannerOpen(true);
      }}
      onCreatePlanMatches={(planId, planGameId) => {
        setPlannerTarget({ planId, planGameId, openCreate: true });
        setIsPlaytimePlannerOpen(true);
      }}
      // The one inline card at the bottom of Home (both layouts): the consent
      // question, under its own rules (utils/homePrompts.ts).
      homeInlineCard={
        <MarketingConsentPrompt
          finishedGames={layoutNoticeFacts?.finishedGames ?? null}
          hasPlan={consentHasPlan}
          matchDay={layoutNoticeFacts?.matchDay ?? false}
        />
      }
      onDeleteGame={basicActions.deleteGame}
      onPlanGame={(gameId) => void planGame(gameId)}
      onEndMatch={basicActions.endMatch}
      onShareReport={(gameId) => void shareReport(gameId)}
      onAddPlayers={async (names) => {
        const created = await basicActions.addPlayers(names);
        // All in: straight on to "Milloin seuraava peli?" (R12).
        if (created === names.length) setNextGameFlowOpen(true);
        return created;
      }}
    />
    {/* The basic-layout notice: Home only, never over another Home window.
        Home's "Näytä koko sovellus" line stays as it is either way. */}
    {isBasic && typeof document !== 'undefined' && (
      <LayoutNoticeHost
        facts={layoutNoticeFacts}
        blocked={anyHomeAffectingModalOpen || isTrainingResourcesOpen || isRulesDirectoryOpen || isInstructionsModalOpen}
        onSwitchToFull={switchToFullLayout}
      />
    )}
    {nextGameFlowOpen &&
      typeof document !== 'undefined' &&
      createPortal(
        <div className={`fixed inset-0 ${Z_LAYER.modal}`} data-testid="next-game-flow-layer">
          <NextGameFlow
            userId={accountId ?? undefined}
            // The plan view's "Valmis" already says "Suunnitelma tallennettu".
            onClose={() => setNextGameFlowOpen(false)}
            onMoreSettings={() => {
              setNextGameFlowOpen(false);
              openFullNewGame();
            }}
          />
        </div>,
        document.body,
      )}
    {report && (
      <GameRecapModal isOpen onClose={() => setReport(null)} recap={report.text} hero={<ScoreHero game={report.game} />} />
    )}
    </>
  );
}
