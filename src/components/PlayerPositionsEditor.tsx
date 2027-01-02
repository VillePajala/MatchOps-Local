'use client';

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiChevronDown } from 'react-icons/hi';
import type { TranslationKey } from '@/i18n-types';
import type { Player } from '@/types';
import type { GameType } from '@/types/game';
import { labelStyle, segmentTrackStyle, segmentStyle, segmentSelectedStyle } from '@/styles/modalStyles';
import {
  orderPositionIds,
  inferFormat,
  POSITION_FORMATS,
  POSITION_CATEGORY,
  SOCCER_FORMATS,
  positionAbbrevKey,
  positionLabelKey,
  positionsForSport,
  type PositionFormat,
  type PositionCategory,
} from '@/config/positions';

interface PlayerPositionsEditorProps {
  players: Player[];
  value: Record<string, string[]>;
  onChange: (next: Record<string, string[]>) => void;
  gameType?: GameType;
  /**
   * One player's own form (the external game, T34): no name row and no format
   * selector - the chips are open and follow the sport (futsal: its four;
   * football: the full set, as the game's size is not known).
   */
  single?: boolean;
}

// One selected treatment for every chip (r36 owner review: a grey MV, a teal Laita and outlined
// others read as three different states). Selected: a light fill, a white ring and a check;
// idle: a quiet outline. The pitch line is an accent only: a small dot in the line's colour
// (the keeper's neutral white is the "inverse" identity its disc has on the pitch). `pill` is the
// small collapsed-summary tag.
const CAT_STYLE: Record<PositionCategory, { dot: string; pill: string }> = {
  gk:  { dot: 'bg-slate-200', pill: 'bg-white/15 text-slate-100' },
  def: { dot: 'bg-sky-400',   pill: 'bg-sky-400/20 text-sky-200' },
  mid: { dot: 'bg-teal-400',  pill: 'bg-teal-400/20 text-teal-200' },
  att: { dot: 'bg-rose-400',  pill: 'bg-rose-400/20 text-rose-200' },
};

// Shared button chrome matching GameSettings segmented controls.
const CHIP_BASE = 'relative after:absolute after:inset-x-0 after:-inset-y-1 after:content-[""] inline-flex min-h-9 items-center gap-[5px] px-[10px] rounded-full text-[13px] font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-action focus-visible:ring-offset-2 focus-visible:ring-offset-carbon';
const CHIP_SEL = 'bg-white/[0.16] text-white shadow-[inset_0_0_0_2px_rgb(255_255_255/0.85)]';
const CHIP_IDLE = 'bg-white/[0.04] text-ink-2 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.14)] hover:bg-white/[0.08]';

