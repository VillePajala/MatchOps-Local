'use client';

/**
 * The Player tab's first view: every player with their games, goals and
 * assists in the current filters. A tap opens the player's page. Players with
 * no games are listed too, so games played elsewhere can be added to them.
 */

import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { HiChevronRight, HiOutlineMagnifyingGlass, HiOutlineUsers } from 'react-icons/hi2';
import { EmptyCard } from '@/components/StateCards';
import { groupedListStyle, listRowStyle, searchInputStyle } from '@/styles/modalStyles';
import type { Player, PlayerStatRow } from '@/types';
import type { StatsNameStyle } from '@/types/settings';
import { matchesSearch, playerSearchFields } from '@/utils/listSearch';
import { statsPlayerName } from '@/utils/playerDisplayName';

interface PlayerStatsListProps {
  /** Everyone to list, already in the app's player order. */
  players: Player[];
  /** The players who have games in the current filters. */
  rows: PlayerStatRow[];
  query: string;
  onQueryChange: (query: string) => void;
  onPick: (player: Player) => void;
  nameStyle?: StatsNameStyle;
}

export function PlayerStatsList({ players, rows, query, onQueryChange, onPick, nameStyle }: PlayerStatsListProps) {
  const { t } = useTranslation();
  const rowById = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const shown = players.filter((p) => matchesSearch(query, playerSearchFields(p)));
  const searchLabel = t('playerStats.searchPlaceholder', 'Search players...');

  const line = (row: PlayerStatRow | undefined) => {
    if (!row) return t('startScreen.dashNoGames', 'No games');
    return [
      t('evidence.gamesCount', '{{count}} games', { count: row.gamesPlayed }),
      row.goals > 0 && t('evidence.goalsCount', '{{count}} goals', { count: row.goals }),
      row.assists > 0 && t('evidence.assistsCount', '{{count}} assists', { count: row.assists }),
    ].filter(Boolean).join(' · ');
  };

  if (players.length === 0) {
    return <EmptyCard icon={HiOutlineUsers} title={t('rosterSettingsModal.noPlayersYet', 'No players yet')} testId="player-stats-no-players" />;
  }

  return (
    <div className={groupedListStyle} data-testid="player-stats-list">
      <div className="relative px-3 pt-3.5 pb-3">
        <HiOutlineMagnifyingGlass aria-hidden="true" className="pointer-events-none absolute left-[26px] top-1/2 h-5 w-5 -translate-y-1/2 text-ink-3" />
        <input
          type="text"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder={searchLabel}
          aria-label={searchLabel}
          autoComplete="off"
          className={searchInputStyle}
        />
      </div>
      {shown.length === 0 ? (
        <EmptyCard
          plain
          quiet
          title={t('rosterSettingsModal.noSearchResults', 'No player matches "{{search}}".', { search: query.trim() })}
          action={{ label: t('common.clearSearch', 'Clear search'), onClick: () => onQueryChange('') }}
          testId="player-stats-no-match"
        />
      ) : (
        <ul>
          {shown.map((player) => (
            <li key={player.id} className="relative before:absolute before:top-0 before:left-[18px] before:right-0 before:h-px before:bg-hairline">
              <button
                type="button"
                onClick={() => onPick(player)}
                data-testid={`player-stats-row-${player.id}`}
                className={`${listRowStyle} w-full min-h-16 py-2.5 pr-4 text-left transition-colors hover:bg-white/[0.03] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action`}
              >
                <span className="min-w-0 flex-1">
                  <span className="block break-words font-semibold leading-tight text-ink">{statsPlayerName(player, nameStyle)}</span>
                  <span className="mt-1 block text-sm text-ink-2">{line(rowById.get(player.id))}</span>
                </span>
                <HiChevronRight className="h-5 w-5 shrink-0 text-ink-3" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
