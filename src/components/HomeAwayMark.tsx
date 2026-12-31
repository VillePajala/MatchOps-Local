import React from 'react';
import { useTranslation } from 'react-i18next';
import { gameSide } from '@/utils/gameResult';

/**
 * "Koti" / "Vieras" under a score in a row that names only the opponent.
 *
 * Every score reads home team first (`formatScore`), so such a row must say
 * which side was ours. A word, never the letter: "V" beside the result disc
 * would read as "Voitto". Nothing for a game on neutral ground.
 */
export default function HomeAwayMark({ homeOrAway }: { homeOrAway?: 'home' | 'away' | 'neutral' }) {
  const { t } = useTranslation();
  if (homeOrAway === 'neutral') return null;
  return (
    <span className="mt-0.5 block whitespace-nowrap text-right font-ui text-[10px] font-medium uppercase not-italic leading-3 tracking-[0.08em] text-ink-3" data-testid="home-away-mark">
      {gameSide(homeOrAway) === 'away' ? t('common.away', 'Away') : t('common.home', 'Home')}
    </span>
  );
}
