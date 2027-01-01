'use client';

import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Player } from '@/types';
import type { GameEvent } from '@/types/game';
import { formatTime } from '@/utils/time';
import BottomSheet from '@/components/BottomSheet';
import PlayerNameGrid from '@/components/PlayerNameGrid';
import { subtextStyle } from '@/styles/modalStyles';

interface QuickGoalSheetProps {
  /** The goal just logged by "Goal for us"; the sheet names its scorer and assister. */
  eventId: string;
  /** The live goal log. When the goal leaves it (Undo), the sheet closes. */
  gameEvents: GameEvent[];
  /** Every player in this game's squad (selectedPlayerIds) - not only the starters. */
  players: Player[];
  homeScore: number;
  awayScore: number;
  onUpdateGameEvent: (event: GameEvent) => void;
  onClose: () => void;
}

/**
 * Quick goal entry (onboarding v3, D16). The goal is already in the log when
 * this opens - the score moved on the first tap - so every step here is
 * optional: name the scorer, then the assister, or skip. Skipping leaves the
 * goal without a scorer (the goal form's "Unknown"), which counts for the team
 * and for no player. Goals are edited in the finish screen's Goals card.
 */
const QuickGoalSheet: React.FC<QuickGoalSheetProps> = ({
  eventId,
  gameEvents,
  players,
  homeScore,
  awayScore,
  onUpdateGameEvent,
  onClose,
}) => {
  const { t } = useTranslation();
  const [step, setStep] = useState<'scorer' | 'assister'>('scorer');

  const event = gameEvents.find((e) => e.id === eventId && e.type === 'goal');
  const choices = step === 'assister' && event?.scorerId
    ? players.filter((p) => p.id !== event.scorerId)
    : players;

  // Nothing to ask: the goal was undone, or the game has no squad to choose
  // from. The goal itself (when it is still there) stays as logged.
  const nothingToAsk = !event || choices.length === 0;
  useEffect(() => {
    if (nothingToAsk) onClose();
  }, [nothingToAsk, onClose]);
  if (nothingToAsk) return null;

  const pick = (playerId: string | undefined) => {
    if (!playerId) return onClose();
    if (step === 'scorer') {
      onUpdateGameEvent({ ...event, scorerId: playerId });
      // An assist needs someone other than the scorer to have made it.
      if (players.some((p) => p.id !== playerId)) setStep('assister');
      else onClose();
      return;
    }
    onUpdateGameEvent({ ...event, assisterId: playerId });
    onClose();
  };

  // "Who assisted?" names the scorer: a wrong tap on the first step shows before it is forgotten.
  const scorer = step === 'assister' ? players.find((p) => p.id === event.scorerId) : undefined;
  const title = step === 'scorer'
    ? t('goalQuick.who', 'Who scored?')
    : t('goalQuick.assistWho', 'Who assisted?');

  return (
    <BottomSheet
      title={title}
      eyebrow={
        <p className={`${subtextStyle} mb-1 break-words text-ink-2!`}>
          {scorer
            ? t('goalsCard.scorerLine', 'Scorer: {{name}}', { name: scorer.nickname?.trim() || scorer.name })
            : t('goalQuick.logged', 'Goal logged · {{time}} · {{score}}', {
                time: formatTime(event.time),
                score: `${homeScore}–${awayScore}`,
              })}
        </p>
      }
      onClose={onClose}
      layer="modal"
      phoneBack="host"
      noCloseToday
      trapFocus
      testId="quick-goal-backdrop"
      dialogTestId="quick-goal-sheet"
    >
      <PlayerNameGrid
        players={players}
        excludeId={step === 'assister' ? event.scorerId : undefined}
        onPick={pick}
        step={step}
        none={{
          label: t('goalQuick.skip', 'Skip'),
          testId: 'quick-goal-skip',
          note: step === 'scorer' ? t('goalQuick.nextAssist', 'Next: who assisted?') : undefined,
        }}
        testId="quick-goal-names"
      />
    </BottomSheet>
  );
};

export default QuickGoalSheet;
