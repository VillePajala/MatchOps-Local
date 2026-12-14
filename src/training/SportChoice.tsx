'use client';

import React from 'react';
import type { TFunction } from 'i18next';
import { chipSelectedStyle, chipStyle } from '@/styles/modalStyles';
import type { GameType } from '@/types/game';

/** The sports in the order the choice shows them (owner r18: "Jalkapallo | Futsal"). */
export const SPORTS: readonly GameType[] = ['soccer', 'futsal'];

/** A sport's name ("Jalkapallo" / "Futsal"). */
export const sportName = (t: TFunction, sport: GameType): string =>
  sport === 'futsal' ? t('training.sport.futsal', 'Futsal') : t('training.sport.soccer', 'Football');

/**
 * "Laji: Jalkapallo | Futsal" (owner r18, futsal in Treenit): two chips, the chosen one lit. Used on
 * the drill (DrillEditor) and the practice (SessionSettingsSheet); shown only to a coach with a futsal
 * team (useCoachSports), so a soccer-only coach never sees it.
 */
export default function SportChoice({
  t,
  value,
  onPick,
  labelledBy,
  testId,
}: {
  t: TFunction;
  value: GameType;
  onPick: (sport: GameType) => void;
  /** The id of the row's label ("Laji"). */
  labelledBy: string;
  testId: string;
}) {
  return (
    <div role="group" aria-labelledby={labelledBy} className="flex flex-shrink-0 gap-2" data-testid={testId}>
      {SPORTS.map((sport) => {
        const on = value === sport;
        return (
          <button
            key={sport}
            type="button"
            aria-pressed={on}
            onClick={() => onPick(sport)}
            className={`${on ? chipSelectedStyle : chipStyle} min-h-11!`}
            data-testid={`${testId}-${sport}`}
          >
            {sportName(t, sport)}
          </button>
        );
      })}
    </div>
  );
}
