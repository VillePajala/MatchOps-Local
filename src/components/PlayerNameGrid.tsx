'use client';

import React, { useMemo } from 'react';
import type { Player } from '@/types';
import { useDoubleTapGuard } from '@/hooks/useDoubleTapGuard';
import { playerShortNames, sortPlayersByLastName } from '@/utils/gamePlayerList';
import { subtextStyle } from '@/styles/modalStyles';

const nameButtonBase =
  'min-h-12 px-1 py-1.5 flex items-center justify-center text-center rounded-2xl font-ui text-[0.9375rem] font-semibold leading-tight active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-action';

interface PlayerNameGridProps {
  /** The squad; shown in the app's one player order (last name). */
  players: readonly Player[];
  /** `undefined` = the quiet button under the names (`none`). */
  onPick: (playerId: string | undefined) => void;
  /** The quiet button under the names: "Not known", "No assist", "Skip". */
  none: { label: string; testId: string; note?: string };
  /** What is asked, when one grid stays on screen for several questions. */
  step?: string;
  /** Left out of the grid: the scorer, when the question is who assisted. */
  excludeId?: string;
  /** Drawn as the current choice. */
  chosenId?: string;
  testId?: string;
}

/**
 * The squad as large name buttons: one tap picks the child. The same grid
 * answers "who scored" and "who assisted" at the clock and on the finish
 * screen. The label is the name on the pitch disc (two who share it get their
 * last name's initial); screen readers hear the full name. Columns fit the
 * width and the text size: three on a phone, two when the text is large.
 *
 * A double tap must not answer the next question too (useDoubleTapGuard).
 */
export default function PlayerNameGrid({ players, onPick, none, step, excludeId, chosenId, testId }: PlayerNameGridProps) {
  const ordered = useMemo(() => sortPlayersByLastName(players), [players]);
  const shortNames = useMemo(() => playerShortNames(players), [players]);
  const guard = useDoubleTapGuard(step);
  const pick = (playerId: string | undefined) => guard(() => onPick(playerId));
  return (
    <>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(6.25rem,100%),1fr))] gap-2" data-testid={testId}>
        {ordered.filter((p) => p.id !== excludeId).map((player) => (
          <button
            key={player.id}
            type="button"
            onClick={() => pick(player.id)}
            aria-label={player.name}
            aria-pressed={chosenId === undefined ? undefined : player.id === chosenId}
            className={`${nameButtonBase} ${player.id === chosenId ? 'bg-action text-on-action' : 's1-ghost text-ink hover:bg-white/[0.07]'}`}
          >
            <span className="line-clamp-2 break-words min-w-0">
              {player.nickname?.trim() ? shortNames.get(player.id) : player.name}
            </span>
          </button>
        ))}
      </div>
      <div>
        <button
          type="button"
          onClick={() => pick(undefined)}
          data-testid={none.testId}
          className={`${nameButtonBase} s1-ghost w-full text-ink-2 hover:bg-white/[0.07]`}
        >
          {none.label}
        </button>
        {none.note && <p className={`${subtextStyle} mt-2 text-center`}>{none.note}</p>}
      </div>
    </>
  );
}
