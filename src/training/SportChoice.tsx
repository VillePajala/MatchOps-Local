'use client';

import React from 'react';
import type { TFunction } from 'i18next';
import { segmentSelectedStyle, segmentStyle, segmentTrackStyle } from '@/styles/modalStyles';
import type { GameType } from '@/types/game';

/** The sports in the order the choice shows them (owner r18: "Jalkapallo | Futsal"). */
export const SPORTS: readonly GameType[] = ['soccer', 'futsal'];

/** A sport's name ("Jalkapallo" / "Futsal"). */
export const sportName = (t: TFunction, sport: GameType): string =>
  sport === 'futsal' ? t('training.sport.futsal', 'Futsal') : t('training.sport.soccer', 'Football');

/**
 * "Laji: Jalkapallo | Futsal" (owner r18; r19: shown to every coach, the app's segmented control as
 * on the new game and the team): the chosen segment lifted. On the drill (DrillEditor) and the
 * practice (SessionSettingsSheet). With `all` (the library's and the picker's sport filter) a first
 * segment for every sport ("Kaikki"), the value `'all'`.
 */
export default function SportChoice<V extends GameType | 'all' = GameType>({
  t,
  value,
  onPick,
  labelledBy,
  label,
  all,
  testId,
  className = '',
}: {
  t: TFunction;
  value: V;
  onPick: (sport: V) => void;
  /** The id of the row's label ("Laji"); or `label`, the group's own name. */
  labelledBy?: string;
  label?: string;
  /** The name of a first "every sport" segment (filters only). */
  all?: string;
  testId: string;
  className?: string;
}) {
  const options = [...(all !== undefined ? (['all'] as V[]) : []), ...(SPORTS as readonly V[])];
  return (
    <div role="group" aria-labelledby={labelledBy} aria-label={labelledBy ? undefined : label} className={`${segmentTrackStyle} ${className}`} data-testid={testId}>
      {options.map((option) => {
        const on = value === option;
        return (
          <button
            key={option}
            type="button"
            aria-pressed={on}
            onClick={() => onPick(option)}
            className={on ? segmentSelectedStyle : segmentStyle}
            // Final review S11 (as r38 A4 on the Treenit tabs): with large text the names ran together
            // ("Jalkapallo Futsal"). The font stops growing at 3.9 % of the screen width and a name still
            // too long ends in "…", so each segment keeps its own room.
            style={{ fontSize: 'min(0.875rem, 3.9vw)', paddingInline: 6 }}
            data-testid={`${testId}-${option}`}
          >
            <span className="block truncate">{option === 'all' ? all : sportName(t, option as GameType)}</span>
          </button>
        );
      })}
    </div>
  );
}
