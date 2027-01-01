'use client';

import React, { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { HiChevronRight, HiOutlineTrash } from 'react-icons/hi2';
import type { Player } from '@/types';
import BottomSheet from '@/components/BottomSheet';
import PlayerNameGrid from '@/components/PlayerNameGrid';
import { useDoubleTapGuard } from '@/hooks/useDoubleTapGuard';
import { useKeyboardInset } from '@/hooks/useKeyboardInset';
import { completeGoalTime, maskGoalTime } from '@/utils/goalTimeInput';
import {
  dangerButtonStyle,
  dialogActionsStyle,
  groupedListStyle,
  inputBaseStyle,
  inputErrorStyle,
  linkStyle,
  listRowStyle,
  primaryButtonStyle,
  secondaryButtonStyle,
  subtextStyle,
} from '@/styles/modalStyles';

/** Every goal sheet sits over the finish screen; the Goals card answers the phone's back. */
const SHEET = { layer: 'modalNested', phoneBack: 'host', trapFocus: true, initialFocus: 'sheet', returnFocus: true } as const;

interface GoalTimeFieldProps {
  value: string;
  onChange: (value: string) => void;
  /** Said under the label instead of the hint. */
  error: boolean;
  hint?: string;
  className: string;
}

/** "Time" and its field on one row. Digits only on the keyboard: the colon comes by itself. */
function GoalTimeField({ value, onChange, error, hint, className }: GoalTimeFieldProps) {
  const { t } = useTranslation();
  const id = useId();
  const note = error ? t('goalsCard.timeError', 'Write the time like this: 23:41.') : hint;
  return (
    <div className={className}>
      <span className="min-w-0 flex-1">
        <label htmlFor={id} className="block text-[0.9375rem] font-semibold text-ink">{t('common.time', 'Time')}</label>
        {note && (
          <span id={`${id}-note`} role={error ? 'alert' : undefined} className={`block text-[0.8125rem] leading-snug ${error ? 'text-loss' : 'text-ink-3'}`}>
            {note}
          </span>
        )}
      </span>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="MM:SS"
        value={value}
        onChange={(e) => onChange(maskGoalTime(e.target.value))}
        onFocus={(e) => e.target.select()}
        onBlur={() => onChange(completeGoalTime(value))}
        aria-invalid={error || undefined}
        aria-describedby={note ? `${id}-note` : undefined}
        data-testid="goal-time"
        className={`${inputBaseStyle} w-[5.5rem]! min-h-11! shrink-0 rounded-[14px]! px-2! py-1.5! text-center text-[1.0625rem]! ${error ? inputErrorStyle : ''}`}
      />
    </div>
  );
}

interface ScorerSheetProps {
  /** What goal this is: "New goal · 33:10". */
  eyebrow: string;
  players: readonly Player[];
  chosenId?: string;
  /** Asked only when the clock cannot give it (after the match). */
  time?: { value: string; onChange: (value: string) => void; error: boolean };
  onPick: (playerId: string | undefined) => void;
  onClose: () => void;
}

/** "Who scored?": one tap picks the scorer. */
export function ScorerSheet({ eyebrow, players, chosenId, time, onPick, onClose }: ScorerSheetProps) {
  const { t } = useTranslation();
  const keyboardInset = useKeyboardInset();
  return (
    <BottomSheet
      {...SHEET}
      title={t('afterRecord.whoScored', 'Who scored?')}
      eyebrow={<p className={`${subtextStyle} mb-1 text-ink-2!`}>{eyebrow}</p>}
      onClose={onClose}
      keyboardInset={keyboardInset}
      dialogTestId="goal-scorer-sheet"
    >
      {time && (
        <GoalTimeField
          {...time}
          hint={t('goalsCard.timeHint', 'Leave empty if you do not remember.')}
          className="s1-list flex min-h-[3.75rem] items-center gap-3 rounded-[22px] py-2 pl-[18px] pr-3"
        />
      )}
      <PlayerNameGrid
        players={players}
        chosenId={chosenId}
        onPick={onPick}
        none={{
          label: t('afterRecord.notKnown', 'Not known'),
          testId: 'goal-scorer-unknown',
          note: t('goalsCard.ownGoalHint', 'Choose this if the opponent scored an own goal.'),
        }}
        testId="goal-scorer-names"
      />
    </BottomSheet>
  );
}

interface AssistSheetProps {
  scorer: Player | undefined;
  players: readonly Player[];
  chosenId?: string;
  /** Back to "Who scored?". Omit when the edit sheet behind has its own row for it. */
  onChangeScorer?: () => void;
  onPick: (playerId: string | undefined) => void;
  onClose: () => void;
}

/** "Who assisted?": the goal is already saved; closing means no assist. */
export function AssistSheet({ scorer, players, chosenId, onChangeScorer, onPick, onClose }: AssistSheetProps) {
  const { t } = useTranslation();
  return (
    <BottomSheet
      {...SHEET}
      title={t('goalQuick.assistWho', 'Who assisted?')}
      eyebrow={scorer && (
        <p className={`${subtextStyle} mb-1 flex items-center gap-x-1 text-ink-2! ${onChangeScorer ? '-mt-2' : ''}`}>
          <span className="min-w-0 break-words">{t('goalsCard.scorerLine', 'Scorer: {{name}}', { name: scorer.nickname?.trim() || scorer.name })}</span>
          {onChangeScorer && (
            <button type="button" onClick={onChangeScorer} data-testid="goal-change-scorer" className={`${linkStyle} min-h-11 shrink-0 px-2`}>
              {t('goalsCard.change', 'Change')}
            </button>
          )}
        </p>
      )}
      onClose={onClose}
      dialogTestId="goal-assist-sheet"
    >
      <PlayerNameGrid
        players={players}
        excludeId={scorer?.id}
        chosenId={chosenId}
        onPick={onPick}
        none={{ label: t('afterRecord.noAssist', 'No assist'), testId: 'goal-no-assist' }}
        testId="goal-assist-names"
      />
    </BottomSheet>
  );
}

const PickRow = ({ label, value, empty, onClick, testId }: { label: string; value?: string; empty: string; onClick: () => void; testId: string }) => (
  <button type="button" onClick={onClick} data-testid={testId} className={`${listRowStyle} w-full min-h-[4.25rem]! pr-4! py-2 text-left hover:bg-white/[0.04]`}>
    <span className="min-w-0 flex-1">
      <span className="block text-[0.8125rem] font-semibold text-ink-3">{label}</span>
      <span className={`block break-words text-[1.0625rem] font-semibold ${value ? 'text-ink' : 'text-ink-3'}`}>{value ?? empty}</span>
    </span>
    <HiChevronRight className="h-5 w-5 shrink-0 text-ink-3" aria-hidden="true" />
  </button>
);

interface EditGoalSheetProps {
  /** An opponent goal has only a time. */
  opponent: boolean;
  time: { value: string; onChange: (value: string) => void; error: boolean };
  scorerName?: string;
  assisterName?: string;
  /** Something is changed: a tap outside must not throw it away. */
  dirty: boolean;
  onPickScorer: () => void;
  onPickAssister: () => void;
  /** Omit when goals cannot be deleted here. */
  onDelete?: () => void;
  onSave: () => void;
  onClose: () => void;
}

/**
 * Edit one goal: its time, scorer and assister, or delete it. It comes back under the
 * finger that just picked a name, so every button ignores the rest of a double tap.
 */
export function EditGoalSheet({ opponent, time, scorerName, assisterName, dirty, onPickScorer, onPickAssister, onDelete, onSave, onClose }: EditGoalSheetProps) {
  const { t } = useTranslation();
  const keyboardInset = useKeyboardInset();
  const guard = useDoubleTapGuard();
  const close = () => guard(onClose);
  return (
    <BottomSheet
      {...SHEET}
      title={opponent ? t('goalsCard.opponentGoal', "Opponent's goal") : t('goalsCard.edit', 'Edit goal')}
      onClose={close}
      closeOnTapOutside={!dirty}
      keyboardInset={keyboardInset}
      dialogTestId="goal-edit-sheet"
      footer={
        <div className={dialogActionsStyle}>
          <button type="button" onClick={close} className={`${secondaryButtonStyle} min-h-12`}>{t('common.cancel', 'Cancel')}</button>
          <button type="button" onClick={() => guard(onSave)} data-testid="goal-save" className={`${primaryButtonStyle} min-h-12`}>{t('common.save', 'Save')}</button>
        </div>
      }
    >
      <div className={groupedListStyle}>
        <GoalTimeField {...time} className={`${listRowStyle} min-h-[4.25rem]! pr-3!`} />
        {!opponent && (
          <>
            <PickRow label={t('common.scorer', 'Scorer')} value={scorerName} empty={t('afterRecord.notKnown', 'Not known')} onClick={() => guard(onPickScorer)} testId="goal-pick-scorer" />
            <PickRow label={t('goalsCard.assister', 'Assister')} value={assisterName} empty={t('afterRecord.noAssist', 'No assist')} onClick={() => guard(onPickAssister)} testId="goal-pick-assister" />
          </>
        )}
      </div>
      {onDelete && (
        <button type="button" onClick={() => guard(onDelete)} data-testid="goal-delete" className={`${dangerButtonStyle} w-full`}>
          <HiOutlineTrash className="h-5 w-5" aria-hidden="true" />
          {t('goalsCard.delete', 'Delete goal')}
        </button>
      )}
    </BottomSheet>
  );
}
