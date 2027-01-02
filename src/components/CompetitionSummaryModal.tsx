'use client';

/**
 * A tournament's or league's SUMMARY page (#34, owner 2026-12-08): what
 * tapping a competition in Kilpailut opens. Everything about it on one
 * screen - name, dates, venue, the record; the games still to play and the
 * games played (each opens that game); a short stats digest; and the report.
 * Editing moved behind "Muokkaa" (the edit form itself is unchanged).
 *
 * The games come from the saved-games query the caller already holds; all of
 * it is derived (buildCompetitionSummary, useMemo) - nothing is stored.
 */

import React, { useCallback, useId, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  HiOutlineCalendarDays,
  HiOutlineMapPin,
  HiOutlinePencil,
  HiOutlineDocumentText,
  HiOutlineChartBar,
  HiOutlineChevronRight,
  HiOutlineTrophy,
} from 'react-icons/hi2';
import { EmptyCard, FailedCard } from '@/components/StateCards';
import { HiOutlineShare } from 'react-icons/hi';
import {
  CollapsibleModalHeader,
  useCollapsingHeader,
  modalContainerStyle,
  cardStyle,
  groupedListStyle,
  listRowStyle,
  sectionLabelStyle,
  subtextStyle,
  primaryButtonStyle,
  secondaryButtonStyle,
  modalStickyBarStyle,
  MODAL_BACKDROP,
  Z_LAYER,
  cardHeadingStyle,
} from '@/styles/modalStyles';
import type { Player, Season, Tournament } from '@/types';
import type { SavedGamesCollection } from '@/types/game';
import HomeAwayMark from '@/components/HomeAwayMark';
import { formatScore, formatTeams, type GameResult } from '@/utils/gameResult';
import { competitionMetaParts, goalDifferenceDisplay } from '@/components/CompetitionCard';
import { formatClock, formatAppDateRange } from '@/utils/localeFormat';
import { mapsDirectionsUrl, mapsSearchUrl } from '@/config/externalLinks';
import { dayMonth } from '@/utils/competitionReport';
import type { DayReportTranslate } from '@/utils/playtimePlanner/dayReport';
import {
  buildCompetitionSummary,
  type SummaryGameGroup,
  type SummaryPlayedRow,
  type SummaryPlayerRow,
  type SummaryUpcomingRow,
} from '@/utils/competitionSummary';
import { useHardwareBackSubLevel } from '@/hooks/useModalHardwareBack';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';

export interface CompetitionSummaryModalProps {
  kind: 'season' | 'tournament';
  item: Season | Tournament;
  /** The saved-games query's data (undefined while it loads). */
  savedGames: SavedGamesCollection | null | undefined;
  gamesLoading?: boolean;
  /** The saved games could not be read: say so, never "no games yet". */
  gamesLoadFailed?: boolean;
  roster: Player[];
  onClose: () => void;
  /** "Muokkaa": the competition's edit form (unchanged). */
  onEdit: () => void;
  /** A game row: open that game (the app's load path). */
  onOpenGame?: (gameId: string) => void;
  /** "Näytä kaikki tilastot": Tilastot filtered to this competition. */
  onOpenStats?: () => void;
  /** The competition report; `share` opens it on its share view. */
  onOpenReport?: (share: boolean) => void;
  /** Something is open on top (the edit form, the report): back/Escape belong to it. */
  coveredByChild?: boolean;
}

const RESULT_TONE: Record<GameResult, string> = {
  W: 'text-win',
  D: 'text-draw',
  L: 'text-loss',
};

