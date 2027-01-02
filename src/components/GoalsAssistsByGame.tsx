'use client';

/**
 * A player's goals and assists game by game: goals in one row of bars, assists
 * in a row of their own under it, the same games in the same order (oldest
 * first). They are never stacked, so a game with both shows both (owner,
 * 2027-01-02). Both rows share one scale. A long season scrolls sideways and
 * opens at the newest games.
 */

import React, { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { cardHeadingStyle, cardStyle } from '@/styles/modalStyles';
import { formatAppDate } from '@/utils/localeFormat';
import type { GameStats } from '@/utils/playerStats';

/** One goal never fills the whole height: the scale starts at three. */
const MIN_SCALE = 3;

const GoalsAssistsByGame: React.FC<{ games: Pick<GameStats, 'gameId' | 'date' | 'goals' | 'assists'>[] }> = ({ games }) => {
  const { t } = useTranslation();
  const scrollRef = useRef<HTMLDivElement>(null);
  const oldestFirst = useMemo(() => [...games].reverse(), [games]);

  // Only when the games change: a recount must not pull the coach back from older games.
  const gamesKey = `${games.length}:${games[0]?.gameId ?? ''}`;
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [gamesKey]);

  // Nothing to draw without a goal or an assist; the totals above already say 0.
  if (!games.some((g) => g.goals > 0 || g.assists > 0)) return null;

  const scale = Math.max(MIN_SCALE, ...games.flatMap((g) => [g.goals, g.assists]));
  const title = t('playerStats.byGame', 'Goals and assists by game');
  const rows = [
    { key: 'goals' as const, label: t('playerStats.goals', 'Goals'), bar: 'bg-ink' },
    { key: 'assists' as const, label: t('playerStats.assists', 'Assists'), bar: 'bg-ink-3' },
  ];
  const summary = rows.map((r) => `${r.label} ${games.reduce((sum, g) => sum + g[r.key], 0)}`).join(', ');
  const first = oldestFirst[0];
  const last = oldestFirst[oldestFirst.length - 1];

  return (
    <div className={`${cardStyle} px-[18px]!`} data-testid="goals-assists-by-game">
      <h3 className={`${cardHeadingStyle} mb-3`}>{title}</h3>
      {/* A picture for the eye; the list of games below holds the same numbers in words. */}
      <div ref={scrollRef} className="overflow-x-auto" role="img" aria-label={`${title}: ${summary}`}>
        <div className="w-max min-w-full">
          {rows.map((row) => (
            <div key={row.key} className="mb-3" data-testid={`by-game-${row.key}`}>
              <p className="sticky left-0 w-max text-sm text-ink-2">{row.label}</p>
              <div className="flex items-end gap-1 border-b border-hairline">
                {oldestFirst.map((g) => {
                  const value = Math.max(0, g[row.key]);
                  return (
                    <span key={g.gameId} className="flex h-[4.5rem] min-w-3.5 flex-1 flex-col items-center justify-end" data-testid="by-game-bar" data-value={value}>
                      {value > 0 ? (
                        <>
                          <span className="text-xs font-semibold leading-4 tabular-nums text-ink-2">{value}</span>
                          <span className={`w-full max-w-8 shrink-0 rounded-t-[4px] ${row.bar}`} style={{ height: `${(value / scale) * 70}%` }} />
                        </>
                      ) : (
                        // The game was played: a low mark, so both rows show every game.
                        <span className="h-[3px] w-full max-w-8 shrink-0 rounded-t-[3px] bg-white/15" />
                      )}
                    </span>
                  );
                })}
              </div>
            </div>
          ))}
          <div className="flex justify-between gap-4 text-xs text-ink-3">
            <span>{formatAppDate(first.date)}</span>
            {last !== first && <span>{formatAppDate(last.date)}</span>}
          </div>
        </div>
      </div>
    </div>
  );
};

export default GoalsAssistsByGame;
