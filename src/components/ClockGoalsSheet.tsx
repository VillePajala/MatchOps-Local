'use client';

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import BottomSheet from '@/components/BottomSheet';
import { useStatsNameStyle } from '@/hooks/useStatsNameStyle';
import { GoalsCard, type GoalsCardProps } from '@/components/GameStatsModal/components/GoalsCard';

type ClockGoalsSheetProps = Omit<GoalsCardProps, 'id' | 'inSheet' | 'nameStyle' | 'onBusyChange'> & { onClose: () => void };

/**
 * The goals of the match, opened from the score on the clock: a wrong scorer is corrected during
 * play. It is the same list as in "Finish this game"; new goals come from the clock's own buttons.
 */
export default function ClockGoalsSheet({ onClose, ...goals }: ClockGoalsSheetProps) {
  const { t } = useTranslation();
  const nameStyle = useStatsNameStyle();
  /** A goal is being edited (or the score question is open) over this sheet: it owns Escape. */
  const [busy, setBusy] = useState(false);
  return (
    <BottomSheet
      title={t('afterRecord.goalsTitle', 'Goals')}
      onClose={onClose}
      layer="modal"
      phoneBack="host"
      closeOnEscape={!busy}
      trapFocus={!busy}
      initialFocus="sheet"
      returnFocus
      testId="clock-goals-backdrop"
      dialogTestId="clock-goals-sheet"
    >
      <GoalsCard {...goals} inSheet nameStyle={nameStyle} onBusyChange={setBusy} />
    </BottomSheet>
  );
}
