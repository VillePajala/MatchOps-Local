import React from 'react';
import { knownOpponentPool } from '@/utils/opponentNames';
import { useKnownVenues } from '@/hooks/useKnownVenues';
import type { AiMeta, GameNoteInput } from '@/types/game';
import type { DictationControls } from '@/hooks/useDictationCapture';
import { lazyModal } from '@/components/lazyModal';
import { useTranslation } from 'react-i18next';
import ModalPortal from '@/components/ModalPortal';
import { useHardwareBackSubLevel } from '@/hooks/useModalHardwareBack';
import GoalLogModal from '@/components/GoalLogModal';
import QuickGoalSheet from '@/components/QuickGoalSheet';
const GameSettingsModal = lazyModal(() => import('@/components/GameSettingsModal'));
import PlayerAssessmentModal from '@/components/PlayerAssessmentModal';
import { useAssessmentsEnabled } from '@/hooks/useAssessmentsEnabled';
import ConfirmationModal from '@/components/ConfirmationModal';

// Lazy-loaded modals: these pull in heavy dependencies (recharts, xlsx, etc.)
// and are not visible on initial render
const GameStatsModal = lazyModal(() => import('@/components/GameStatsModal'));
import type {
  Player,
  GameEvent,
  SavedGamesCollection,
  Season,
  Tournament,
  Team,
  Personnel,
  PlayerAssessment,
  AppState,
  ShootoutKick,
  UpdateGameDetailsMutationVariables,
} from '@/types';
import type { GameSessionState } from '@/hooks/useGameSessionReducer';
import type { AssessmentRatingStyle, AssessmentTemplate } from '@/types/settings';
import type { UseMutationResult } from '@tanstack/react-query';
import { MODAL_BACKDROP, Z_LAYER } from '@/styles/modalStyles';



interface ModalManagerState {
  isGoalLogModalOpen: boolean;
  /** The goal the quick "Who scored?" sheet is naming (D16), or null/absent when closed. */
  quickGoalEventId?: string | null;
  isGameStatsModalOpen: boolean;
  isGameSettingsModalOpen: boolean;
  /** R3: wrap-up rows land scrolled to their section. */
  gameSettingsInitialSection?: 'roster' | 'competition';
  isPlayerAssessmentModalOpen: boolean;
  isTeamReassignModalOpen: boolean;
  showNoPlayersConfirm: boolean;
  showResetFieldConfirm: boolean;
}

interface ModalManagerData {
  gameSessionState: GameSessionState;
  availablePlayers: Player[];
  playersForCurrentGame: Player[];
  savedGames: SavedGamesCollection;
  currentGameId: string | null;
  canReapplyPlan: boolean;
  /** Shared mic controls, so the spoken report uses the same recorder as the overlay. */
  dictation?: DictationControls;
  teams: Team[];
  seasons: Season[];
  tournaments: Tournament[];
  masterRoster: Player[];
  personnel: Personnel[];
  playerAssessments: Record<string, PlayerAssessment>;
  availableTeams: Team[];
  orphanedGameInfo: { teamId: string; teamName?: string } | null;
  isPlayed: boolean;
  updateGameDetailsMutation?: UseMutationResult<AppState | null, Error, UpdateGameDetailsMutationVariables, unknown>;
}

