'use client';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiChevronRight } from 'react-icons/hi2';
import type { GameEvent, Player } from '@/types';
import type { StatsNameStyle } from '@/types/settings';
import { OPPONENT_GOAL_DOUBLE_TAP_MS } from '@/config/constants';
import { useToast } from '@/contexts/ToastProvider';
import { computeScoreFromEvents } from '@/datastore/gameEventScore';
import { useHardwareBackSubLevel } from '@/hooks/useModalHardwareBack';
import { isUntimedEvent, orderEventsByTime } from '@/utils/goalTiming';
import { formatTextScore } from '@/utils/gameResult';
import { parseGoalTime } from '@/utils/goalTimeInput';
import { statsPlayerName } from '@/utils/playerDisplayName';
import { formatTime } from '@/utils/time';
import logger from '@/utils/logger';
import ConfirmationModal from '@/components/ConfirmationModal';
import ModalPortal from '@/components/ModalPortal';
import {
  cardHeadingStyle,
  cardStyle,
  itemRowStyle,
  linkStyle,
  opponentGoalButtonStyle,
  teamGoalButtonStyle,
} from '@/styles/modalStyles';
import { AssistSheet, EditGoalSheet, ScorerSheet } from './GoalSheets';

/** A goal the card added, and whether the score went up with it (false = it filled a gap). */
export interface AddedGoal {
  event: GameEvent;
  raisedScore: boolean;
}

/** What the card does to the live match (useTimerManagement). */
export interface GoalCardActions {
  /** The running match's clock in seconds; null when it cannot time a goal (not started, or ended). */
  clock: () => { seconds: number | null; ended: boolean };
  /** Logs a goal. `time` null = the minute is not known. */
  add: (goal: { type: 'goal' | 'opponentGoal'; time: number | null; scorerId?: string }) => AddedGoal;
  /** Names the scorer or assister of a goal just added, inside its own undo step. */
  amend: (event: GameEvent) => void;
  undoAdd: (added: AddedGoal) => void;
  /** Puts a deleted goal back to its place; `raiseScore` when deleting it lowered the score. */
  restore: (deleted: { event: GameEvent; index: number; raiseScore: boolean }) => void;
  /** Sets the score to the logged goals. */
  recalculateScore: () => void;
}

export interface GoalsCardProps {
  id?: string;
  /** Inside the clock's sheet, which has the title: no card, no heading, no add buttons. */
  inSheet?: boolean;
  gameEvents: GameEvent[];
  /** This match's squad: the names to pick from. */
  players: Player[];
  /** Names a scorer who is no longer in the squad. */
  masterRoster?: Player[];
  homeScore: number;
  awayScore: number;
  homeOrAway: 'home' | 'away';
  nameStyle?: StatsNameStyle;
  /** Omit to show the goals without the add buttons and the score repair. */
  actions?: GoalCardActions;
  onUpdateGoal: (event: GameEvent) => void;
  /** Resolves false when the goal could not be deleted. */
  onDeleteGoal?: (goalId: string) => void | Promise<boolean>;
  /** A sheet or question of this card is open: it owns Escape, not the screen behind. */
  onBusyChange?: (busy: boolean) => void;
}

interface NewGoal {
  seconds: number | null;
  ended: boolean;
  timeText: string;
  /** Set once the scorer is tapped: the goal is in the log. */
  added?: AddedGoal;
}

interface EditDraft {
  goal: GameEvent;
  timeText: string;
  scorerId?: string;
  assisterId?: string;
}

type Sheet =
  | { step: 'newScorer' | 'newAssist'; goal: NewGoal }
  | { step: 'edit' | 'editScorer' | 'editAssist'; draft: EditDraft }
  /** "Add scorer" on a row: names a logged goal at once, without the edit sheet. */
  | { step: 'nameScorer' | 'nameAssist'; event: GameEvent };

const UNDO_MS = 5000;
const timeTextOf = (goal: GameEvent) => (isUntimedEvent(goal) ? '' : formatTime(goal.time));
/** `null` = not known. Kept the way imported and after-the-match goals already are (goalTiming). */
const withTime = (goal: GameEvent, seconds: number | null): GameEvent =>
  seconds === null ? { ...goal, time: 0, timeUnknown: true } : { ...goal, time: seconds, timeUnknown: undefined };

/**
 * The goals of the match on the finish screen: see, add, edit and delete them in
 * one place. A goal is saved when its scorer is tapped; the undo comes when the
 * last sheet has closed. The goal list and the score are kept in step: a goal the
 * score already counts is filled in without raising the score.
 */
