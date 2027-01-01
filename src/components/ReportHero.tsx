'use client';

/**
 * The card at the top of a shared report: what the text is about, at a glance.
 * Three kinds for the one share view (GameRecapModal): a match, a plan's or a
 * competition's games, and a player. It is not part of the message - only the
 * text under it is copied.
 */

import React from 'react';
import { useTranslation } from 'react-i18next';
import { formatRecapDate } from '@/utils/gameRecap';
import { formatScore, resolveGameResult, withGameSide, RESULT_CLASSES, type ResolvableGame } from '@/utils/gameResult';

const numeralStyle = 'font-display font-extrabold italic tabular-nums';
const nameStyle = 'font-display text-2xl font-bold leading-tight break-words hyphens-auto';
const lineStyle = 'text-[0.875rem] leading-snug text-ink-2';

const Card = ({ tone = 'quiet', children }: { tone?: 'win' | 'loss' | 'quiet'; children: React.ReactNode }) => (
  <div className={`s1-hero s1-hero-${tone} shrink-0 px-[18px] pt-4 pb-3.5 font-ui text-ink`} data-testid="report-hero">
    {children}
  </div>
);

export interface ScoreHeroGame extends ResolvableGame {
  teamName: string;
  opponentName: string;
  gameDate: string;
  gameLocation?: string;
}

/** One match: home team, score, away team, then the date and the place. */
export function ScoreHero({ game: stored }: { game: ScoreHeroGame }) {
  const game = withGameSide(stored);
  const result = resolveGameResult(game);
  const home = game.homeOrAway === 'home';
  const score = formatScore(home ? game.homeScore : game.awayScore, home ? game.awayScore : game.homeScore, game.homeOrAway);
  const team = 'min-w-0 break-words hyphens-auto font-display text-[clamp(16px,5vw,20px)] font-bold leading-[1.05]';
  return (
    <Card tone={result === 'W' ? 'win' : result === 'L' ? 'loss' : 'quiet'}>
      <div className="grid grid-cols-[minmax(min-content,1fr)_auto_minmax(min-content,1fr)] items-center gap-1.5">
        <span className={team}>{home ? game.teamName : game.opponentName}</span>
        <span
          className={`${numeralStyle} whitespace-nowrap pl-0.5 pr-2 leading-[0.95] ${score.length > 4 ? 'text-[40px]' : 'text-[clamp(40px,14vw,54px)]'} ${result === 'D' ? 's1-numeral' : RESULT_CLASSES[result].numeral}`}
        >
          {score}
        </span>
        <span className={`${team} text-right`}>{home ? game.opponentName : game.teamName}</span>
      </div>
      <p className={`mt-2 text-center ${lineStyle}`}>
        {[formatRecapDate(game.gameDate), game.gameLocation?.trim()].filter(Boolean).join(' · ')}
      </p>
    </Card>
  );
}

/** A plan's day, a tournament or a league: its name and the record. */
export function CompetitionHero({ name, line, record }: {
  name: string;
  /** "MePa · Keskuskenttä". */
  line?: string;
  /** Omit while no game is played. */
  record?: { wins: number; draws: number; losses: number };
}) {
  const { t } = useTranslation();
  return (
    <Card>
      <p className={nameStyle}>{name}</p>
      {(line || record) && (
        <div className="mt-1 flex flex-wrap items-end justify-between gap-x-3">
          <p className={`min-w-0 pb-0.5 ${lineStyle}`}>{line}</p>
          {record && (
            <span className="flex items-baseline gap-2" data-testid="report-hero-record">
              <span className={`${numeralStyle} text-[34px] leading-none`}>
                <span className="text-win">{record.wins}</span>–<span>{record.draws}</span>–<span className="text-loss">{record.losses}</span>
              </span>
              <span className="text-[0.8125rem] font-semibold text-ink-3">
                {[t('export.winShort', 'W'), t('export.tieShort', 'D'), t('export.lossShort', 'L')].join('–')}
              </span>
            </span>
          )}
        </div>
      )}
    </Card>
  );
}

/** One player over a period: games, goals and assists. */
export function PlayerHero({ name, period, games, goals, assists }: {
  name: string;
  period: string;
  games: number;
  goals: number;
  assists: number;
}) {
  const { t } = useTranslation();
  const stats: Array<[number, string]> = [
    [games, t('playerStats.gamesPlayed', 'Games Played')],
    [goals, t('playerStats.goals', 'Goals')],
    [assists, t('playerStats.assists', 'Assists')],
  ];
  return (
    <Card>
      <p className={nameStyle}>{name}</p>
      <p className={lineStyle}>{period}</p>
      <div className="mt-2.5 grid grid-cols-3 border-t border-hairline pt-2.5">
        {stats.map(([value, label]) => (
          <div key={label} className="min-w-0">
            <span className={`s1-numeral ${numeralStyle} pr-1 text-[34px] leading-none`}>{value}</span>
            <span className="block break-words text-[0.8125rem] font-semibold text-ink-3">{label}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}