interface ModalManagerHandlers {
  toggleGoalLogModal: () => void;
  /** Closes the quick "Who scored?" sheet; the goal stays as logged. */
  closeQuickGoal?: () => void;
  /** Names the quick goal's scorer/assister as part of the goal's own undo step. */
  nameQuickGoal?: (event: GameEvent) => void;
  addGoalEvent: (playerId: string | undefined, assistId?: string) => void;
  logOpponentGoal: (timeSeconds: number) => void;
  recalculateScore: () => void;
  updateGameEvent: (event: GameEvent) => void;
  /** Returns true when the note was dispatched; the inbox deletes the audio only then. */
  addGameNote?: (note: GameNoteInput) => boolean;
  /** Stores an approved AI report draft; false = nothing was stored. */
  applyReportDraft?: (payload: { gameNotes: string; aiMeta?: AiMeta; noteEvents: GameEvent[] }) => boolean;
  deleteGameEvent: (eventId: string) => Promise<boolean>;
  toggleGameStatsModal: () => void;
  exportOneExcel: (gameId: string) => void;
  exportOneJson: (gameId: string) => void;
  /** C7: the finish screen's "Valmis". */
  finishDone?: () => void;
  closeGameSettingsModal: () => void;
  teamNameChange: (name: string) => void;
  opponentNameChange: (name: string) => void;
  gameDateChange: (date: string) => void;
  gameLocationChange: (location: string) => void;
  fieldNumberChange: (value: string) => void;
  locationCoordsChange: (coords: { lat?: number; lng?: number; address?: string }) => void;
  gameTimeChange: (time: string) => void;
  gameNotesChange: (notes: string) => void;
  playerPositionsChange: (positions: Record<string, string[]>) => void;
  ageGroupChange: (ageGroup: string) => void;
  tournamentLevelChange: (level: string) => void;
  tournamentSeriesIdChange: (seriesId: string | undefined) => void;
  teamIdChange: (teamId: string | undefined) => void;
  awardFairPlayCard: (playerId: string | null) => void;
  setNumberOfPeriods: (periods: number) => void;
  setPeriodDuration: (minutes: number) => void;
  setDemandFactor: (factor: number) => void;
  setSeasonId: (id: string | undefined) => void;
  setTournamentId: (id: string | undefined) => void;
  setLeagueId: (id: string | undefined) => void;
  setCustomLeagueName: (name: string | undefined) => void;
  setGameType: (gameType: import('@/types').GameType) => void;
  setGender: (gender: import('@/types').Gender | undefined) => void;
  setWentToOvertime: (value: boolean) => void;
  setWentToPenalties: (value: boolean) => void;
  setShootoutKicks: (kicks: ShootoutKick[]) => void;
  setHomeOrAway: (value: 'home' | 'away') => void;
  setIsPlayed: (played: boolean) => void;
  updateSelectedPlayers: (playerIds: string[]) => void;
  /** 3.2 roster bridge: club write from the game picker. */
  addPlayerToClubRoster: (name: string, nickname?: string) => Promise<Player | null>;
  reapplyPlan: () => void | Promise<void>;
  setGamePersonnel?: (personnelIds: string[]) => void;
  closePlayerAssessmentModal: () => void;
  savePlayerAssessment: (playerId: string, assessment: Partial<PlayerAssessment>) => void;
  deletePlayerAssessment: (playerId: string) => void;
  teamReassignment: (teamId: string | null) => void;
  setIsTeamReassignModalOpen: (open: boolean) => void;
  confirmNoPlayers: () => void;
  setShowNoPlayersConfirm: (open: boolean) => void;
  setShowResetFieldConfirm: (open: boolean) => void;
  resetFieldConfirmed: () => void;
  openSettingsModal: () => void;
  /** W6: wrap-up rows navigate to where the item is completed. */
  wrapUpToGameSettings: (section: 'roster' | 'competition') => void;
  wrapUpToAssessments: () => void;
  /** Phase 1b: the Goals step's add button - leave the stats view, open the goal log. */
  wrapUpToGoalLog: () => void;
  /** Leave the stats view, then open app settings (same layer, so order matters). */
  wrapUpToAppSettings: () => void;
  wrapUpToRoster?: () => void;
}

export interface ModalManagerProps {
  state: ModalManagerState;
  data: ModalManagerData;
  handlers: ModalManagerHandlers;
  /** Assessment rating presentation style (default 'words'). */
  ratingStyle?: AssessmentRatingStyle;
  /** Assessment metric template (default 'balanced'). */
  assessmentTemplate?: AssessmentTemplate;
}

