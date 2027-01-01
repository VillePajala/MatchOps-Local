'use client';

/** How long a match is: one or two periods, and the minutes of one. */

import React, { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { labelStyle, segmentSelectedStyle, segmentStyle, segmentTrackStyle, selectStyle } from '@/styles/modalStyles';

const MINUTE_OPTIONS = [5, 8, 10, 12, 15, 20, 25, 30, 35, 40, 45];

export interface GameLength {
  numberOfPeriods: 1 | 2;
  periodMinutes: number;
}

const GameLengthFields: React.FC<{
  value: GameLength;
  onChange: (value: GameLength) => void;
  className?: string;
}> = ({ value, onChange, className = '' }) => {
  const { t } = useTranslation();
  const minutesId = useId();
  const { numberOfPeriods, periodMinutes } = value;
  return (
    <div className={`flex flex-wrap gap-x-3 gap-y-4 ${className}`}>
      <div className="min-w-0 flex-1 basis-40">
        <p className={labelStyle} id={`${minutesId}-periods`}>{t('firstPlan.periodsLabel', 'Periods')}</p>
        <div className={segmentTrackStyle} role="group" aria-labelledby={`${minutesId}-periods`}>
          {([1, 2] as const).map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={numberOfPeriods === n}
              onClick={() => onChange({ numberOfPeriods: n, periodMinutes })}
              className={numberOfPeriods === n ? segmentSelectedStyle : segmentStyle}
            >
              {n}
            </button>
          ))}
        </div>
      </div>
      <div className="min-w-0 flex-1 basis-32">
        <label htmlFor={minutesId} className={labelStyle}>{t('firstPlan.minutesLabel', 'Minutes per period')}</label>
        <select
          id={minutesId}
          value={periodMinutes}
          onChange={(e) => onChange({ numberOfPeriods, periodMinutes: Number(e.target.value) })}
          className={selectStyle}
        >
          {[...new Set([...MINUTE_OPTIONS, periodMinutes])]
            .sort((a, b) => a - b)
            .map((m) => (
              <option key={m} value={m}>
                {t('firstPlan.minutesOption', '{{m}} min', { m })}
              </option>
            ))}
        </select>
      </div>
    </div>
  );
};

export default GameLengthFields;
