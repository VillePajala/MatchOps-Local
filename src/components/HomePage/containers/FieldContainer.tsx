import React, { useRef, useCallback, useState } from 'react';
import type { DictationControls } from '@/hooks/useDictationCapture';
import { useTranslation } from 'react-i18next';
import logger from '@/utils/logger';
import { HiOutlineCamera, HiOutlineBookOpen, HiOutlineXMark, HiOutlineMapPin, HiArrowsRightLeft } from 'react-icons/hi2';
import SyncStatusIndicator from '@/components/SyncStatusIndicator';
import ErrorBoundary from '@/components/ErrorBoundary';
import TimerOverlay from '@/components/TimerOverlay';
import ShootoutModal from '@/components/ShootoutModal';
import SoccerField, { SoccerFieldHandle } from '@/components/SoccerField';
import { exportFieldAsImage, isExportSupported } from '@/utils/export';
import { useExportMetadata } from '@/hooks/useExportMetadata';
import { usePlannedSubPrompts, plannedClockAlertLevel } from '@/hooks/usePlannedSubPrompts';
import { useToast } from '@/contexts/ToastProvider';
import { useAssessmentsEnabled } from '@/hooks/useAssessmentsEnabled';
import { useAppLayout } from '@/hooks/useAppLayout';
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
  swap: (playerAId: string, playerBId: string) => void;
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
  onOpenPlayerAssessmentModal: () => void;
  onFinishGame?: () => void;
  logOpponentGoal: (timeInSeconds: number) => void;
  substitutionMade: () => void;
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
  /** Bumped after a plan is re-applied so the planned-sub prompts re-read the store. */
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
  onTogglePositionLabels: (value: boolean) => void;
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
  onTogglePositionLabels,
  onWentToOvertimeChange,
  onShootoutKicksChange,
  onWentToPenaltiesChange,
  interactions,
  timerInteractions,
}: FieldContainerProps) {
  const { t, i18n } = useTranslation();
  const { showToast } = useToast();
  const assessmentsEnabled = useAssessmentsEnabled();
  const appLayout = useAppLayout();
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

  // Playing-Time Planner: the due group of planned subs for the timer overlay. A
  // pure function of the clock and the schedule - deliberately NOT of the discs on
  // the field, which coaches don't move during play (see usePlannedSubPrompts).
  const plannedPrompts = usePlannedSubPrompts(
    currentGameId === DEFAULT_GAME_ID ? null : currentGameId,
    tmTime,
    availablePlayers,
    plannedSubsRefreshKey,
  );
  // The plan covers regulation time only (review 11.1): in extra time its last group
  // would stay "due" for the rest of the match, so the reminders stop at full time.
  const inExtraTime = isExtraTimePeriod(gameSessionState, gameSessionState.currentPeriod);
  const plannedSubGroup = inExtraTime ? null : plannedPrompts.current;
  const plannedSubsEarlier = inExtraTime ? 0 : plannedPrompts.overdueEarlier;


  // ONE sub mechanism by default: a game with planned subs shows the plan's
  // block, a game without shows the interval sub timer. The coach's per-game
  // "Show sub timer" choice overrides that (device-local, see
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
   */
  const gamePlan = useGamePlan(liveGameId, plannedSubsRefreshKey);
  const {
    available: hasPlanSwitch,
    on: isPlanOn,
    layer: planLayer,
    toggle: togglePlan,
    confirmTime: confirmPlanTime,
  } = usePlanOnField({
    gameId: liveGameId,
    subs: gamePlan.lookup?.subs,
    enabled: !fcIsTactics && gameSessionState.gameStatus !== 'gameEnd',
    players: fcPlayersOnField,
    roster: availablePlayers,
    formationSnapPoints: fieldVM.formationSnapPoints ?? NO_POINTS,
    squadIds: gameSessionState.selectedPlayerIds,
    elapsedSeconds: tmTime,
    // Kicked off: the clock has run.
    started: gameSessionState.gameStatus !== 'notStarted' || tmTime > 0,
    inExtraTime,
  });

  const hasPlan = plannedPrompts.hasPlan;
  // While the schedule loads (hasPlan null) neither the plan nor the timer is
  // known to be the one; the coach's own choice still applies at once.
  const showSubTimer = hasPlan === null
    ? currentSubTimerChoice.choice === true
    : isSubTimerShown(currentSubTimerChoice.choice, hasPlan);
  const setShowSubTimer = useCallback((show: boolean) => {
    if (liveGameId) writeSubTimerChoice(liveGameId, show);
    setSubTimerChoiceState({ gameId: liveGameId, choice: show });
  }, [liveGameId]);
  // "Done ✓" on the plan's block: the planned groups (by time) the coach has
  // marked done in THIS game. In memory only, tagged with the game and reset
  // on a switch - it quiets the clock colour and nothing else, so it is never
  // stored (a stored dismissal resurfaced or vanished wrongly after a resume,
  // see usePlannedSubPrompts). After a reload a still-due group simply shows
  // red again until its window ends.
  const [doneSubGroups, setDoneSubGroups] = useState<{ gameId: string | null; times: number[] }>({
    gameId: liveGameId,
    times: [],
  });
  const isPlannedGroupDone = useCallback(
    (time: number) => doneSubGroups.gameId === liveGameId && doneSubGroups.times.includes(time),
    [doneSubGroups, liveGameId],
  );
  const markPlannedSubDone = useCallback(() => {
    const time = plannedSubGroup?.timeSeconds;
    if (time === undefined) return;
    setDoneSubGroups((prev) => {
      const times = prev.gameId === liveGameId ? prev.times : [];
      return times.includes(time) ? prev : { gameId: liveGameId, times: [...times, time] };
    });
    // The field lets go of the same changes, for the rest of the match.
    confirmPlanTime(time);
  }, [plannedSubGroup?.timeSeconds, liveGameId, confirmPlanTime]);
  // "Make the sub" (C5): the change carried out on the field, the group done,
  // and the timer sheet closed so the coach sees the result (and the toast's
  // Kumoa, which also puts the group back to not done). The done mark stays in
  // memory like "Done ✓": pressing it again after a reload is harmless, the
  // pairs already made are skipped (applyPlannedSubs).
  const { applyPlannedSubs } = players;
  const makePlannedSub = useCallback(() => {
    const group = plannedSubGroup;
    if (!group) return;
    const time = group.timeSeconds;
    const gameId = liveGameId;
    applyPlannedSubs?.(group.pairs, () => {
      setDoneSubGroups((prev) =>
        prev.gameId === gameId ? { gameId, times: prev.times.filter((x) => x !== time) } : prev,
      );
      confirmPlanTime(time, false);
    });
    markPlannedSubDone();
    if (tmShowOverlay) toggleLargeOverlay();
  }, [plannedSubGroup, liveGameId, applyPlannedSubs, markPlannedSubDone, confirmPlanTime, tmShowOverlay, toggleLargeOverlay]);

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
  const handlePlayersSwap = useCallback((aId: string, bId: string) => {
    const benchCount = [aId, bId].filter((id) => {
      const relX = fcPlayersOnField.find((p) => p.id === id)?.relX;
      return typeof relX === 'number' && isSidelinePosition(relX);
    }).length;
    swapPlayers(aId, bId);
    // The first completed bench <-> field swap: the hint has done its job.
    if (benchCount === 1) closeSubHint();
  }, [fcPlayersOnField, swapPlayers, closeSubHint]);
  // Option B: the plan colours the big clock like the interval timer does. Off
  // in extra time, like the block itself.
  const plannedAlertLevel = inExtraTime
    ? 'none'
    : plannedClockAlertLevel(plannedPrompts, tmTime, isPlannedGroupDone);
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
          onSubstitutionMade={substitutionMade}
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
          plannedSubsEarlier={plannedSubsEarlier}
          plannedAlertLevel={plannedAlertLevel}
          plannedSubDone={plannedSubGroup ? isPlannedGroupDone(plannedSubGroup.timeSeconds) : false}
          onPlannedSubDone={plannedSubGroup ? markPlannedSubDone : undefined}
          onPlannedSubMake={plannedSubGroup && applyPlannedSubs ? makePlannedSub : undefined}
          onToggleGoalLogModal={quickGoal}
          // Basic layout: no "Nollaa vaihtoajastin" (D13) - the plan's
          // reminders are the basic coach's sub timing.
          showSubTimerReset={appLayout !== 'basic'}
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
        />
      )}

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
            <div className="flex items-center justify-center h-full s1-canvas font-ui text-ink-2">
              <div className="text-center">
                <h3 className="text-lg font-semibold mb-2">{t('errors.soccerFieldCrashed', 'Soccer Field Crashed')}</h3>
                <p className="text-sm">{t('errors.pleaseRefreshPage', 'Please refresh the page to continue.')}</p>
              </div>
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
            showPositionLabels={gameSessionState.showPositionLabels ?? true}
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
            waitingPositions={plannedPrompts.waitingPositions}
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
            first swap or its close button. */}
        {subHintVisible && !fcIsTactics && (
          <div
            className="absolute top-[12px] left-[12px] right-[12px] z-30 flex items-start gap-2 pl-4 pr-1 py-1 rounded-[18px] bg-[rgb(15_23_42/0.92)] shadow-[inset_0_0_0_1px_rgb(255_178_36/0.35),0_10px_24px_-10px_rgb(2_6_23/0.9)] font-ui"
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

        {/* The tool row on the grass: sync status (left) and the field tools
            (right). The tools sit above the penalty area, clear of the subs
            rail (which starts below them, see SUB_RAIL_TOP in SoccerField).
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
              {/* Position labels toggle. The changes stand in the tags' place,
                  so there is nothing to toggle while they are on. */}
              <button
                onClick={() => onTogglePositionLabels(!(gameSessionState.showPositionLabels ?? true))}
                className={matchFieldToolStyle}
                title={t('field.togglePositionLabels', 'Toggle position labels')}
                aria-label={t('field.togglePositionLabels', 'Toggle position labels')}
                aria-pressed={gameSessionState.showPositionLabels ?? true}
                disabled={isPlanOn}
              >
                <HiOutlineMapPin className={`${matchFieldToolIconStyle} ${(gameSessionState.showPositionLabels ?? true) ? 'text-white' : 'text-ink-3'}`} />
              </button>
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
