'use client';

import React from 'react';
import type { TFunction } from 'i18next';
import { setMinutes, setName, setRoundsLine, type RastiSection } from './rasti';
import type { TrainingBlock } from './types';

/**
 * One rasti set as ONE group (r35 rule 19, T21): a 4 px orange (action) left
 * edge and a two-line header - "Rastit · 13:30–14:00" (no start time: "Rastit ·
 * 30 min") and "3 kierrosta × 10 min · ryhmät kiertävät" - over the rastit,
 * which show "Rasti N" with the drill's name and picture and no clock times or
 * minutes of their own. Used by the planned card and the held card's plan.
 */
export default function RastiSetGroup({
  t,
  blocks,
  section,
  startClock,
  endClock,
  currentRound = null,
  children,
  className = '',
}: {
  t: TFunction;
  blocks: readonly TrainingBlock[];
  section: RastiSection;
  /** The set's span on the clock ("13:30" / "14:00"), when the practice has a start time. */
  startClock?: string | null;
  endClock?: string | null;
  /** The timer or the clock is inside the set: the group is highlighted with "Kierros k / n". */
  currentRound?: number | null;
  children: React.ReactNode;
  className?: string;
}) {
  const rounds = section.last - section.first + 1;
  const when = startClock && endClock ? `${startClock}–${endClock}` : t('training.drills.minutesShort', '{{n}} min', { n: setMinutes(blocks, section) });
  const current = currentRound !== null;
  return (
    <li
      className={`drill-card relative flex flex-col gap-2 overflow-hidden border-l-4 border-action py-3 pr-3 pl-3.5 ${current ? 'bg-surface-2 ring-2 ring-action' : 'bg-action/[0.06]'} ${className}`}
      aria-current={current ? 'step' : undefined}
      data-testid="rasti-group"
      data-current={current ? 'true' : undefined}
    >
      <div className="flex flex-col gap-0.5">
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 font-display text-[18px] font-extrabold leading-tight text-ink" data-testid="rasti-group-title">
            {`${setName(t, blocks, section.id)} · ${when}`}
          </span>
          {current && (
            <span className="flex-shrink-0 rounded-full bg-action px-2 py-0.5 text-[12px] font-bold uppercase tracking-wide text-on-action" data-testid="rasti-group-round">
              {t('training.rasti.roundOfShort', 'Round {{k}} / {{n}}', { k: currentRound, n: rounds })}
            </span>
          )}
        </span>
        <span className="text-[14px] font-semibold text-ink-2" data-testid="rasti-group-rounds">
          {setRoundsLine(t, blocks, section)}
        </span>
      </div>
      <ol className="flex flex-col gap-2">{children}</ol>
    </li>
  );
}