export function ModalManager({ state, data, handlers, ratingStyle = 'words', assessmentTemplate = 'balanced' }: ModalManagerProps) {
  // The venues this coach has played at, from the same saved games this
  // container already holds. Editing a match's location needs the book as much
  // as creating one does - a venue the map cannot find is only findable from
  // the book, and Ottelutiedot was the one place it never reached.
  const knownVenues = useKnownVenues(data.savedGames);
  // Opponent suggestions for Match details, built as New Game builds them (review 7.L9).
  const opponentPool = React.useMemo(
    () => knownOpponentPool(data.seasons, Object.values(data.savedGames ?? {}), data.tournaments),
    [data.seasons, data.savedGames, data.tournaments],
  );
  const { t } = useTranslation();
  const assessmentsEnabled = useAssessmentsEnabled();

  // Hardware-back contract (modal governance, audited in 3.1): MATCH-scope
  // modals sit ABOVE the page-level match entry ("back exits to Home") and must
  // close first - back must never exit the match while one of these is open.
  // They register as PREEMPTIVE sub-guards (not useModalHardwareBack): back#1
  // consumes the sub-guard and closes the modal, leaving the match sentinel
  // intact so back#2 reaches Home. useModalHardwareBack would instead re-push
  // the sentinel via setTimeout AFTER back#1 - a re-arm that fails on Android
  // WebViews, so back#2 exited the app (device bug).
  useHardwareBackSubLevel(state.isGoalLogModalOpen, handlers.toggleGoalLogModal);
  const closeQuickGoal = handlers.closeQuickGoal;
  const quickGoalOpen = Boolean(state.quickGoalEventId && closeQuickGoal);
  useHardwareBackSubLevel(quickGoalOpen, () => closeQuickGoal?.());
  useHardwareBackSubLevel(state.isGameStatsModalOpen, handlers.toggleGameStatsModal);
  useHardwareBackSubLevel(state.isGameSettingsModalOpen, handlers.closeGameSettingsModal);
  useHardwareBackSubLevel(state.isPlayerAssessmentModalOpen, handlers.closePlayerAssessmentModal);
  useHardwareBackSubLevel(state.isTeamReassignModalOpen, () => handlers.setIsTeamReassignModalOpen(false));
  useHardwareBackSubLevel(state.showNoPlayersConfirm, () => handlers.setShowNoPlayersConfirm(false));
  useHardwareBackSubLevel(state.showResetFieldConfirm, () => handlers.setShowResetFieldConfirm(false));

  return (
    <ModalPortal>
      <>
        {/* TrainingResources + RulesDirectory LIFTED to ClubModalsHost (L.0a),
            Settings + Instructions + hard-reset confirm LIFTED there too (L.0b)
            - never render them here again (dual-render guard). */}
        {/* PersonnelManagerModal + SeasonTournamentManagementModal LIFTED to
            ClubModalsHost (L.1); RosterSettingsModal + TeamManagerModal LIFTED
            there too (L.2) - never render them here again (dual-render guard). */}
        <GoalLogModal
          isOpen={state.isGoalLogModalOpen}
          onClose={handlers.toggleGoalLogModal}
          onLogGoal={handlers.addGoalEvent}
          onLogOpponentGoal={handlers.logOpponentGoal}
          availablePlayers={data.playersForCurrentGame}
          currentTime={data.gameSessionState.timeElapsedInSeconds}
          currentGameId={data.currentGameId}
          gameEvents={data.gameSessionState.gameEvents}
          homeScore={data.gameSessionState.homeScore}
          awayScore={data.gameSessionState.awayScore}
          homeOrAway={data.gameSessionState.homeOrAway}
          onUpdateGameEvent={handlers.updateGameEvent}
          onDeleteGameEvent={handlers.deleteGameEvent}
          onRecalculateScore={handlers.recalculateScore}
        />

        {/* Quick goal entry (D16): the goal is already logged; this only names
            the scorer and assister, from the whole squad. */}
        {state.quickGoalEventId && closeQuickGoal && (
          <QuickGoalSheet
            key={state.quickGoalEventId}
            eventId={state.quickGoalEventId}
            gameEvents={data.gameSessionState.gameEvents}
            players={data.playersForCurrentGame}
            homeScore={data.gameSessionState.homeScore}
            awayScore={data.gameSessionState.awayScore}
            onUpdateGameEvent={handlers.nameQuickGoal ?? handlers.updateGameEvent}
            onClose={closeQuickGoal}
          />
        )}

        {state.isGameStatsModalOpen && (
          <GameStatsModal
            isOpen={state.isGameStatsModalOpen}
            onClose={handlers.toggleGameStatsModal}
            teamName={data.gameSessionState.teamName}
            opponentName={data.gameSessionState.opponentName}
            gameDate={data.gameSessionState.gameDate}
            homeScore={data.gameSessionState.homeScore}
            awayScore={data.gameSessionState.awayScore}
            homeOrAway={data.gameSessionState.homeOrAway}
            gameLocation={data.gameSessionState.gameLocation}
            fieldNumber={data.gameSessionState.fieldNumber}
            locationLat={data.gameSessionState.locationLat}
            locationLng={data.gameSessionState.locationLng}
            gameTime={data.gameSessionState.gameTime}
            numPeriods={data.gameSessionState.numberOfPeriods}
            periodDurationMinutes={data.gameSessionState.periodDurationMinutes}
            extraTimePeriods={data.gameSessionState.extraTimePeriods}
            extraTimeMinutes={data.gameSessionState.extraTimeMinutes}
            wentToOvertime={data.gameSessionState.wentToOvertime}
            wentToPenalties={data.gameSessionState.wentToPenalties}
            shootoutKicks={data.gameSessionState.shootoutKicks}
            availablePlayers={data.playersForCurrentGame}
            gameEvents={data.gameSessionState.gameEvents}
            gameNotes={data.gameSessionState.gameNotes}
            playerPositions={data.gameSessionState.playerPositions}
            gamePersonnel={data.gameSessionState.gamePersonnel}
            personnelDirectory={data.personnel}
            onUpdateGameEvent={handlers.updateGameEvent}
            onAddGameNote={handlers.addGameNote}
            onApplyReportDraft={handlers.applyReportDraft}
            dictation={data.dictation}
            selectedPlayerIds={data.gameSessionState.selectedPlayerIds}
            savedGames={data.savedGames}
            currentGameId={data.currentGameId}
            onDeleteGameEvent={handlers.deleteGameEvent}
            onExportOneExcel={handlers.exportOneExcel}
            currentGameOnly
            masterRoster={data.masterRoster}
            onGameNotesChange={handlers.gameNotesChange}
            onPlayerPositionsChange={handlers.playerPositionsChange}
            gameType={data.gameSessionState.gameType}
          onOpenSettings={handlers.wrapUpToAppSettings}
          onOpenRoster={handlers.wrapUpToRoster}
          onOpenGameSettings={handlers.wrapUpToGameSettings}
          onOpenAssessments={assessmentsEnabled ? handlers.wrapUpToAssessments : undefined}
          onAddGoal={handlers.wrapUpToGoalLog}
          onFinishDone={handlers.finishDone}
        />
      )}

        {/* LoadGameModal LIFTED to ClubModalsHost (L.3a) - dual-render guard. */}

        {/* NewGameSetupModal LIFTED to ClubModalsHost (L.3b) - dual-render guard. */}

        <GameSettingsModal
          isOpen={state.isGameSettingsModalOpen}
          opponentPool={opponentPool}
          onClose={handlers.closeGameSettingsModal}
          initialScrollSection={state.gameSettingsInitialSection}
          currentGameId={data.currentGameId}
          teamId={data.gameSessionState.teamId}
          teamName={data.gameSessionState.teamName}
          opponentName={data.gameSessionState.opponentName}
          gameDate={data.gameSessionState.gameDate}
          gameLocation={data.gameSessionState.gameLocation}
          gameTime={data.gameSessionState.gameTime}
          ageGroup={data.gameSessionState.ageGroup}
          tournamentLevel={data.gameSessionState.tournamentLevel}
          tournamentSeriesId={data.gameSessionState.tournamentSeriesId}
          availablePlayers={data.availablePlayers}
          availablePersonnel={data.personnel}
          selectedPlayerIds={data.gameSessionState.selectedPlayerIds}
          selectedPersonnelIds={data.gameSessionState.gamePersonnel || []}
          onSelectedPlayersChange={handlers.updateSelectedPlayers}
          onAddPlayerToRoster={handlers.addPlayerToClubRoster}
          canReapplyPlan={data.canReapplyPlan}
          onReapplyPlan={handlers.reapplyPlan}
          onSelectedPersonnelChange={handlers.setGamePersonnel || (() => {})}
          numPeriods={data.gameSessionState.numberOfPeriods}
          periodDurationMinutes={data.gameSessionState.periodDurationMinutes}
          extraTimePeriods={data.gameSessionState.extraTimePeriods}
          demandFactor={data.gameSessionState.demandFactor}
          onTeamNameChange={handlers.teamNameChange}
          onOpponentNameChange={handlers.opponentNameChange}
          onGameDateChange={handlers.gameDateChange}
          onGameLocationChange={handlers.gameLocationChange}
          onFieldNumberChange={handlers.fieldNumberChange}
          onLocationCoordsChange={handlers.locationCoordsChange}
          locationLat={data.gameSessionState.locationLat}
          locationLng={data.gameSessionState.locationLng}
          locationAddress={data.gameSessionState.locationAddress}
          knownVenues={knownVenues}
          onGameTimeChange={handlers.gameTimeChange}
          onAgeGroupChange={handlers.ageGroupChange}
          onTournamentLevelChange={handlers.tournamentLevelChange}
          onTournamentSeriesIdChange={handlers.tournamentSeriesIdChange}
          onAwardFairPlayCard={handlers.awardFairPlayCard}
          onNumPeriodsChange={handlers.setNumberOfPeriods}
          onPeriodDurationChange={handlers.setPeriodDuration}
          onDemandFactorChange={handlers.setDemandFactor}
          seasonId={data.gameSessionState.seasonId}
          tournamentId={data.gameSessionState.tournamentId}
          leagueId={data.gameSessionState.leagueId}
          customLeagueName={data.gameSessionState.customLeagueName}
          onSeasonIdChange={handlers.setSeasonId}
          onTournamentIdChange={handlers.setTournamentId}
          onLeagueIdChange={handlers.setLeagueId}
          onCustomLeagueNameChange={handlers.setCustomLeagueName}
          homeOrAway={data.gameSessionState.homeOrAway}
          onSetHomeOrAway={handlers.setHomeOrAway}
          isPlayed={data.isPlayed}
          onIsPlayedChange={handlers.setIsPlayed}
          isFriendly={data.savedGames[data.currentGameId ?? '']?.isFriendly ?? false}
          captainId={data.savedGames[data.currentGameId ?? '']?.captainId}
          wentToOvertime={data.gameSessionState.wentToOvertime}
          wentToPenalties={data.gameSessionState.wentToPenalties}
          onWentToOvertimeChange={handlers.setWentToOvertime}
          onWentToPenaltiesChange={handlers.setWentToPenalties}
          shootoutKicks={data.gameSessionState.shootoutKicks}
          onShootoutKicksChange={handlers.setShootoutKicks}
          gameType={data.gameSessionState.gameType}
          onGameTypeChange={handlers.setGameType}
          gender={data.gameSessionState.gender}
          onGenderChange={handlers.setGender}
          timeElapsedInSeconds={data.gameSessionState.timeElapsedInSeconds}
          hasGameStarted={
            data.gameSessionState.gameStatus !== 'notStarted' ||
            (data.gameSessionState.timeElapsedInSeconds ?? 0) > 0 ||
            (data.gameSessionState.gameEvents?.length ?? 0) > 0
          }
          updateGameDetailsMutation={data.updateGameDetailsMutation!}
          seasons={data.seasons}
          tournaments={data.tournaments}
          masterRoster={data.masterRoster}
          teams={data.teams}
          onTeamIdChange={(teamId) => handlers.teamIdChange(teamId ?? undefined)}
        />

        <PlayerAssessmentModal
          isOpen={assessmentsEnabled && state.isPlayerAssessmentModalOpen}
          onClose={handlers.closePlayerAssessmentModal}
          selectedPlayerIds={data.gameSessionState.selectedPlayerIds}
          availablePlayers={data.availablePlayers}
          assessments={data.playerAssessments}
          onSave={handlers.savePlayerAssessment}
          onDelete={handlers.deletePlayerAssessment}
          teamName={data.gameSessionState.teamName}
          opponentName={data.gameSessionState.opponentName}
          gameDate={data.gameSessionState.gameDate}
          homeScore={data.gameSessionState.homeScore}
          awayScore={data.gameSessionState.awayScore}
          homeOrAway={data.gameSessionState.homeOrAway}
          gameLocation={data.gameSessionState.gameLocation}
          gameTime={data.gameSessionState.gameTime}
          numberOfPeriods={data.gameSessionState.numberOfPeriods}
          periodDurationMinutes={data.gameSessionState.periodDurationMinutes}
          ratingStyle={ratingStyle}
          assessmentTemplate={assessmentTemplate}
        />

        {state.isTeamReassignModalOpen && data.orphanedGameInfo && (
          <div className={`${MODAL_BACKDROP} ${Z_LAYER.screenOverlay}`}>
            <div className="bg-slate-800 rounded-lg p-6 max-w-md w-full mx-4">
              <h2 className="text-xl font-bold text-amber-400 mb-4">
                {t('orphanedGame.reassignTitle', 'Reassign Game to Team')}
              </h2>
              <p className="text-slate-300 mb-4">
                {t('orphanedGame.reassignDescription', 'Choose the team to link the match to, or "No team" to use all players.')}
              </p>

              <div className="space-y-2 mb-6 max-h-60 overflow-y-auto">
                <button
                  onClick={() => handlers.teamReassignment(null)}
                  className="w-full text-left px-4 py-2 bg-slate-700 hover:bg-slate-600 rounded-md text-slate-200 transition-colors"
                >
                  {t('orphanedGame.noTeam', 'No team (all players)')}
                </button>
                {data.availableTeams.map(team => (
                  <button
                    key={team.id}
                    onClick={() => handlers.teamReassignment(team.id)}
                    className="w-full text-left px-4 py-2 bg-slate-700 hover:bg-slate-600 rounded-md text-slate-200 transition-colors flex items-center gap-2"
                  >
                    {team.color && (
                      <span
                        className="w-4 h-4 rounded-full border border-slate-500"
                        style={{ backgroundColor: team.color }}
                      />
                    )}
                    {team.name}
                  </button>
                ))}
              </div>

              <div className="flex gap-3">
                <button
                  onClick={() => handlers.setIsTeamReassignModalOpen(false)}
                  className="flex-1 px-4 py-2 bg-slate-600 hover:bg-slate-500 text-slate-200 rounded-md font-medium transition-colors"
                >
                  {t('common.cancel', 'Cancel')}
                </button>
              </div>
            </div>
          </div>
        )}

        <ConfirmationModal
          isOpen={state.showNoPlayersConfirm}
          title={t('controlBar.noPlayersTitle', 'No players')}
          message={t('controlBar.noPlayersForNewGame', 'A match needs players. Add them now?')}
          onConfirm={handlers.confirmNoPlayers}
          onCancel={() => handlers.setShowNoPlayersConfirm(false)}
          confirmLabel={t('common.addPlayers', 'Add Players')}
          variant="primary"
        />

        {/* Save-before-new / start-new confirms DELETED (3.1) - their only
            entry (the menu's New Game item) left with the menu shrink. */}

        <ConfirmationModal
          isOpen={state.showResetFieldConfirm}
          title={
            data.gameSessionState.isTimerRunning
              ? t('controlBar.resetFieldTacticsTitle', 'Reset Tactics Board?')
              : t('controlBar.resetFieldNormalTitle', 'Reset Field?')
          }
          message={
            data.gameSessionState.isTimerRunning
              ? t('tooltips.resetFieldTactics', 'Clear all tactical discs, drawings, and ball position from the tactics board.')
              : t('tooltips.resetFieldNormal', 'Clear all players, opponents, and drawings from the field.')
          }
          warningMessage={t('common.cannotUndo', 'This action cannot be undone.')}
          onConfirm={handlers.resetFieldConfirmed}
          onCancel={() => handlers.setShowResetFieldConfirm(false)}
          confirmLabel={t('controlBar.resetField', 'Reset Field')}
          variant="danger"
        />
      </>
    </ModalPortal>
  );
}