/** A position chip's inside: the line's dot, the code, and a check when selected. */
const chipInner = (id: string, text: string, sel: boolean) => (
  <>
    <span aria-hidden="true" className={`h-1.5 w-1.5 flex-none rounded-full ${catStyle(id).dot}`} />
    <span>{text}</span>
    {sel && (
      <svg aria-hidden="true" viewBox="0 0 12 12" className="h-3 w-3 flex-none" data-testid="position-chip-check">
        <path d="M2.5 6.2 5 8.6l4.5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )}
  </>
);

const catStyle = (id: string) => CAT_STYLE[(POSITION_CATEGORY[id] ?? 'mid') as PositionCategory];

/**
 * Post-game line-up editor. Each squad player is a collapsible row (tap the name
 * to open); positions are colour-coded chips grouped by the pitch line. The
 * palette is scoped to the match format, and the coach can widen it with the
 * format selector (11v11 = the full set) - assigned positions always stay
 * visible even if the current format would hide them.
 */
const PlayerPositionsEditor: React.FC<PlayerPositionsEditorProps> = ({ players, value, onChange, gameType, single = false }) => {
  const { t } = useTranslation();
  const isFutsal = gameType === 'futsal';
  const [format, setFormat] = useState<PositionFormat>(() => inferFormat(gameType, players.length));
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const formatIds = POSITION_FORMATS[format];
  // Options end with `all` (every position) so no automatic scoping can lock the
  // coach out of a position they want.
  const formatOptions: PositionFormat[] = isFutsal ? ['futsal', 'all'] : [...SOCCER_FORMATS, 'all'];
  const formatButtonLabel = (f: PositionFormat) =>
    f === 'all' ? t('gameSettingsModal.lineupFormatAll', 'All')
    : f === 'futsal' ? 'Futsal'
    : f;

  const toggle = (playerId: string, positionId: string) => {
    const current = value[playerId] ?? [];
    const next = current.includes(positionId)
      ? current.filter(id => id !== positionId)
      : orderPositionIds([...current, positionId]);
    const nextMap = { ...value };
    if (next.length) nextMap[playerId] = next;
    else delete nextMap[playerId];
    onChange(nextMap);
  };

  const toggleExpand = (playerId: string) => setExpanded(prev => {
    const n = new Set(prev);
    if (n.has(playerId)) n.delete(playerId); else n.add(playerId);
    return n;
  });

  // Sport-aware: futsal's keeper reads MV in Finnish, football's stays GK (T35).
  const abbrev = (id: string) => { const k = positionAbbrevKey(id, gameType); return t(k.key as TranslationKey, k.fallback); };
  const fullLabel = (id: string) => { const k = positionLabelKey(id, gameType); return t(k.key as TranslationKey, k.fallback); };

  if (players.length === 0) {
    return (
      <p className="font-ui text-sm text-ink-3">
        {t('gameSettingsModal.lineupNoPlayers', 'Select players for this game to assign positions.')}
      </p>
    );
  }

  if (single) {
    const player = players[0];
    const assigned = value[player.id] ?? [];
    const chipIds = orderPositionIds([...new Set([...positionsForSport(gameType).map(p => p.id), ...assigned])]);
    return (
      <div className="flex flex-wrap gap-1.5 font-ui" role="group" aria-label={t('playerStats.positionsLabel', 'Positions played')} data-testid="player-positions-chips">
        {chipIds.map(id => {
          const sel = assigned.includes(id);
          return (
            <button
              key={id}
              type="button"
              aria-pressed={sel}
              title={fullLabel(id)}
              onClick={() => toggle(player.id, id)}
              className={`${CHIP_BASE} ${sel ? CHIP_SEL : CHIP_IDLE}`}
            >
              {chipInner(id, abbrev(id), sel)}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="space-y-3 font-ui">
      {/* Format selector - scopes the palette; `All` is the manual override. */}
      <div>
        <label className={labelStyle}>{t('gameSettingsModal.lineupFormat', 'Format')}</label>
        <div className={segmentTrackStyle}>
          {formatOptions.map(f => (
            <button
              key={f}
              type="button"
              aria-pressed={format === f}
              onClick={() => setFormat(f)}
              className={format === f ? segmentSelectedStyle : segmentStyle}
            >
              {formatButtonLabel(f)}
            </button>
          ))}
        </div>
      </div>

      {/* One hairline grouped list: the rows sit on the surrounding card,
          split by inset hairlines - no box per player. */}
      <div data-testid="player-positions-list">
        {players.map(player => {
          const assigned = value[player.id] ?? [];
          const isOpen = expanded.has(player.id);
          const chipIds = orderPositionIds([...new Set([...formatIds, ...assigned])]);
          const name = player.nickname?.trim() || player.name;
          return (
            <div
              key={player.id}
              className="relative before:absolute before:top-0 before:left-0 before:right-0 before:h-px before:bg-hairline first:before:hidden"
            >
              <button
                type="button"
                onClick={() => toggleExpand(player.id)}
                aria-expanded={isOpen}
                className="w-full min-h-12 flex items-center justify-between gap-2 px-1 py-2 text-left rounded-[14px] transition-colors hover:bg-white/[0.03] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action"
              >
                <span className="text-[15px] font-medium text-ink truncate shrink-0">{name}</span>
                <span className="flex items-center gap-2 min-w-0">
                  {assigned.length === 0 ? (
                    <span className="text-[13px] text-ink-3">{t('gameSettingsModal.lineupAddPositions', 'Add positions')}</span>
                  ) : (
                    <span className="flex flex-wrap gap-1 justify-end">
                      {orderPositionIds(assigned).map(id => (
                        <span key={id} className={`px-1.5 py-0.5 rounded-md text-xs font-semibold ${catStyle(id).pill}`}>
                          {abbrev(id)}
                        </span>
                      ))}
                    </span>
                  )}
                  <HiChevronDown className={`shrink-0 text-ink-3 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                </span>
              </button>

              {isOpen && (
                <div className="px-1 pb-3 flex flex-wrap gap-1.5" role="group">
                  {chipIds.map(id => {
                    const sel = assigned.includes(id);
                    const label = fullLabel(id);
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={sel}
                        title={label}
                        onClick={() => toggle(player.id, id)}
                        className={`${CHIP_BASE} ${sel ? CHIP_SEL : CHIP_IDLE}`}
                      >
                        {chipInner(id, abbrev(id), sel)}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default PlayerPositionsEditor;
