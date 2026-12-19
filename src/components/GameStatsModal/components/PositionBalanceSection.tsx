import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Player } from '@/types';
import type { TranslationKey } from '@/i18n-types';
import { LINES, computePositionDiversity } from '@/utils/positionDiversity';
import { positionIdsForGame, type PositionSourceGame } from '@/utils/playtimePlanner/dayReport';
import { POSITION_IDS, positionAbbrevKey, positionSportOf, type PositionCategory } from '@/config/positions';
import { segmentTrackStyle, segmentStyle, segmentSelectedStyle } from '@/styles/modalStyles';
import { statsPlayerName } from '@/utils/playerDisplayName';
import type { StatsNameStyle } from '@/types/settings';

interface PositionBalanceSectionProps {
  /**
   * The games in the current stats scope. Positions come from the same source
   * as the competition report: recorded positions, else the starting pitch
   * position (positionIdsForGame).
   */
  games: PositionSourceGame[];
  /** Roster for resolving player names. */
  players: Player[];
  /** Settings -> Player names in statistics (default 'full'). */
  nameStyle?: StatsNameStyle;
}

type Mode = 'lines' | 'positions';

/** Below this share of games carrying positions, the data is too thin to trust. */
const LOW_COVERAGE = 0.5;

// Full-width segmented toggle, matching the sport/gender toggles in the app.
const toggleBtn = (active: boolean) => (active ? segmentSelectedStyle : segmentStyle);

/**
 * Position balance: a players x lines (or positions) table for the current
 * competition scope. A row shows one player's spread across the pitch lines;
 * narrow-scope players (stuck in one line) are called out by an amber name. A
 * caption reports in how many games positions were actually recorded, and the
 * table is greyed when that coverage is thin. Descriptive, compare-to-self.
 */
export const PositionBalanceSection: React.FC<PositionBalanceSectionProps> = ({ games, players, nameStyle = 'full' }) => {
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>('lines');

  // Same position source as the competition report, so the two never disagree
  // (a game with no recorded positions still counts its starting positions).
  const diversity = useMemo(
    () => computePositionDiversity(games.map(g => ({ playerPositions: positionIdsForGame(g) }))),
    [games],
  );

  const nameById = useMemo(
    () => new Map(players.map(p => [p.id, statsPlayerName(p, nameStyle)])),
    [players, nameStyle],
  );
  const nameOf = (id: string) => nameById.get(id) ?? id;

  // Narrow players first, then the most concentrated, then by name - so the
  // players worth broadening surface at the top.
  const rows = useMemo(
    () =>
      [...diversity.players].sort((a, b) => {
        if (a.narrow !== b.narrow) return a.narrow ? -1 : 1;
        if (a.distinctLines !== b.distinctLines) return a.distinctLines - b.distinctLines;
        return (nameById.get(a.playerId) ?? a.playerId).localeCompare(nameById.get(b.playerId) ?? b.playerId);
      }),
    [diversity, nameById],
  );

  // In "positions" mode, only show positions that were actually played, in
  // back-to-front config order.
  const positionCols = useMemo(() => {
    const seen = new Set<string>();
    diversity.players.forEach(p => Object.keys(p.byPosition).forEach(id => seen.add(id)));
    return POSITION_IDS.filter(id => seen.has(id));
  }, [diversity]);

  const title = t('gameStatsModal.positionBalance.title', 'Position balance');

  if (diversity.totalGames === 0 || rows.length === 0) {
    return (
      <section className="s1-list p-4 font-ui">
        <h3 className="text-base font-semibold text-ink mb-2">{title}</h3>
        <p className="text-sm text-ink-3">
          {t('gameStatsModal.positionBalance.empty', 'No positions recorded yet for this selection.')}
        </p>
      </section>
    );
  }

  // Futsal texts only when every game in scope is futsal (T35): the keeper id is shared.
  const sport = positionSportOf(games);
  const scopeGames = games.length;
  const lowCoverage = scopeGames > 0 && diversity.totalGames / scopeGames < LOW_COVERAGE;

  const cols: Array<{ key: string; label: string }> =
    mode === 'lines'
      ? LINES.map(line => ({
          key: line,
          label: t(`gameStatsModal.positionBalance.line.${line}` as TranslationKey, line.toUpperCase()),
        }))
      : positionCols.map(id => {
          const text = positionAbbrevKey(id, sport);
          return { key: id, label: t(text.key as TranslationKey, text.fallback) };
        });

  const cellCount = (row: (typeof rows)[number], key: string) =>
    mode === 'lines' ? row.byLine[key as PositionCategory] : row.byPosition[key] ?? 0;

  return (
    <section className="s1-list p-4 font-ui">
      <h3 className="text-base font-semibold text-ink mb-1">{title}</h3>
      <p className="text-sm text-ink-3 mb-3">
        {t('gameStatsModal.positionBalance.gamesCovered', 'Positions recorded in {{recorded}}/{{scanned}} games', {
          recorded: diversity.totalGames,
          scanned: scopeGames,
        })}
      </p>

      {/* Full-width edge-to-edge Lines / Positions toggle. */}
      <div className={`${segmentTrackStyle} mb-3`} role="group" aria-label={title}>
        <button type="button" onClick={() => setMode('lines')} className={toggleBtn(mode === 'lines')} aria-pressed={mode === 'lines'}>
          {t('gameStatsModal.positionBalance.byLines', 'Lines')}
        </button>
        <button type="button" onClick={() => setMode('positions')} className={toggleBtn(mode === 'positions')} aria-pressed={mode === 'positions'}>
          {t('gameStatsModal.positionBalance.byPositions', 'Positions')}
        </button>
      </div>

      <div className={`overflow-x-auto ${lowCoverage ? 'opacity-60' : ''}`}>
        <table className="w-full text-sm">
          <thead className="text-ink-2">
            <tr className="border-b border-hairline">
              <th className="px-2 py-2 text-left font-medium">
                {t('gameStatsModal.positionBalance.player', 'Player')}
              </th>
              {cols.map(c => (
                <th key={c.key} className="px-0.5 py-2 text-center font-medium min-w-[2.75rem]">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="text-ink">
            {rows.map(row => (
              <tr key={row.playerId} className="border-b border-hairline hover:bg-white/[0.03]">
                <td className="px-2 py-2 font-medium">
                  {/* Narrow players are called out by an amber name (no fragile dot). */}
                  <span
                    className={`block truncate ${row.narrow ? 'text-action font-semibold' : ''}`}
                    title={row.narrow ? t('gameStatsModal.positionBalance.narrow', 'Narrow') : undefined}
                  >
                    {nameOf(row.playerId)}
                  </span>
                </td>
                {cols.map(c => {
                  const n = cellCount(row, c.key);
                  return (
                    <td
                      key={c.key}
                      className={`px-0.5 py-2 text-center tabular-nums ${n > 0 ? 'text-ink font-semibold' : 'text-ink-3/60'}`}
                    >
                      {n > 0 ? n : '–'}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
};

export default PositionBalanceSection;
