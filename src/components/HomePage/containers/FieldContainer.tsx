import React, { useRef, useCallback, useEffect, useState } from 'react';
import type { DictationControls } from '@/hooks/useDictationCapture';
import { useTranslation } from 'react-i18next';
import logger from '@/utils/logger';
import { HiOutlineCamera, HiOutlineBookOpen, HiOutlineXMark, HiArrowsRightLeft } from 'react-icons/hi2';
import SyncStatusIndicator from '@/components/SyncStatusIndicator';
import ErrorBoundary from '@/components/ErrorBoundary';
import { FailedCard } from '@/components/StateCards';
import OfflineGraceBanner from '@/components/OfflineGraceBanner';
import { useMatchOffline } from '@/components/noticeStore';
import TimerOverlay from '@/components/TimerOverlay';
import ShootoutModal from '@/components/ShootoutModal';
import SoccerField, { SoccerFieldHandle } from '@/components/SoccerField';
import { exportFieldAsImage, isExportSupported } from '@/utils/export';
import { useExportMetadata } from '@/hooks/useExportMetadata';
import { FIELD_UNDO_TOAST_MS } from '@/components/HomePage/hooks/useFieldUndoOffer';
import { useToast } from '@/contexts/ToastProvider';
import { useAssessmentsEnabled } from '@/hooks/useAssessmentsEnabled';
import { useModalContextOptional } from '@/contexts/ModalProvider';
import { isSubTimerShown, readSubTimerChoice, writeSubTimerChoice } from '@/utils/subTimerVisibility';
import { isSidelinePosition } from '@/utils/positionLabels';
import type { PlannedPair } from '@/utils/fieldSubstitution';
import type {
  Player,
  Team,
  Season,
  Tournament,
  TacticalDisc,
  Point,
  AppState,
  ShootoutKick
} from '@/types';
import type { SubSlot } from '@/utils/formations';
import type { GameSessionState } from '@/hooks/useGameSessionReducer';
import { DEFAULT_GAME_ID } from '@/config/constants';
import { useGamePlan } from '@/hooks/useGamePlan';
import { usePlanOnField } from '@/hooks/usePlanOnField';
import { isExtraTimePeriod } from '@/utils/matchStructure';
import {
  matchFieldToolStyle,
  matchFieldToolOnStyle,
  matchFieldToolIconStyle,
  primaryButtonStyle,
  dialogContainerStyle,
  dialogTitleStyle,
  dialogBodyStyle,
  iconButtonCancelStyle,
} from '@/styles/modalStyles';


const NO_POINTS: Point[] = [];
/** Presses closer together than this on the plan's buttons are one press. */
const PLAN_TAP_GUARD_MS = 700;
/** How long a change must have stood in the card before a press can mean it. */
const PLAN_READ_MS = 1200;

/**
 * The manual-sub hint (C9) is shown once per device: set after the first
 * bench <-> field swap or when the coach closes it.
 */
export const SUB_HINT_SEEN_KEY = 'matchops.field.subHintSeen';

const readSubHintSeen = (): boolean => {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(SUB_HINT_SEEN_KEY) === '1';
  } catch {
    return false;
  }
};

const writeSubHintSeen = (): void => {
  try {
    window.localStorage.setItem(SUB_HINT_SEEN_KEY, '1');
  } catch {
    // Storage unavailable: the hint simply shows again next time.
  }
};

/**
 * Player drag/drop handlers for moving roster members on the field.
 */
export interface PlayerInteractions {
  move: (playerId: string, relX: number, relY: number) => void;
  moveEnd: (movedPlayerIds?: string[]) => void;
  remove: (playerId: string) => void;
  drop: (playerId: string, relX: number, relY: number) => void;
  swap: (playerAId: string, playerBId: string, aOrigin?: Point) => void;
  /**
   * "Make the sub" (C5): carries out a planned group's pairs on the field and
   * offers the undo; `onUndone` runs if that undo is taken. False when every
   * pair was skipped (nothing moved).
   */
  applyPlannedSubs?: (pairs: readonly PlannedPair[], onUndone?: () => void) => boolean;
}

/**
 * Opponent drag/drop handlers used when editing opposition markers.
 */
export interface OpponentInteractions {
  move: (playerId: string, relX: number, relY: number) => void;
  moveEnd: () => void;
  remove: (playerId: string) => void;
}

