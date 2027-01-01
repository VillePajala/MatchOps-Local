'use client';

/**
 * Kick-off time (optional) and home / away on one row: the two facts a coach
 * knows with the day of a match. Shared by "Milloin seuraava peli?" and the
 * plan screen's date line, so both ask them the same way.
 */

import React, { useId } from 'react';
import { useTranslation } from 'react-i18next';
import TimeInput from '@/components/TimeInput';
import { labelStyle, segmentSelectedStyle, segmentStyle, segmentTrackStyle } from '@/styles/modalStyles';
import type { GameSide } from '@/utils/gameResult';

export interface KickoffAndSideFieldsProps {
  /** "HH:MM" or '' for no time yet. */
  gameTime: string;
  onGameTimeChange: (value: string) => void;
  homeOrAway: GameSide;
  onHomeOrAwayChange: (side: GameSide) => void;
  className?: string;
}

const KickoffAndSideFields: React.FC<KickoffAndSideFieldsProps> = ({
  gameTime,
  onGameTimeChange,
  homeOrAway,
  onHomeOrAwayChange,
  className = '',
}) => {
  const { t } = useTranslation();
  const id = useId();
  const sides: [GameSide, string][] = [
    ['home', t('common.home', 'Home')],
    ['away', t('common.away', 'Away')],
  ];
  return (
    // Side by side when there is room, measured in rem: with large text they stack.
    <div className={`@container ${className}`}>
    <div className="grid grid-cols-1 items-end gap-3 @min-[18rem]:grid-cols-2">
      <div className="min-w-0">
        <label htmlFor={`${id}-time`} className={labelStyle}>
          {t('nextGameStep.timeLabel', 'Kick-off time')}{' '}
          <span className="font-normal text-ink-3">{t('nextGameStep.optional', 'optional')}</span>
        </label>
        <TimeInput id={`${id}-time`} value={gameTime} onChange={onGameTimeChange} />
      </div>
      <div className="min-w-0">
        <p id={`${id}-side`} className={labelStyle}>
          {t('nextGameStep.sideLabel', 'Home or away')}
        </p>
        <div role="group" aria-labelledby={`${id}-side`} className={segmentTrackStyle}>
          {sides.map(([side, label]) => (
            <button
              key={side}
              type="button"
              data-testid={`match-side-${side}`}
              aria-pressed={homeOrAway === side}
              onClick={() => onHomeOrAwayChange(side)}
              className={homeOrAway === side ? segmentSelectedStyle : segmentStyle}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </div>
    </div>
  );
};

export default KickoffAndSideFields;