export function GoalsCard({
  id,
  inSheet = false,
  gameEvents,
  players,
  masterRoster = [],
  homeScore,
  awayScore,
  homeOrAway,
  nameStyle = 'full',
  actions,
  onUpdateGoal,
  onDeleteGoal,
  onBusyChange,
}: GoalsCardProps) {
  const { t } = useTranslation();
  const { showToast, dismissToast } = useToast();
  const rowIdPrefix = useId();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [timeError, setTimeError] = useState(false);
  const [confirmScore, setConfirmScore] = useState(false);
  /** The row just added or changed, lifted so the coach finds it. */
  const [freshId, setFreshId] = useState<string | null>(null);
  const freshRowRef = useRef<HTMLDivElement | null>(null);
  const lastOpponentGoalAtRef = useRef(0);
  const deletingRef = useRef(false);
  const undoToastRef = useRef<string | undefined>(undefined);
  const mountedRef = useRef(true);

  const goals = useMemo(
    () => orderEventsByTime(gameEvents.filter((e) => e.type === 'goal' || e.type === 'opponentGoal')),
    [gameEvents],
  );
  const logged = computeScoreFromEvents({ homeOrAway, gameEvents });
  const mismatch = logged.homeScore !== homeScore || logged.awayScore !== awayScore;
  const scoreText = formatTextScore(homeScore, awayScore, 'home');
  const loggedText = formatTextScore(logged.homeScore, logged.awayScore, 'home');

  const playerOf = (playerId: string | undefined): Player | undefined =>
    playerId ? players.find((p) => p.id === playerId) ?? masterRoster.find((p) => p.id === playerId) : undefined;
  const nameOf = (playerId: string | undefined): string | undefined => {
    const player = playerOf(playerId);
    return player && statsPlayerName(player, nameStyle);
  };

  // One undo at a time, and never over a sheet or after this screen has closed.
  const dropUndo = useCallback(() => {
    if (undoToastRef.current) dismissToast(undoToastRef.current);
    undoToastRef.current = undefined;
  }, [dismissToast]);
  useEffect(() => dropUndo, [dropUndo]);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const offerUndo = (message: string, undo: () => void) => {
    if (!mountedRef.current) return;
    dropUndo();
    undoToastRef.current = showToast(message, 'info', {
      action: { label: t('controlBar.undo', 'Undo'), onClick: () => { setFreshId(null); undo(); } },
      durationMs: UNDO_MS,
    });
  };

  /** "Change" came back to "Who scored?" and the coach also gives the time there. */
  const changingScorer = sheet?.step === 'newScorer' && sheet.goal.added && sheet.goal.seconds === null
    ? { timeText: sheet.goal.timeText, added: sheet.goal.added }
    : null;
  const busy = sheet !== null || confirmScore;
  useEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);
  useEffect(() => {
    if (freshId) freshRowRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  }, [freshId]);

  const open = (next: Sheet) => {
    dropUndo();
    setFreshId(null);
    setTimeError(false);
    setSheet(next);
  };

  const finishAdd = (added: AddedGoal, message: string) => {
    setSheet(null);
    setFreshId(added.event.id);
    offerUndo(message, () => actions?.undoAdd(added));
  };
  const goalLogged = (added: AddedGoal) => finishAdd(added, t('undoToast.goal', 'Goal logged'));

  /** One step back: a picker opened from the edit sheet returns to it, everything else closes. */
  const closeSheet = () => {
    if (!sheet) return;
    if (changingScorer) {
      // The goal is in the log already; a time typed since then must not be lost. A
      // wrong one is said once: closing again keeps the goal as it was saved.
      const time = parseGoalTime(changingScorer.timeText);
      if (time === undefined && !timeError) return setTimeError(true);
      const { added } = changingScorer;
      const timed = time === undefined ? added : { ...added, event: withTime(added.event, time) };
      if (timed !== added) actions?.amend(timed.event);
      setTimeError(false);
      return goalLogged(timed);
    }
    setTimeError(false);
    if (sheet.step === 'editScorer' || sheet.step === 'editAssist') setSheet({ step: 'edit', draft: sheet.draft });
    else if ((sheet.step === 'newScorer' || sheet.step === 'newAssist') && sheet.goal.added) goalLogged(sheet.goal.added);
    else setSheet(null);
  };
  // The phone's back. A picker over the edit sheet has an entry of its own, so back
  // returns to the edit sheet and a second back closes that.
  useHardwareBackSubLevel(sheet !== null, closeSheet);
  useHardwareBackSubLevel(sheet?.step === 'editScorer' || sheet?.step === 'editAssist', closeSheet);
  // A back can also answer "check the time" and leave the sheet open: one entry for that.
  useHardwareBackSubLevel(changingScorer !== null, closeSheet);

  // --- Adding ---
  const startTeamGoal = () => {
    if (!actions) return;
    open({ step: 'newScorer', goal: { ...actions.clock(), timeText: '' } });
  };
  const addOpponentGoal = () => {
    if (!actions) return;
    // Nothing covers the button, so a second tap straight after the first is not a second goal.
    const now = Date.now();
    const sinceLast = now - lastOpponentGoalAtRef.current;
    if (sinceLast >= 0 && sinceLast < OPPONENT_GOAL_DOUBLE_TAP_MS) return;
    lastOpponentGoalAtRef.current = now;
    finishAdd(
      actions.add({ type: 'opponentGoal', time: actions.clock().seconds }),
      t('undoToast.opponentGoal', 'Opponent goal logged'),
    );
  };
  const pickNewScorer = (goal: NewGoal, scorerId: string | undefined) => {
    if (!actions) return;
    const time = goal.seconds ?? parseGoalTime(goal.timeText);
    if (time === undefined) {
      setTimeError(true);
      return;
    }
    let added: AddedGoal;
    if (goal.added) {
      const event = { ...goal.added.event, scorerId };
      added = { ...goal.added, event: goal.seconds === null ? withTime(event, time) : event };
      actions.amend(added.event);
    } else {
      added = actions.add({ type: 'goal', time, scorerId });
    }
    // An assist needs a scorer and someone else who could have made it.
    if (scorerId && players.some((p) => p.id !== scorerId)) setSheet({ step: 'newAssist', goal: { ...goal, added } });
    else goalLogged(added);
  };
  const pickNewAssister = (added: AddedGoal, assisterId: string | undefined) => {
    if (!assisterId) return goalLogged(added);
    const event = { ...added.event, assisterId };
    actions?.amend(event);
    goalLogged({ ...added, event });
  };

  // --- Editing ---
  const saveEdit = (draft: EditDraft) => {
    const { goal, timeText, scorerId, assisterId } = draft;
    // An untouched time stays exactly as it was logged (the clock has fractions).
    const sameTime = timeText === timeTextOf(goal);
    const time = parseGoalTime(timeText);
    if (!sameTime && time === undefined) {
      setTimeError(true);
      return;
    }
    const timed = sameTime ? goal : withTime(goal, time ?? null);
    onUpdateGoal(goal.type === 'goal' ? { ...timed, scorerId, assisterId } : timed);
    setSheet(null);
    setFreshId(goal.id);
  };
  const deleteGoal = async (goal: GameEvent) => {
    if (!onDeleteGoal || deletingRef.current) return;
    deletingRef.current = true;
    setSheet(null);
    const index = gameEvents.findIndex((e) => e.id === goal.id);
    const homeSide = (goal.type === 'goal') === (homeOrAway === 'home');
    const raiseScore = (homeSide ? homeScore : awayScore) > 0;
    try {
      if ((await onDeleteGoal(goal.id)) === false) throw new Error('not deleted');
      if (actions) offerUndo(t('goalsCard.deleted', 'Goal deleted'), () => actions.restore({ event: goal, index, raiseScore }));
    } catch (error) {
      logger.error('[GoalsCard] goal could not be deleted:', error);
      showToast(t('goalsCard.deleteFailed', 'The goal could not be deleted. Try again.'), 'error');
    } finally {
      deletingRef.current = false;
    }
  };
  /** "Add scorer" on a row: saved at once; the assist is asked only when there is none. */
  const nameScorer = (event: GameEvent, scorerId: string | undefined) => {
    // "Not known" on a goal without a scorer: nothing to change.
    if (!scorerId && !event.scorerId) return setSheet(null);
    const named = { ...event, scorerId, assisterId: event.assisterId === scorerId ? undefined : event.assisterId };
    onUpdateGoal(named);
    if (scorerId && !named.assisterId && players.some((p) => p.id !== scorerId)) return setSheet({ step: 'nameAssist', event: named });
    setSheet(null);
    setFreshId(event.id);
  };

  const goalLabel = (prefix: string, time: string) => (time ? `${prefix} · ${time}` : prefix);
  const editLabel = (goal: GameEvent) => goalLabel(t('goalsCard.edit', 'Edit goal'), timeTextOf(goal));
  const renderSheet = (current: Sheet) => {
    switch (current.step) {
      case 'newScorer': {
        const { goal } = current;
        return (
          <ScorerSheet
            eyebrow={goal.ended
              ? t('goalsCard.newAfterEnd', 'New goal · match ended')
              : goalLabel(t('goalsCard.new', 'New goal'), goal.seconds === null ? '' : formatTime(goal.seconds))}
            players={players}
            chosenId={goal.added?.event.scorerId}
            time={goal.seconds === null
              ? {
                  value: goal.timeText,
                  error: timeError,
                  onChange: (timeText) => { setTimeError(false); setSheet({ step: 'newScorer', goal: { ...goal, timeText } }); },
                }
              : undefined}
            onPick={(scorerId) => pickNewScorer(goal, scorerId)}
            onClose={closeSheet}
          />
        );
      }
      case 'newAssist': {
        const { goal } = current;
        if (!goal.added) return null;
        const added = goal.added;
        return (
          <AssistSheet
            scorer={playerOf(added.event.scorerId)}
            players={players}
            onChangeScorer={() => setSheet({ step: 'newScorer', goal })}
            onPick={(assisterId) => pickNewAssister(added, assisterId)}
            onClose={closeSheet}
          />
        );
      }
      case 'edit': {
        const { draft } = current;
        const { goal } = draft;
        return (
          <EditGoalSheet
            opponent={goal.type === 'opponentGoal'}
            time={{
              value: draft.timeText,
              error: timeError,
              onChange: (timeText) => { setTimeError(false); setSheet({ step: 'edit', draft: { ...draft, timeText } }); },
            }}
            scorerName={nameOf(draft.scorerId)}
            assisterName={nameOf(draft.assisterId)}
            dirty={draft.timeText !== timeTextOf(goal) || draft.scorerId !== goal.scorerId || draft.assisterId !== goal.assisterId}
            onPickScorer={() => { setTimeError(false); setSheet({ step: 'editScorer', draft }); }}
            onPickAssister={() => { setTimeError(false); setSheet({ step: 'editAssist', draft }); }}
            onDelete={onDeleteGoal ? () => { void deleteGoal(goal); } : undefined}
            onSave={() => saveEdit(draft)}
            onClose={closeSheet}
          />
        );
      }
      case 'editScorer': {
        const { draft } = current;
        return (
          <ScorerSheet
            eyebrow={editLabel(draft.goal)}
            players={players}
            chosenId={draft.scorerId}
            onPick={(scorerId) => setSheet({
              step: 'edit',
              draft: { ...draft, scorerId, assisterId: scorerId && draft.assisterId === scorerId ? undefined : draft.assisterId },
            })}
            onClose={closeSheet}
          />
        );
      }
      case 'editAssist': {
        const { draft } = current;
        return (
          <AssistSheet
            scorer={playerOf(draft.scorerId)}
            players={players}
            chosenId={draft.assisterId}
            onPick={(assisterId) => setSheet({ step: 'edit', draft: { ...draft, assisterId } })}
            onClose={closeSheet}
          />
        );
      }
      case 'nameScorer':
        return (
          <ScorerSheet
            eyebrow={editLabel(current.event)}
            players={players}
            chosenId={current.event.scorerId}
            onPick={(scorerId) => nameScorer(current.event, scorerId)}
            onClose={closeSheet}
          />
        );
      case 'nameAssist': {
        const { event } = current;
        return (
          <AssistSheet
            scorer={playerOf(event.scorerId)}
            players={players}
            onChangeScorer={() => setSheet({ step: 'nameScorer', event })}
            onPick={(assisterId) => {
              if (assisterId) onUpdateGoal({ ...event, assisterId });
              setSheet(null);
              setFreshId(event.id);
            }}
            onClose={closeSheet}
          />
        );
      }
    }
  };

  return (
    <div id={id} className={inSheet ? 'font-ui' : `${cardStyle} scroll-mt-4 font-ui`} data-testid="goals-card">
      {!inSheet && <h3 className={`${cardHeadingStyle} mb-2`}>{t('afterRecord.goalsTitle', 'Goals')}</h3>}
      {mismatch && actions && (
        <div
          data-testid="goals-mismatch"
          className="mb-2 rounded-2xl bg-action/[0.08] px-3.5 pt-2.5 shadow-[inset_0_0_0_1px_rgb(255_178_36/0.35)]"
        >
          <p className="text-[0.875rem] leading-snug text-ink-2">
            {t('goalsCard.mismatch', 'Score {{score}}, goals logged {{logged}}', { score: scoreText, logged: loggedText })}
          </p>
          <button
            type="button"
            onClick={() => { dropUndo(); setConfirmScore(true); }}
            data-testid="goals-fix-score"
            className={`${linkStyle} min-h-11 text-[0.875rem]`}
          >
            {t('goalsCard.fixScore', 'Fix the score')}
          </button>
        </div>
      )}
      {goals.length === 0 ? (
        <p className="pb-1 text-sm text-ink-3">{t('gameStatsModal.noGoals', 'No goals recorded.')}</p>
      ) : (
        goals.map((goal) => {
          const opponent = goal.type === 'opponentGoal';
          const scorer = opponent ? undefined : nameOf(goal.scorerId);
          const assister = opponent ? undefined : nameOf(goal.assisterId);
          const unnamed = !opponent && !scorer;
          const rowId = `${rowIdPrefix}-${goal.id}`;
          return (
            <div
              key={goal.id}
              ref={goal.id === freshId ? freshRowRef : undefined}
              data-testid="goal-row"
              data-fresh={goal.id === freshId || undefined}
              className={`${itemRowStyle} gap-2! ${goal.id === freshId ? '-mx-2 rounded-xl bg-white/[0.06] px-2 before:hidden!' : ''}`}
            >
              {/* The whole row is the button; "Add scorer" sits over it. */}
              <button
                type="button"
                onClick={() => open({
                  step: 'edit',
                  draft: { goal, timeText: timeTextOf(goal), scorerId: goal.scorerId, assisterId: goal.assisterId },
                })}
                aria-labelledby={`${rowId}-time ${rowId}`}
                className="absolute inset-0 rounded-xl hover:bg-white/[0.04] focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
              />
              <span id={`${rowId}-time`} className="pointer-events-none w-[3.25rem] shrink-0 font-display text-xl font-bold text-ink-2 tabular-nums">
                {timeTextOf(goal) || '–'}
              </span>
              <span className="pointer-events-none flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
                <span id={rowId} className="min-w-0 flex-1 basis-[6.5rem] hyphens-auto break-words">
                  <span className={`block text-[0.9375rem] font-semibold leading-snug ${scorer ? 'text-ink' : 'text-ink-2'}`}>
                    {opponent
                      ? t('goalsCard.opponentGoal', "Opponent's goal")
                      : scorer ?? t('goalsCard.unknownScorer', 'Scorer not known')}
                  </span>
                  {assister && (
                    <span className="block text-[0.8125rem] text-ink-3">
                      {t('afterRecord.assistBy', 'Assist: {{name}}', { name: assister })}
                    </span>
                  )}
                </span>
                {unnamed && (
                  <button
                    type="button"
                    onClick={() => open({ step: 'nameScorer', event: goal })}
                    className={`${linkStyle} pointer-events-auto relative min-h-11 shrink-0 text-[0.875rem]`}
                  >
                    {t('goalsCard.addScorer', 'Add scorer')}
                  </button>
                )}
              </span>
              {!unnamed && <HiChevronRight className="pointer-events-none h-5 w-5 shrink-0 text-ink-3" aria-hidden="true" />}
            </div>
          );
        })
      )}
      {actions && !inSheet && (
        <div className="mt-4 grid grid-cols-[7fr_5fr] gap-2.5">
          <button type="button" onClick={startTeamGoal} data-testid="goals-add" className={teamGoalButtonStyle}>
            {t('timerOverlay.teamGoalButton', 'Goal for us')}
          </button>
          <button type="button" onClick={addOpponentGoal} data-testid="goals-add-opponent" className={opponentGoalButtonStyle}>
            {t('timerOverlay.opponentGoalButton', 'Opponent +1')}
          </button>
        </div>
      )}
      {/* Out of the scrolling page: a sheet inside it would sit under the pinned Done bar. */}
      {sheet && <ModalPortal>{renderSheet(sheet)}</ModalPortal>}
      {confirmScore && (
        <ModalPortal>
          <ConfirmationModal
            isOpen
            hardwareBack
            title={t('goalsCard.fixTitle', 'Change the score to {{logged}}?', { logged: loggedText })}
            message={t('goalsCard.fixBody', 'Goals logged: {{logged}}. If one is missing, log it first.', { logged: loggedText })}
            confirmLabel={t('goalsCard.fixConfirm', 'Change score')}
            onConfirm={() => { actions?.recalculateScore(); setConfirmScore(false); }}
            onCancel={() => setConfirmScore(false)}
          />
        </ModalPortal>
      )}
    </div>
  );
}