const CompetitionSummaryModal: React.FC<CompetitionSummaryModalProps> = ({
  kind,
  item,
  savedGames,
  gamesLoading = false,
  gamesLoadFailed = false,
  roster,
  onClose,
  onEdit,
  onOpenGame,
  onOpenStats,
  onOpenReport,
  coveredByChild = false,
}) => {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const headerCollapse = useCollapsingHeader();

  // Hardware back and Escape close this page, unless a layer above owns them.
  useHardwareBackSubLevel(!coveredByChild, onClose);
  useEscapeToClose(true, onClose, !coveredByChild);

  const tr: DayReportTranslate = useCallback(
    (key, fallback, options) => t(key, { defaultValue: fallback, ...(options ?? {}) }) as string,
    [t],
  );

  const series = kind === 'tournament' ? (item as Tournament).series : undefined;
  const summary = useMemo(
    () => buildCompetitionSummary(savedGames, kind, { id: item.id, name: item.name, series }, roster, tr),
    [savedGames, kind, item.id, item.name, series, roster, tr],
  );

  const meta = competitionMetaParts(item, kind, t, i18n.language).filter((part) =>
    // The dates get their own line below; the meta line keeps the rest.
    kind === 'tournament' ? part !== formatAppDateRange(item.startDate, item.endDate, i18n.language) : true,
  );
  const dates = formatAppDateRange(item.startDate, item.endDate, i18n.language);
  const venueName = item.location?.trim() || '';
  const venueAddress = item.locationAddress?.trim() || '';
  const mapsUrl = mapsSearchUrl(venueName || venueAddress, item.locationLat, item.locationLng);
  const directionsUrl = mapsDirectionsUrl(item.locationLat, item.locationLng, item.locationAddress);
  const record = summary.record;
  const gd = goalDifferenceDisplay(record.goalDifference);
  const hasGames = summary.playedCount + summary.upcomingCount > 0;

  const resultWord = (r: GameResult) =>
    r === 'W'
      ? t('competitionSummary.resultWin', 'win')
      : r === 'L'
        ? t('competitionSummary.resultLoss', 'loss')
        : t('competitionSummary.resultDraw', 'draw');
  const resultLetter = (r: GameResult) =>
    r === 'W' ? t('export.winShort', 'W') : r === 'L' ? t('export.lossShort', 'L') : t('export.tieShort', 'D');
  const opponentOf = (row: { game: { opponentName?: string } }) =>
    row.game.opponentName?.trim() || t('planDayReport.unknownOpponent', 'Opponent');
  const whenOf = (row: { game: { gameDate?: string; gameTime?: string } }) =>
    [dayMonth(row.game.gameDate), formatClock(row.game.gameTime?.trim() ?? '')].filter(Boolean).join(' ');
  const scoreOf = (row: SummaryPlayedRow) =>
    `${formatScore(row.ourScore, row.theirScore, row.game.homeOrAway)}${
      row.shootout ? ` (${t('planDayReport.penaltiesShort', 'pens')} ${formatScore(row.shootout.us, row.shootout.them, row.game.homeOrAway)})` : ''
    }`;
  const groupLabel = (group: SummaryGameGroup) =>
    group.level
      ? t(`common.level${group.level}`, group.level)
      : t('competitionSummary.noLevel', 'No level');

  const rowButtonClass = `${listRowStyle} w-full text-left transition-colors hover:bg-white/[0.03] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action disabled:cursor-default`;

  const renderUpcoming = (rows: SummaryUpcomingRow[]) => (
    <div className={groupedListStyle}>
      {rows.map((row) => {
        const when = whenOf(row);
        return (
            <button
              key={row.gameId}
              type="button"
              className={rowButtonClass}
              onClick={() => onOpenGame?.(row.gameId)}
              disabled={!onOpenGame}
              data-testid={`summary-upcoming-${row.gameId}`}
              aria-label={t('competitionSummary.openUpcomingAria', 'Open game: {{when}} {{opponent}}', {
                when: when || t('competitionSummary.noDate', 'no date'),
                opponent: opponentOf(row),
              })}
            >
              <span className="w-[88px] shrink-0 whitespace-nowrap text-[13px] font-medium tabular-nums text-ink-2">
                {when || '–'}
              </span>
              <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-ink">{opponentOf(row)}</span>
              <HiOutlineChevronRight className="h-4 w-4 shrink-0 text-ink-3" aria-hidden="true" />
            </button>
        );
      })}
    </div>
  );

  const renderPlayed = (rows: SummaryPlayedRow[]) => (
    <div className={groupedListStyle}>
      {rows.map((row) => {
        const when = whenOf(row);
        const score = scoreOf(row);
        return (
            <button
              key={row.gameId}
              type="button"
              className={rowButtonClass}
              onClick={() => onOpenGame?.(row.gameId)}
              disabled={!onOpenGame}
              data-testid={`summary-played-${row.gameId}`}
              aria-label={t('competitionSummary.openPlayedAria', 'Open game: {{when}} {{opponent}} {{score}}, {{result}}', {
                when: when || t('competitionSummary.noDate', 'no date'),
                // Both names, home team first, so the spoken score has its order.
                opponent: formatTeams(row.game.teamName?.trim() || t('newGameSetupModal.defaultTeamName', 'My Team'), opponentOf(row), row.game.homeOrAway),
                score,
                result: resultWord(row.result),
              })}
            >
              <span
                aria-hidden="true"
                className={`grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white/[0.06] font-display text-[15px] font-extrabold italic ${RESULT_TONE[row.result]}`}
              >
                {resultLetter(row.result)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-medium text-ink">{opponentOf(row)}</span>
                {when && <span className="block text-[12px] tabular-nums text-ink-3">{when}</span>}
              </span>
              <span className="shrink-0 text-right">
                <span className={`block font-display text-[19px] font-extrabold italic leading-5 tabular-nums ${RESULT_TONE[row.result]}`}>
                  {score}
                </span>
                <HomeAwayMark homeOrAway={row.game.homeOrAway} />
              </span>
              <HiOutlineChevronRight className="h-4 w-4 shrink-0 text-ink-3" aria-hidden="true" />
            </button>
        );
      })}
    </div>
  );

  /** One list section (Tulevat / Pelatut), split by taso when grouped. */
  const renderSection = (which: 'upcoming' | 'played') => {
    const count = which === 'upcoming' ? summary.upcomingCount : summary.playedCount;
    if (count === 0) return null;
    const heading = which === 'upcoming'
      ? t('competitionSummary.upcomingHeading', 'Upcoming')
      : t('competitionSummary.playedHeading', 'Played');
    return (
      <section className="mt-6" aria-label={heading} data-testid={`summary-${which}`}>
        <h3 className={`${sectionLabelStyle} mb-2 px-1`}>
          {heading} <span className="tabular-nums">({count})</span>
        </h3>
        <div className="flex flex-col gap-3">
          {summary.groups.map((group) => {
            const rows = which === 'upcoming' ? group.upcoming : group.played;
            if (rows.length === 0) return null;
            return (
              <div key={group.seriesId ?? '__none__'}>
                {summary.grouped && (
                  <h4 className="mb-1.5 px-1 font-ui text-[13px] font-semibold text-ink-2" data-testid="summary-level-heading">
                    {groupLabel(group)}
                  </h4>
                )}
                {which === 'upcoming'
                  ? renderUpcoming(group.upcoming)
                  : renderPlayed(group.played)}
              </div>
            );
          })}
        </div>
      </section>
    );
  };

  const renderLeaders = (title: string, rows: SummaryPlayerRow[], value: (p: SummaryPlayerRow) => number, testId: string) => (
    <div data-testid={testId}>
      <h4 className={`${cardHeadingStyle} mb-1`}>{title}</h4>
      {rows.length === 0 ? (
        <p className={subtextStyle}>–</p>
      ) : (
        <ol className="space-y-0.5">
          {rows.map((p) => (
            <li key={p.playerId} className="flex items-baseline gap-2 font-ui text-[15px] text-ink">
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              <span className="shrink-0 font-semibold tabular-nums">{value(p)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );

  return (
    <div className={`${MODAL_BACKDROP} ${Z_LAYER.modalNested}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className={`${modalContainerStyle} h-full w-full relative`}>
        <CollapsibleModalHeader
          titleId={titleId}
          title={item.name}
          onClose={onClose}
          closeLabel={t('common.close', 'Close')}
          collapse={headerCollapse}
        />

        <div className="flex-1 overflow-y-auto min-h-0 px-4 pt-3 pb-6" onScroll={headerCollapse.onScroll}>
          {/* The competition at a glance. */}
          <div className={cardStyle} data-testid="competition-summary-top">
            {dates && (
              <p className="font-ui text-[15px] font-semibold text-ink" data-testid="summary-dates">{dates}</p>
            )}
            {meta.length > 0 && (
              <p className="mt-0.5 font-ui text-[13px] leading-5 text-ink-3 break-words">{meta.join(' · ')}</p>
            )}
            {(venueName || venueAddress) && (
              <div className="mt-2 flex items-center gap-2">
                {mapsUrl ? (
                  <a
                    href={mapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={t('gameStatsModal.openInMaps', 'Open in Maps')}
                    aria-label={`${t('gameStatsModal.openInMaps', 'Open in Maps')}: ${venueName || venueAddress}`}
                    data-testid="summary-venue-link"
                    className="-mx-1 flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-xl px-1 font-ui text-[13px] leading-[1.3] text-ink-2 hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
                  >
                    <HiOutlineMapPin className="h-5 w-5 shrink-0 text-ink-3" aria-hidden="true" />
                    <span className="min-w-0 break-words">
                      {venueName && (
                        <b className="block text-[15px] font-semibold text-ink underline decoration-ink-3 underline-offset-[3px]">{venueName}</b>
                      )}
                      {venueAddress && <span className="block text-ink-3">{venueAddress}</span>}
                    </span>
                  </a>
                ) : null}
                {directionsUrl && (
                  <a
                    href={directionsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={t('startScreen.driveToVenue', 'Directions to the venue')}
                    title={t('startScreen.driveToVenue', 'Directions to the venue')}
                    data-testid="summary-directions"
                    className="s1-glass grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
                  >
                    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" aria-hidden="true">
                      <path d="M3 11 21 3l-8 18-2-8-8-2Z" />
                    </svg>
                  </a>
                )}
              </div>
            )}

            {summary.playedCount > 0 && (
              <div className="mt-3 flex flex-wrap items-end gap-x-5 gap-y-2 border-t border-hairline pt-3" data-testid="summary-record">
                <div>
                  <span className="block font-ui text-[12px] font-medium text-ink-3">
                    {t('seasonTournamentModal.recordGames', '{{count}} games', { count: record.gamesPlayed })}
                  </span>
                  <span className="sr-only">
                    {t('seasonTournamentModal.recordAria', '{{wins}}, {{draws}}, {{losses}}', {
                      wins: t('seasonTournamentModal.recordWins', '{{count}} wins', { count: record.wins }),
                      draws: t('seasonTournamentModal.recordDraws', '{{count}} draws', { count: record.ties }),
                      losses: t('seasonTournamentModal.recordLosses', '{{count}} losses', { count: record.losses }),
                    })}
                  </span>
                  <span aria-hidden="true" className="font-display text-[28px] font-extrabold italic leading-none tracking-[0.02em]" data-testid="summary-wdl">
                    <span className="text-win">{record.wins}</span>
                    <span className="text-ink-3">-</span>
                    <span className="text-draw">{record.ties}</span>
                    <span className="text-ink-3">-</span>
                    <span className="text-loss">{record.losses}</span>
                  </span>
                </div>
                <div className="font-ui text-[13px] text-ink-2">
                  <span className="block" data-testid="summary-goals">
                    {t('competitionSummary.goals', 'Goals {{for}}–{{against}}', { for: record.goalsFor, against: record.goalsAgainst })}
                  </span>
                  <span className="block">
                    {t('seasonTournamentModal.goalDifference', 'goal diff')}{' '}
                    <span className={`font-semibold tabular-nums ${gd.className}`}>{gd.text}</span>
                  </span>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={onEdit}
              className={`${secondaryButtonStyle} mt-3 w-full`}
              data-testid="summary-edit"
            >
              <HiOutlinePencil className="h-4 w-4" aria-hidden="true" />
              {t('competitionSummary.edit', 'Edit')}
            </button>
          </div>

          {gamesLoading && !hasGames ? (
            <p className={`${subtextStyle} mt-6 px-1`} role="status">{t('common.loading', 'Loading...')}</p>
          ) : gamesLoadFailed && !hasGames ? (
            <div className="mt-6">
              <FailedCard
                title={t('common.gamesLoadFailed', 'Could not load the games')}
                body={t('common.tryAgainLater', 'Try again in a moment.')}
                testId="summary-load-error"
              />
            </div>
          ) : !hasGames ? (
            <div className="mt-6">
              <EmptyCard
                icon={kind === 'tournament' ? HiOutlineTrophy : HiOutlineCalendarDays}
                title={t('competitionSummary.emptyTitle', 'No games yet')}
                body={kind === 'tournament'
                  ? t('competitionSummary.emptyTournament', 'When you create a game and pick this tournament for it, it shows up here.')
                  : t('competitionSummary.emptySeason', 'When you create a game and pick this league for it, it shows up here.')}
                testId="summary-empty"
              />
            </div>
          ) : (
            <>
              {renderSection('upcoming')}
              {renderSection('played')}

              {summary.playedCount > 0 && (
                <section className="mt-6" aria-labelledby={`${titleId}-stats`} data-testid="summary-stats">
                  <h3 id={`${titleId}-stats`} className={`${sectionLabelStyle} mb-2 px-1`}>
                    {t('competitionSummary.statsHeading', 'Stats at a glance')}
                  </h3>
                  <div className={cardStyle}>
                    <div className="grid grid-cols-1 gap-4 min-[360px]:grid-cols-2">
                      {renderLeaders(t('competitionSummary.topScorers', 'Goals'), summary.topScorers, (p) => p.goals, 'summary-top-scorers')}
                      {renderLeaders(t('competitionSummary.topAssisters', 'Assists'), summary.topAssisters, (p) => p.assists, 'summary-top-assisters')}
                    </div>
                    <div className="mt-4 border-t border-hairline pt-3" data-testid="summary-appearances">
                      <h4 className={`${cardHeadingStyle} mb-1`}>
                        {t('competitionSummary.appearances', 'Games played')}
                      </h4>
                      <ul className="grid grid-cols-1 gap-x-4 gap-y-0.5 min-[360px]:grid-cols-2">
                        {summary.appearances.map((p) => (
                          <li key={p.playerId} className="flex items-baseline gap-2 font-ui text-[14px] text-ink">
                            <span className="min-w-0 flex-1 truncate">{p.name}</span>
                            <span
                              className="shrink-0 tabular-nums text-ink-2"
                              aria-label={t('competitionSummary.gamesCount', '{{count}} games', { count: p.games })}
                            >
                              {p.games}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    {onOpenStats && (
                      <button
                        type="button"
                        onClick={onOpenStats}
                        className={`${secondaryButtonStyle} mt-4 w-full`}
                        data-testid="summary-open-stats"
                      >
                        <HiOutlineChartBar className="h-4 w-4" aria-hidden="true" />
                        {t('competitionSummary.allStats', 'Show all stats')}
                      </button>
                    )}
                  </div>
                </section>
              )}
            </>
          )}
        </div>

        {/* The report, once a game is played - as from the edit sheet before. */}
        {onOpenReport && summary.playedCount > 0 && (
          <div className={`${modalStickyBarStyle} grid grid-cols-2 gap-3`}>
            <button
              type="button"
              onClick={() => onOpenReport(false)}
              className={`${secondaryButtonStyle} min-w-0 px-[12px]!`}
              data-testid="summary-report"
            >
              <HiOutlineDocumentText className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span className="truncate">{t('planDayReport.open', 'Summary')}</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenReport(true)}
              className={`${primaryButtonStyle} min-w-0 px-[12px]!`}
              data-testid="summary-share"
            >
              <HiOutlineShare className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span className="truncate">{t('competitionSummary.share', 'Share')}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default CompetitionSummaryModal;