/**
 * Freehand drawing handlers for tactical scribbles in classic field view.
 */
export interface DrawingInteractions {
  start: (point: Point) => void;
  addPoint: (point: Point) => void;
  end: () => void;
}

/**
 * Tactics board handlers for discs/ball drawing overlays.
 */
export interface TacticalInteractions {
  drawingStart: (point: Point) => void;
  drawingAddPoint: (point: Point) => void;
  drawingEnd: () => void;
  discMove: (discId: string, relX: number, relY: number) => void;
  discMoveEnd: () => void;
  discRemove: (discId: string) => void;
  discToggleType: (discId: string) => void;
  ballMove: (point: Point) => void;
  ballMoveEnd: () => void;
}

/**
 * Touch-specific fallbacks for drag/drop gestures (mobile long-press placement).
 */
export interface TouchInteractions {
  playerDrop: (relX: number, relY: number) => void;
  playerDragCancel: () => void;
}

/**
 * Grouped interaction handlers consumed by SoccerField and Timer overlay.
 * Each sub-object focuses on a distinct responsibility to simplify memoization.
 */
export interface FieldInteractions {
  players: PlayerInteractions;
  opponents: OpponentInteractions;
  drawing: DrawingInteractions;
  tactical: TacticalInteractions;
  touch: TouchInteractions;
}

export interface TimerInteractions {
  toggleLargeOverlay: () => void;
  /**
   * The timer's "Maali meille": logs our goal at once (the score moves) and
   * opens the quick "Kuka teki?" sheet (D16). Not the goal-log form.
   */
  quickGoal: () => void;
  /** The match's goals over the clock (a tap on the score): correct or delete one during play. */
  openGoals?: () => void;
  onOpenPlayerAssessmentModal: () => void;
  onFinishGame?: () => void;
  logOpponentGoal: (timeInSeconds: number) => void;
  /** A sub was made: the time since the last one starts again. Returns the undo of just that. */
  substitutionMade: () => () => void;
  setSubInterval: (minutes: number) => void;
  startPauseTimer: () => void;
  resetTimer: () => void;
  /** End the current period now (review 4.31); the timer view confirms first. */
  endPeriodNow?: () => void;
  /** Start extra time at full time (review 11.1). */
  startExtraTime?: (periods: number, minutes: number) => void;
}

export interface FieldContainerProps {
  // Optional grouped state to reduce prop count (2.4.4)
  fieldVM: {
    playersOnField: AppState['playersOnField'];
    opponents: AppState['opponents'];
    drawings: AppState['drawings'];
    isTacticsBoardView: boolean;
    tacticalDrawings: Point[][];
    tacticalDiscs: TacticalDisc[];
    tacticalBallPosition: Point | null;
    draggingPlayerFromBarInfo: Player | null;
    isDrawingEnabled: boolean;
    formationSnapPoints?: Point[];
    subSlots?: SubSlot[];
  };
  timerVM: {
    timeElapsedInSeconds: number;
    isTimerRunning: boolean;
    subAlertLevel: GameSessionState['subAlertLevel'];
    lastSubConfirmationTimeSeconds: number;
    showLargeTimerOverlay: boolean;
    initialLoadComplete: boolean;
  };
  gameSessionState: GameSessionState;
  currentGameId: string | null;
  /**
   * The discs and the clock below are this game's: while a match loads the id is
   * already the new one but the rest is not, and the plan must not be read
   * against another match.
   */
  isGameApplied?: boolean;
  /** Bumped after a plan is re-applied so the planned changes are read again. */
  plannedSubsRefreshKey?: number;
  availablePlayers: Player[];
  teams: Team[];
  seasons: Season[];
  tournaments: Tournament[];
  orphanedGameInfo: { teamId: string; teamName?: string } | null;
  onOpenNewGameSetup?: () => void;
  onOpenRosterModal?: () => void;
  onOpenSeasonTournamentModal?: () => void;
  onOpenTeamManagerModal: () => void;
  onOpenTeamReassignModal?: () => void;
  onOpenRulesModal?: () => void;
  onTeamNameChange: (name: string) => void;
  onOpponentNameChange: (name: string) => void;
  onWentToOvertimeChange: (value: boolean) => void;
  onShootoutKicksChange: (kicks: ShootoutKick[]) => void;
  onWentToPenaltiesChange: (value: boolean) => void;
  interactions: FieldInteractions;
  timerInteractions: TimerInteractions;
  /** Kirjuri voice notes (PR 2) - recorder controls for the timer overlay. */
  dictation?: DictationControls;
}

