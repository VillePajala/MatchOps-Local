'use client';

import React, { useEffect, useState } from 'react';
import type { TFunction } from 'i18next';
import type { HomeResumeGame } from '@/utils/homeSummary';
import { formatTime } from '@/utils/time';
import { readTimerAnchor } from '@/utils/timerAnchor';

/** "1. jakso · 09:00": where a match under way (or left unfinished) stands. */
export const periodClock = (game: Pick<HomeResumeGame, 'currentPeriod' | 'timeElapsedSeconds'>, t: TFunction): string =>
  t('basicHome.periodClock', 'Period {{period}} · {{time}}', {
    period: game.currentPeriod && game.currentPeriod > 0 ? game.currentPeriod : 1,
    time: formatTime(game.timeElapsedSeconds ?? 0),
  });

type ClockGame = Pick<HomeResumeGame, 'id' | 'currentPeriod' | 'timeElapsedSeconds' | 'periodEndSeconds'>;

/**
 * Where the match clock stands now. A running clock keeps its anchor while the
 * match is not open, and opening the match continues from it; a paused one has
 * none, so its saved time stands. Same rule as the match's own load: never
 * behind the saved time, never past the end of the period (an old match may
 * lack what that is counted from: NaN, no limit).
 */
const clockSeconds = (game: ClockGame): number => {
  const saved = game.timeElapsedSeconds ?? 0;
  const anchor = readTimerAnchor(game.id);
  if (!anchor) return saved;
  const running = anchor.elapsedSeconds + Math.max(0, (Date.now() - anchor.wallClockMs) / 1000);
  return Math.floor(Math.max(saved, Math.min(running, game.periodEndSeconds || Infinity)));
};

/** "1. jakso · 09:00" on Home's card of a match under way, running when its clock runs. */
export default function RunningPeriodClock({ game, t }: { game: ClockGame; t: TFunction }) {
  const [seconds, setSeconds] = useState(() => clockSeconds(game));
  useEffect(() => {
    const update = () => setSeconds(clockSeconds(game));
    update();
    // Four looks a second so that no second is skipped; it draws only when the second changes.
    const timer = setInterval(update, 250);
    return () => clearInterval(timer);
  }, [game]);
  return <span className="tabular-nums" data-testid="home-period-clock">{periodClock({ ...game, timeElapsedSeconds: seconds }, t)}</span>;
}
