'use client';

import React, { useEffect, useState } from 'react';
import type { TFunction } from 'i18next';
import { HiOutlineChevronRight, HiOutlineClock } from 'react-icons/hi2';
import { formatSeconds } from './practiceCard';
import { ACTIVE_CLOCK_SLOT, useLiveActiveTime } from './liveActiveTime';
import { openPauseKind, pauseOverdue, waitingSince } from './activeTime';

type T = TFunction;

const mmss = (ms: number) => formatSeconds(Math.round(ms / 1000));

/** The time now, every second while `on`. */
export function useTick(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [on]);
  return now;
}

/** The Treenit > Tapahtumat row that opens the clock (picture 14); shows when a measurement runs. */
export default function ActiveClockRow({ t, onOpen }: { t: T; onOpen: () => void }) {
  const [live] = useLiveActiveTime(ACTIVE_CLOCK_SLOT);
  const now = useTick(!!live);
  const running = live ? mmss(now - live.startedAt) : null;
  // r36 T32: the paused state shows here too (the buzz needs the clock open; a phone in a pocket does not get it).
  const kind = live ? openPauseKind(live) : null;
  const since = live ? waitingSince(live) : null;
  const pausedFor = since !== null ? mmss(now - since) : null;
  const late = pauseOverdue(live, now);
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="active-clock-row"
      data-live={live ? 'true' : undefined}
      className="relative flex w-full items-stretch gap-3.5 rounded-[22px] pl-4 text-left ring-2 ring-action/70 transition-colors hover:bg-white/[0.04] active:bg-white/[0.06] focus:outline-none focus-visible:ring-action"
    >
      <HiOutlineClock className="h-[22px] w-[22px] flex-shrink-0 self-center text-action" aria-hidden="true" />
      <span className="flex min-h-14 min-w-0 flex-1 items-center gap-3 py-2.5 pr-4">
        <span className="min-w-0 flex-1">
          <span className="block break-words text-base font-semibold leading-snug text-ink">{t('training.activeTime.open', 'Measure active time')}</span>
          <span className={`block break-words text-[13px] leading-tight ${late ? 'font-semibold text-action' : pausedFor ? 'text-sky-300' : 'text-ink-3'}`} data-testid="active-clock-row-state" data-paused={pausedFor ? 'true' : undefined}>
            {pausedFor
              ? kind === 'wait'
                ? late
                  ? t('training.activeTime.openWaitingLate', 'Measuring · still waiting to start {{time}}', { time: pausedFor })
                  : t('training.activeTime.openWaiting', 'Measuring · waiting to start {{time}}', { time: pausedFor })
                : late
                  ? t('training.activeTime.openPausedLate', 'Measuring still paused · {{time}}', { time: pausedFor })
                  : t('training.activeTime.openPaused', 'Measuring paused · {{time}}', { time: pausedFor })
              : running
                ? t('training.activeTime.openRunning', 'Measuring · {{time}}', { time: running })
                : t('training.activeTime.openSub', 'See how much of the practice the drills are really running.')}
          </span>
        </span>
        <HiOutlineChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3" aria-hidden="true" />
      </span>
    </button>
  );
}