export function FieldContainer({
  fieldVM,
  timerVM,
  gameSessionState,
  currentGameId,
  isGameApplied = true,
  plannedSubsRefreshKey,
  availablePlayers,
  dictation,
  teams: _teams,
  seasons,
  tournaments,
  orphanedGameInfo: _orphanedGameInfo,
  onOpenNewGameSetup,
  onOpenRosterModal,
  onOpenSeasonTournamentModal: _onOpenSeasonTournamentModal,
  onOpenTeamManagerModal: _onOpenTeamManagerModal,
  onOpenTeamReassignModal: _onOpenTeamReassignModal,
  onOpenRulesModal,
  onTeamNameChange,
  onOpponentNameChange,
  onWentToOvertimeChange,
  onShootoutKicksChange,
  onWentToPenaltiesChange,
  interactions,
  timerInteractions,
}: FieldContainerProps) {
  const { t, i18n } = useTranslation();
  const { showToast, dismissToast } = useToast();
  const assessmentsEnabled = useAssessmentsEnabled();
  const isOffline = useMatchOffline();
  const [isShootoutModalOpen, setIsShootoutModalOpen] = useState(false);
  const fieldRef = useRef<SoccerFieldHandle>(null);

  // Track if user has dismissed the first-game setup overlay
  const [isSetupOverlayDismissed, setIsSetupOverlayDismissed] = useState(false);

  // Assemble export metadata using dedicated hook
  const exportMetadata = useExportMetadata({
    gameSessionState,
    seasons,
    tournaments,
    locale: i18n.language,
  });

  const handleExportField = useCallback(async () => {
    if (!isExportSupported()) {
      showToast(t('export.notSupported', 'Export not supported in this browser'), 'error');
      return;
    }

    // Use renderForExport for high-quality output (2x resolution)
    const canvas = fieldRef.current?.renderForExport(2);
    if (!canvas) {
      showToast(t('export.noCanvas', 'Could not capture field'), 'error');
      return;
    }

    try {
      await exportFieldAsImage(canvas, {
        ...exportMetadata,
        includeOverlay: true,
        scale: 1, // Already rendered at high res, no additional scaling needed
      });
      // Download triggered — no success toast needed
    } catch (error) {
      logger.error('[FieldContainer] Export failed:', error);
      showToast(t('export.failed', 'Failed to export field'), 'error');
    }
  }, [exportMetadata, showToast, t]);

  const { players, opponents, drawing, tactical, touch } = interactions;

  const {
    toggleLargeOverlay,
    quickGoal,
    openGoals,
    onOpenPlayerAssessmentModal,
    onFinishGame,
    logOpponentGoal,
    substitutionMade,
    setSubInterval,
    startPauseTimer,
    resetTimer,
    endPeriodNow,
    startExtraTime,
  } = timerInteractions;

  // Consolidated locals (prefer VMs when provided)
  const fcPlayersOnField = fieldVM.playersOnField;
  const fcOpponents = fieldVM.opponents;
  const fcDrawings = fieldVM.drawings;
  const fcIsTactics = fieldVM.isTacticsBoardView;
  const fcTacticalDrawings = fieldVM.tacticalDrawings;
  const fcTacticalDiscs = fieldVM.tacticalDiscs;
  const fcTacticalBall = fieldVM.tacticalBallPosition ?? { relX: 0.5, relY: 0.5 };
  const fcDraggingFromBar = fieldVM.draggingPlayerFromBarInfo;
  const fcIsDrawingEnabled = fieldVM.isDrawingEnabled;

  const tmTime = timerVM.timeElapsedInSeconds;
  const tmIsRunning = timerVM.isTimerRunning;
  const tmSubAlert = timerVM.subAlertLevel;
  const tmLastSub = timerVM.lastSubConfirmationTimeSeconds;
  const tmShowOverlay = timerVM.showLargeTimerOverlay;
  const tmInitialLoad = timerVM.initialLoadComplete;

  // The plan covers regulation time only (review 11.1): its reminders stop at full time.
  const inExtraTime = isExtraTimePeriod(gameSessionState, gameSessionState.currentPeriod);

  // ONE sub reminder by default: a game with planned subs is reminded by the
  // plan's block, a game without by the sub interval. The coach's per-game
  // "Muistuta vaihdoista" choice overrides that (device-local, see
  // utils/subTimerVisibility). Tagged with the game, read again on a switch.
  const liveGameId = currentGameId === DEFAULT_GAME_ID ? null : currentGameId;
  const [subTimerChoice, setSubTimerChoiceState] = useState(() => ({
    gameId: liveGameId,
    choice: readSubTimerChoice(liveGameId),
  }));
  let currentSubTimerChoice = subTimerChoice;
  if (subTimerChoice.gameId !== liveGameId) {
    currentSubTimerChoice = { gameId: liveGameId, choice: readSubTimerChoice(liveGameId) };
    setSubTimerChoiceState(currentSubTimerChoice);
  }
  /**
   * The plan on the field: every planned change listed under its player, on
   * the normal field, with one switch in the tool row. On by default while the
   * match has changes left to show; with none left (or on the tactics board, at
   * full time and in extra time) there is no switch and the field is as usual.
   * The timer's change card and the clock's colour (`prompt`) come from the same
   * reading of the plan, so they and the field never disagree (planLayer).
   */
  const gamePlan = useGamePlan(liveGameId, plannedSubsRefreshKey);
  const {
    available: hasPlanSwitch,
    on: isPlanOn,
    layer: planLayer,
    toggle: togglePlan,
    prompt: planPrompt,
    waitingPositions,
    benchTurns,
    skipTime,
    unskipTime,
    markMade,
    unmarkMade,
  } = usePlanOnField({
    gameId: liveGameId,
    subs: gamePlan.lookup?.subs,
    enabled: isGameApplied && gameSessionState.gameStatus !== 'gameEnd',
    onTacticsBoard: fcIsTactics,
    players: fcPlayersOnField,
    roster: availablePlayers,
    formationSnapPoints: fieldVM.formationSnapPoints ?? NO_POINTS,
    squadIds: gameSessionState.selectedPlayerIds,
    elapsedSeconds: tmTime,
    // Kicked off: the clock has run.
    started: gameSessionState.gameStatus !== 'notStarted' || tmTime > 0,
    inExtraTime,
  });

  // Null until it is known for this game: still loading, or the changes could not be read yet.
  const planLookup = gamePlan.lookup;
  const hasPlan = !liveGameId
    ? false
    : planLookup && (planLookup.subs.length > 0 || !planLookup.incomplete)
      ? planLookup.subs.length > 0
      : null;
  // While the schedule loads (hasPlan null) neither the plan nor the timer is
  // known to be the one; the coach's own choice still applies at once.
  const showSubTimer = hasPlan === null
    ? currentSubTimerChoice.choice === true
    : isSubTimerShown(currentSubTimerChoice.choice, hasPlan);
  const setShowSubTimer = useCallback((show: boolean) => {
    if (liveGameId) writeSubTimerChoice(liveGameId, show);
    setSubTimerChoiceState({ gameId: liveGameId, choice: show });
  }, [liveGameId]);
  // "Ohita" and "Nollaa vaihtoaika": each notice carries the undo of its own press
  // only, so a goal or a move in between leaves it be. Gone with the match.
  const undoToastsRef = useRef(new Set<string>());
  const offerUndo = useCallback((message: string, undo: () => void) => {
    const id = showToast(message, 'info', {
      action: { label: t('controlBar.undo', 'Undo'), onClick: undo },
      durationMs: FIELD_UNDO_TOAST_MS,
    });
    if (id) undoToastsRef.current.add(id);
  }, [showToast, t]);
  useEffect(() => {
    const ids = undoToastsRef.current;
    return () => {
      ids.forEach((id) => dismissToast?.(id));
      ids.clear();
    };
  }, [liveGameId, dismissToast]);
  // The row under the clock: a sub was made, whatever it was. Only the time starts again.
  const lastSubTapRef = useRef(0);
  const markSubMade = useCallback(() => {
    const now = Date.now();
    const sinceTap = now - lastSubTapRef.current;
    lastSubTapRef.current = now;
    if (sinceTap < PLAN_TAP_GUARD_MS) return;
    offerUndo(t('timerOverlay.subMarkedToast', 'Sub timer restarted'), substitutionMade());
  }, [offerUndo, substitutionMade, t]);
  // "Ohita": this moment's changes are not made. "Make the sub" (C5): the app
  // carries them out on the field, with the toast's Kumoa.
  // Both only tell the plan's own state (usePlanOnField), which the card, the
  // clock and the field all read: the card moves on by itself. The timer stays
  // open - it is where the coach runs the match from (owner, r4).
  const { applyPlannedSubs } = players;
  const { current: plannedSubGroup } = planPrompt;
  // The card moves on under the finger, so a press counts only for a change the
  // coach has had time to read. Every press restarts the first of the two waits:
  // tapping on and on makes one change, however long it lasts.
  const lastPlanTapRef = useRef(0);
  const shownPlanGroupRef = useRef<{ seconds: number | null; since: number }>({ seconds: null, since: 0 });
  const shownPlanSeconds = plannedSubGroup?.timeSeconds ?? null;
  useEffect(() => {
    const { seconds } = shownPlanGroupRef.current;
    if (seconds === shownPlanSeconds) return;
    // The first change shown did not replace another one: it can be pressed at once.
    shownPlanGroupRef.current = { seconds: shownPlanSeconds, since: seconds === null ? 0 : Date.now() };
  }, [shownPlanSeconds]);
  const isStrayTap = useCallback(() => {
    const now = Date.now();
    const sinceTap = now - lastPlanTapRef.current;
    lastPlanTapRef.current = now;
    return sinceTap < PLAN_TAP_GUARD_MS || now - shownPlanGroupRef.current.since < PLAN_READ_MS;
  }, []);
  const skipMoment = useCallback((timeSeconds: number) => {
    skipTime(timeSeconds);
    offerUndo(t('timerOverlay.subSkippedToast', 'Sub skipped'), () => unskipTime(timeSeconds));
  }, [skipTime, unskipTime, offerUndo, t]);
  const skipPlannedSub = useCallback(() => {
    if (!plannedSubGroup || isStrayTap()) return;
    skipMoment(plannedSubGroup.timeSeconds);
  }, [plannedSubGroup, isStrayTap, skipMoment]);
  const makePlannedSub = useCallback(() => {
    if (!plannedSubGroup || isStrayTap()) return;
    const { pairs, subIds } = planPrompt;
    // Nobody to move (after a formation change, say): it cannot be made, so it is openly skipped.
    if (applyPlannedSubs?.(pairs, () => unmarkMade(subIds))) markMade(subIds);
    else skipMoment(plannedSubGroup.timeSeconds);
  }, [plannedSubGroup, planPrompt, isStrayTap, applyPlannedSubs, markMade, unmarkMade, skipMoment]);

  // The manual-sub hint (C9): the first time ever a bench player is tapped.
  const [subHintVisible, setSubHintVisible] = useState(false);
  const showSubHint = useCallback(() => {
    if (!readSubHintSeen()) setSubHintVisible(true);
  }, []);
  const closeSubHint = useCallback(() => {
    writeSubHintSeen();
    setSubHintVisible(false);
  }, []);
  const { swap: swapPlayers } = players;
  const handlePlayersSwap = useCallback((aId: string, bId: string, aOrigin?: Point) => {
    const benchCount = [aId, bId].filter((id) => {
      const relX = id === aId && aOrigin ? aOrigin.relX : fcPlayersOnField.find((p) => p.id === id)?.relX;
      return typeof relX === 'number' && isSidelinePosition(relX);
    }).length;
    swapPlayers(aId, bId, aOrigin);
    // The first completed bench <-> field swap: the hint has done its job.
    if (benchCount === 1) closeSubHint();
  }, [fcPlayersOnField, swapPlayers, closeSubHint]);
  const modalContext = useModalContextOptional();
  const setIsPlaytimePlannerOpen = modalContext?.setIsPlaytimePlannerOpen;
  const openPlanner = useCallback(() => setIsPlaytimePlannerOpen?.(true), [setIsPlaytimePlannerOpen]);

  return (
    // The pitch's own box: the whole area between the match view's top panel
    // and its control strip (see GameContainer), nothing overlapping it. The
    // canvas fills it, so relative player coordinates map to this box exactly.
    <div className="absolute inset-0 overflow-hidden">
      {/* DELIBERATE: the planned-sub nudge (inside TimerOverlay) is only
          visible while the large timer overlay is open - the same surface the
          existing interval sub-alerts use. On game day the overlay IS the
          match screen; a coach who keeps it closed has opted out of clock-side
          coaching aids. Revisit only if planner users report missed nudges. */}
      {tmShowOverlay && (
        <TimerOverlay
          timeElapsedInSeconds={tmTime}
          subAlertLevel={showSubTimer ? tmSubAlert : 'none'}
          onSubstitutionMade={markSubMade}
          completedIntervalDurations={gameSessionState.completedIntervalDurations || []}
          subIntervalMinutes={gameSessionState.subIntervalMinutes}
          onSetSubInterval={setSubInterval}
          isTimerRunning={tmIsRunning}
          onStartPauseTimer={startPauseTimer}
          onResetTimer={resetTimer}
          onEndPeriod={endPeriodNow}
          onStartExtraTime={startExtraTime}
          extraTimePeriods={gameSessionState.extraTimePeriods}
          extraTimeMinutes={gameSessionState.extraTimeMinutes}
          gameType={gameSessionState.gameType}
          plannedSubGroup={plannedSubGroup}
          plannedSubsEarlier={planPrompt.earlier}
          plannedAlertLevel={planPrompt.alertLevel}
          onPlannedSubSkip={plannedSubGroup ? skipPlannedSub : undefined}
          onPlannedSubMake={plannedSubGroup && applyPlannedSubs ? makePlannedSub : undefined}
          onQuickGoal={quickGoal}
          onOpenGoals={openGoals}
          showSubTimer={showSubTimer}
          hasPlan={hasPlan === true}
          onShowSubTimerChange={liveGameId ? setShowSubTimer : undefined}
          onOpenPlanner={setIsPlaytimePlannerOpen ? openPlanner : undefined}
          onOpenPlayerAssessmentModal={assessmentsEnabled ? onOpenPlayerAssessmentModal : undefined}
          onFinishGame={onFinishGame}
          onRecordOpponentGoal={() => logOpponentGoal(tmTime)}
          teamName={gameSessionState.teamName}
          opponentName={gameSessionState.opponentName}
          homeScore={gameSessionState.homeScore}
          awayScore={gameSessionState.awayScore}
          homeOrAway={gameSessionState.homeOrAway}
          lastSubTime={tmLastSub}
          numberOfPeriods={gameSessionState.numberOfPeriods}
          periodDurationMinutes={gameSessionState.periodDurationMinutes}
          currentPeriod={gameSessionState.currentPeriod}
          gameStatus={gameSessionState.gameStatus}
          onOpponentNameChange={onOpponentNameChange}
          onTeamNameChange={onTeamNameChange}
          wentToOvertime={gameSessionState.wentToOvertime}
          onWentToOvertimeChange={onWentToOvertimeChange}
          onRecordShootout={() => setIsShootoutModalOpen(true)}
          onClose={toggleLargeOverlay}
          isLoaded={tmInitialLoad}
          dictation={dictation}
          offlineLine={isOffline}
        />
      )}

      {tmShowOverlay && isOffline && <OfflineGraceBanner place="clock" />}

      <ShootoutModal
        isOpen={isShootoutModalOpen}
        onClose={() => setIsShootoutModalOpen(false)}
        availablePlayers={availablePlayers}
        squadIds={gameSessionState.selectedPlayerIds}
        initialKicks={gameSessionState.shootoutKicks ?? []}
        homeOrAway={gameSessionState.homeOrAway}
        teamName={gameSessionState.teamName}
        opponentName={gameSessionState.opponentName}
        onSave={(kicks) => {
          onShootoutKicksChange(kicks);
          // Recording a shootout marks the game decided by penalties (auto-check only).
          if (kicks.length > 0) onWentToPenaltiesChange(true);
        }}
      />

      <div className="absolute inset-0">
        <ErrorBoundary
          fallback={
            <div className="flex items-center justify-center h-full s1-canvas px-4">
              <FailedCard
                title={t('errors.soccerFieldCrashed', 'Soccer Field Crashed')}
                body={t('errors.pleaseRefreshPage', 'Please refresh the page to continue.')}
              />
            </div>
          }
        >
          <SoccerField
            ref={fieldRef}
            players={fcPlayersOnField}
            opponents={fcOpponents}
            drawings={fcIsTactics ? fcTacticalDrawings : fcDrawings}
            gameType={gameSessionState.gameType}
            onPlayerMove={players.move}
            onPlayerMoveEnd={players.moveEnd}
            onPlayerRemove={players.remove}
            onPlayersSwap={handlePlayersSwap}
            onBenchPlayerSelect={showSubHint}
            onOpponentMove={opponents.move}
            onOpponentMoveEnd={opponents.moveEnd}
            onOpponentRemove={opponents.remove}
            onPlayerDrop={players.drop}
            showPlayerNames={gameSessionState.showPlayerNames}
            onDrawingStart={fcIsTactics ? tactical.drawingStart : drawing.start}
            onDrawingAddPoint={fcIsTactics ? tactical.drawingAddPoint : drawing.addPoint}
            onDrawingEnd={fcIsTactics ? tactical.drawingEnd : drawing.end}
            draggingPlayerFromBarInfo={fcDraggingFromBar}
            onPlayerDropViaTouch={touch.playerDrop}
            onPlayerDragCancelViaTouch={touch.playerDragCancel}
            timeElapsedInSeconds={tmTime}
            isTacticsBoardView={fcIsTactics}
            tacticalDiscs={fcTacticalDiscs || []}
            onTacticalDiscMove={tactical.discMove}
            onTacticalDiscMoveEnd={tactical.discMoveEnd}
            onTacticalDiscRemove={tactical.discRemove}
            onToggleTacticalDiscType={tactical.discToggleType}
            tacticalBallPosition={fcTacticalBall || { relX: 0.5, relY: 0.5 }}
            onTacticalBallMove={tactical.ballMove}
            onTacticalBallMoveEnd={tactical.ballMoveEnd}
            isDrawingEnabled={fcIsDrawingEnabled}
            formationSnapPoints={fieldVM.formationSnapPoints}
            subSlots={fieldVM.subSlots}
            planLayer={planLayer}
            waitingPositions={waitingPositions}
            benchTurns={benchTurns}
          />
        </ErrorBoundary>

        {/* While a player picked from the bar waits for a spot, the touchline
            lights amber: the whole pitch is the target. Paint only - the amber
            ring on the picked disc names who is placed; there is no notice. */}
        {fcDraggingFromBar && (
          <div
            className="absolute inset-[3px] rounded-[5px] ring-2 ring-action pointer-events-none z-[15]"
            data-testid="placement-outline"
            aria-hidden="true"
          />
        )}

        {/* The manual-sub hint (C9): one line over the top of the pitch, the
            first time ever a bench player is tapped; gone for good after the
            first swap or its close button. Kept left of the subs (their
            column reaches this high with many of them), so none is covered. */}
        {subHintVisible && !fcIsTactics && (
          <div
            className="absolute top-[12px] left-[12px] right-[58px] z-30 flex items-start gap-2 pl-4 pr-1 py-1 rounded-[18px] bg-[rgb(15_23_42/0.92)] shadow-[inset_0_0_0_1px_rgb(255_178_36/0.35),0_10px_24px_-10px_rgb(2_6_23/0.9)] font-ui"
            role="status"
            data-testid="sub-hint"
          >
            <p className="flex-1 min-w-0 py-2 text-[15px] leading-snug text-ink">
              {t('fieldTools.subHint', 'Sub: press the bench player first, then the player on the field.')}
            </p>
            <button
              type="button"
              onClick={closeSubHint}
              className="shrink-0 inline-flex h-11 w-11 items-center justify-center rounded-full text-ink-3 hover:text-ink hover:bg-white/[0.06] focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
              aria-label={t('common.dismiss', 'Dismiss')}
              data-testid="sub-hint-close"
            >
              <HiOutlineXMark className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Offline: a slim line on the empty grass under the tools. It takes no
            space and no taps, so nothing moves as the connection comes and goes. */}
        {isOffline && !tmShowOverlay && <OfflineGraceBanner place="field" />}

        {/* The tool row on the grass: sync status (left) and the field tools
            (right). The tools sit above the penalty area, clear of the subs
            rail (which starts below them, see SUB_RAIL_TOP in matchFieldLayout).
            Sized in px like the control capsule: the icons carry no text, and
            in rem four tools ran into the status at 360 px / 150 % text. */}
        <div className="absolute top-[12px] left-[14px] right-[14px] z-20 pointer-events-none">
          <div className="flex items-start gap-[8px]">
            <div className="shrink-0 pointer-events-auto">
              <SyncStatusIndicator variant="field" />
            </div>

            {/* Field action buttons - always visible */}
            <div className="ml-auto flex shrink-0 gap-[8px] pointer-events-auto">
              {/* The planned changes on the field, on or off */}
              {hasPlanSwitch && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={isPlanOn}
                  onClick={togglePlan}
                  className={isPlanOn ? matchFieldToolOnStyle : matchFieldToolStyle}
                  title={t('fieldTools.planViewChains', 'Substitutions')}
                  aria-label={t('fieldTools.planViewChains', 'Substitutions')}
                  data-testid="plan-switch"
                >
                  <HiArrowsRightLeft className={matchFieldToolIconStyle} aria-hidden="true" />
                </button>
              )}
              {/* Rules button */}
              {onOpenRulesModal && (
                <button
                  onClick={onOpenRulesModal}
                  className={matchFieldToolStyle}
                  title={t('rulesDirectory.buttonTitle', 'View rules')}
                  aria-label={t('rulesDirectory.buttonTitle', 'View rules')}
                >
                  <HiOutlineBookOpen className={matchFieldToolIconStyle} />
                </button>
              )}
              {/* Export button */}
              {isExportSupported() && (
                <button
                  onClick={handleExportField}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleExportField();
                    }
                  }}
                  className={matchFieldToolStyle}
                  title={t('export.buttonTitle', 'Export field as image')}
                  aria-label={t('export.buttonTitle', 'Export field as image')}
                >
                  <HiOutlineCamera className={matchFieldToolIconStyle} />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* First game setup guidance - dismissible overlay */}
        {tmInitialLoad &&
          currentGameId === DEFAULT_GAME_ID &&
          !isSetupOverlayDismissed &&
          fcPlayersOnField.length === 0 &&
          fcDrawings.length === 0 && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-30">
              <div className={`relative ${dialogContainerStyle} pt-10 pointer-events-auto font-ui`}>
                {/* Dismiss button */}
                <button
                  onClick={() => setIsSetupOverlayDismissed(true)}
                  className={`absolute top-2 right-2 ${iconButtonCancelStyle}`}
                  aria-label={t('common.dismiss', 'Dismiss')}
                >
                  <HiOutlineXMark className="w-5 h-5" />
                </button>

                <div className="text-center">
                  <div className="mb-4">
                    <div className="w-16 h-16 mx-auto s1-raised rounded-full flex items-center justify-center mb-3">
                      <div className="text-3xl">⚽</div>
                    </div>
                    <h3 className={`${dialogTitleStyle} mb-2`}>
                      {availablePlayers.length === 0
                        ? t('firstGame.titleNoPlayers', 'Ready to get started?')
                        : t('firstGame.title', 'Ready to create your first match!')}
                    </h3>
                    <p className={`${dialogBodyStyle} mb-6`}>
                      {availablePlayers.length === 0
                        ? t(
                            'firstGame.descNoPlayersSimple',
                            'Set up your team roster to start tracking games.'
                          )
                        : t(
                            'firstGame.desc',
                            "Create a game to start tracking player positions, recording goals, and analyzing your team's performance."
                          )}
                    </p>
                  </div>

                  {/* Single primary CTA */}
                  {availablePlayers.length === 0 ? (
                    <button
                      onClick={() => onOpenRosterModal?.()}
                      className={`${primaryButtonStyle} w-full min-h-[52px]`}
                    >
                      {t('firstGame.setupRoster', 'Add players')}
                    </button>
                  ) : (
                    <button
                      onClick={() => onOpenNewGameSetup?.()}
                      className={`${primaryButtonStyle} w-full min-h-[52px]`}
                    >
                      {t('firstGame.createGame', 'Create Match')}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

        {/* Demo watermark — diagonal text across the field when on default game */}
        {tmInitialLoad && currentGameId === DEFAULT_GAME_ID && (isSetupOverlayDismissed || fcPlayersOnField.length > 0 || fcDrawings.length > 0) && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10 overflow-hidden select-none" aria-hidden="true">
            <span className="text-white/[0.07] text-[min(25vw,10rem)] font-black tracking-[0.3em] -rotate-[30deg] uppercase">
              DEMO
            </span>
          </div>
        )}

        {/* Orphaned game banner removed - warning in TeamManagerModal is sufficient.
            Functionality (orphanedGameInfo, TeamReassignModal) kept for potential future use. */}
      </div>
    </div>
  );
}
