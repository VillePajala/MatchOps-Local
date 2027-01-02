'use client';

import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  HiOutlineChevronRight,
  HiOutlineExclamationTriangle,
  HiOutlineMapPin,
  HiOutlineTrophy,
  HiCheck,
  HiOutlinePauseCircle,
} from 'react-icons/hi2';
import { queryKeys } from '@/config/queryKeys';
import { useDataStore } from '@/hooks/useDataStore';
import { useCoachFixtures, useFixtureGames, type CoachFixtureGroup } from '@/club/useClubTaso';
import { isOpenable } from '@/club/fixtureGame';
import { formatScore } from '@/utils/gameResult';
import type { ClubFixture } from '@/types/club';
import { formatClock } from '@/utils/localeFormat';

/**
 * "Seuran ottelut" on the Pelit tab (club-layer-plan.md 7.3 - 7.5): the light
 * Taso fixture list of each club team the coach coaches, 14 days back and
 * about 60 ahead (Q4). Fixtures are NOT games: a row turns into a game only
 * when the coach opens it (7.4: found, or created prefilled), so a fixture
 * never opened never shows in saved games or statistics. A tournament's games
 * are grouped under it with "Create all games" (7.5).
 *
 * Moved / cancelled fixtures are marked; played ones show the official
 * score. "Taso-tiedot eivät päivity" when the club's connection is not OK.
 * Renders nothing for an account that coaches no club team.
 */

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action';
const PILL = 'inline-flex h-6 flex-shrink-0 items-center rounded-full px-2.5 text-[12px] font-semibold';
/** Upcoming rows shown before "Show all". */
const COLLAPSED_ROWS = 4;

const todayIso = () => new Date().toISOString().slice(0, 10);

function dayLabel(date: string, locale: string): string {
  const d = new Date(`${date}T12:00:00`);
  return d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'numeric' });
}

function statusPill(f: ClubFixture, t: TFunction) {
  // Home team first; the K/V mark beside the opponent says which side is ours.
  const side = f.isHome ? 'home' : 'away';
  switch (f.status) {
    case 'canceled':
    case 'abandoned':
      return <span className={`${PILL} bg-red-500/15 text-red-300`}>{t('clubFixtures.canceled', 'Cancelled')}</span>;
    case 'reschedule':
    case 'suspended':
      return <span className={`${PILL} bg-action/15 text-action`}>{t('clubFixtures.moving', 'Being moved')}</span>;
    case 'played':
      return f.officialScore ? (
        <span className="font-display text-[20px] font-bold italic leading-none tabular-nums text-ink" aria-label={t('clubFixtures.officialScore', 'Official result {{score}}', { score: formatScore(f.officialScore.ours, f.officialScore.theirs, side) })}>
          {formatScore(f.officialScore.ours, f.officialScore.theirs, side)}
        </span>
      ) : (
        <span className={`${PILL} bg-white/[0.06] text-ink-2`}>{t('clubFixtures.played', 'Played')}</span>
      );
    case 'live':
      return <span className={`${PILL} bg-win/15 text-win`}>{t('clubFixtures.live', 'Live')}</span>;
    default:
      return null;
  }
}

type Item = { kind: 'game'; fixture: ClubFixture } | { kind: 'tournament'; id: string; name: string; fixtures: ClubFixture[] };

/** League games one by one; a tournament's games under one heading, at its first game. */
export function buildFixtureItems(fixtures: ClubFixture[]): Item[] {
  const items: Item[] = [];
  const tournaments = new Map<string, Extract<Item, { kind: 'tournament' }>>();
  for (const f of fixtures) {
    if (f.competitionType === 'tournament' && f.tasoCompetitionId) {
      const existing = tournaments.get(f.tasoCompetitionId);
      if (existing) existing.fixtures.push(f);
      else {
        const item = { kind: 'tournament' as const, id: f.tasoCompetitionId, name: f.competitionName ?? '', fixtures: [f] };
        tournaments.set(f.tasoCompetitionId, item);
        items.push(item);
      }
    } else items.push({ kind: 'game', fixture: f });
  }
  return items;
}

function FixtureRow({
  f,
  hasGame,
  canOpen,
  busy,
  locale,
  t,
  onOpen,
  nested,
}: {
  f: ClubFixture;
  hasGame: boolean;
  canOpen: boolean;
  busy: boolean;
  locale: string;
  t: TFunction;
  onOpen: (f: ClubFixture) => void;
  nested?: boolean;
}) {
  const openable = canOpen && isOpenable(f);
  const off = f.status === 'canceled' || f.status === 'abandoned';
  const where = [f.venueName, f.venueCity && f.venueCity !== f.venueName ? f.venueCity : null].filter(Boolean).join(', ');
  const competition = nested ? f.groupName : [f.competitionName, f.groupName].filter(Boolean).join(' · ');
  return (
    <li>
      <button
        type="button"
        disabled={!openable || busy}
        onClick={() => onOpen(f)}
        className={`flex w-full items-center gap-3 py-2.5 ${nested ? 'pl-3' : ''} pr-1 text-left transition-colors ${openable ? 'hover:bg-white/[0.04] active:bg-white/[0.06]' : 'cursor-default'} ${FOCUS}`}
        data-testid="club-fixture-row"
        aria-label={t('clubFixtures.rowAria', '{{day}} {{time}} {{opponent}}, {{homeAway}}', {
          day: dayLabel(f.date, locale),
          time: formatClock(f.time ?? ''),
          opponent: f.opponentName,
          homeAway: f.isHome ? t('clubFixtures.home', 'home') : t('clubFixtures.away', 'away'),
        })}
      >
        <span className={`w-[68px] flex-shrink-0 ${off ? 'opacity-50' : ''}`}>
          <span className="block whitespace-nowrap text-[13px] font-semibold capitalize leading-tight text-ink-2">{dayLabel(f.date, locale)}</span>
          <span className="block font-display text-[18px] font-bold leading-tight tabular-nums text-ink">{formatClock(f.time ?? '–')}</span>
        </span>
        <span className={`min-w-0 flex-1 ${off ? 'opacity-50' : ''}`}>
          <span className={`flex items-baseline gap-1.5 text-[16px] font-semibold leading-snug text-ink ${off ? 'line-through' : ''}`}>
            <span className="flex-shrink-0 text-[12px] font-bold uppercase tracking-[0.06em] text-ink-3">
              {f.isHome ? t('clubFixtures.homeShort', 'H') : t('clubFixtures.awayShort', 'A')}
            </span>
            <span className="min-w-0 break-words">{f.opponentName}</span>
          </span>
          {(where || competition) && (
            <span className="mt-0.5 flex items-start gap-1 text-[13px] leading-tight text-ink-3">
              {where && <HiOutlineMapPin className="mt-px h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />}
              <span className="min-w-0 break-words">{[where, competition].filter(Boolean).join(' · ')}</span>
            </span>
          )}
        </span>
        <span className="flex flex-shrink-0 items-center gap-2">
          {statusPill(f, t)}
          {hasGame && (
            <span className={`${PILL} gap-1 bg-win/15 text-win`} data-testid="club-fixture-has-game">
              <HiCheck className="h-3.5 w-3.5" aria-hidden="true" />
              {t('clubFixtures.gameCreated', 'Game')}
            </span>
          )}
          {openable && <HiOutlineChevronRight className="h-4 w-4 text-ink-3" aria-hidden="true" />}
        </span>
      </button>
    </li>
  );
}

function TeamFixtures({
  group,
  gameIds,
  locale,
  t,
  onOpenGame,
}: {
  group: CoachFixtureGroup;
  gameIds: Set<string>;
  locale: string;
  t: TFunction;
  onOpenGame?: (gameId: string) => void;
}) {
  const games = useFixtureGames();
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = useState(false);
  const [showPlayed, setShowPlayed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);
  const today = todayIso();
  const upcoming = useMemo(() => buildFixtureItems(group.fixtures.filter((f) => f.date >= today)), [group.fixtures, today]);
  const played = useMemo(() => group.fixtures.filter((f) => f.date < today).reverse(), [group.fixtures, today]);
  const shown = expanded ? upcoming : upcoming.slice(0, COLLAPSED_ROWS);
  const canOpen = !group.paused && !!onOpenGame;
  const stale = group.tasoConnected && group.tasoState !== null && group.tasoState !== 'ok';
  const headingId = `club-fixtures-${group.team.id}`;

  const refreshLinks = () => queryClient.invalidateQueries({ queryKey: [...queryKeys.clubFixtures, 'games'] });
  const open = async (f: ClubFixture) => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const { gameId } = await games.open(f, group.team, group.club.name);
      await refreshLinks();
      onOpenGame?.(gameId);
    } catch {
      setMessage({ kind: 'error', text: t('clubFixtures.openFailed', "Couldn't create the game. Try again.") });
    } finally {
      setBusy(false);
    }
  };
  const createAll = async (fixtures: ClubFixture[]) => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const r = await games.createAll(fixtures, group.team, group.club.name);
    await refreshLinks();
    setBusy(false);
    setMessage(
      r.failed > 0
        ? { kind: 'error', text: t('clubFixtures.createAllFailed', '{{created}} games created, {{failed}} failed. Try again.', { created: r.created, failed: r.failed }) }
        : { kind: 'ok', text: t('clubFixtures.createAllDone', '{{count}} games created.', { count: r.created }) },
    );
  };

  const synced = group.team.lastSyncedAt
    ? new Date(group.team.lastSyncedAt).toLocaleString(locale, { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })
    : null;

  return (
    <section aria-labelledby={headingId} className="s1-list px-4 pt-3.5 pb-2" data-testid="club-fixtures-team">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-ink-3">{group.club.name}</p>
          <h3 id={headingId} className="break-words font-display text-[24px] font-bold leading-tight text-ink">{group.team.name}</h3>
        </div>
        {synced && (
          <p className="pt-1 text-right text-[12px] leading-tight text-ink-3" data-testid="club-fixtures-synced">
            {t('clubFixtures.updated', 'Updated')}
            <br />
            {synced}
          </p>
        )}
      </div>
      {stale && (
        <p className="mt-2 flex items-start gap-2 text-[13px] leading-snug text-action" role="status" data-testid="club-fixtures-stale">
          <HiOutlineExclamationTriangle className="mt-px h-4 w-4 flex-shrink-0" aria-hidden="true" />
          {t('clubFixtures.stale', 'Taso data is not updating. The list may be out of date.')}
        </p>
      )}
      {group.paused && (
        <p className="mt-2 flex items-start gap-2 text-[13px] leading-snug text-ink-2" role="status">
          <HiOutlinePauseCircle className="mt-px h-4 w-4 flex-shrink-0" aria-hidden="true" />
          {t('clubFixtures.paused', 'The club is paused: games cannot be created from the list for now.')}
        </p>
      )}
      {upcoming.length === 0 ? (
        <p className="py-3 text-[15px] text-ink-3" data-testid="club-fixtures-empty">
          {t('clubFixtures.empty', 'No upcoming matches in Taso.')}
        </p>
      ) : (
        <ul className="mt-1.5 flex flex-col divide-y divide-hairline border-t border-hairline">
          {shown.map((item) =>
            item.kind === 'game' ? (
              <FixtureRow key={item.fixture.tasoMatchId} f={item.fixture} hasGame={gameIds.has(item.fixture.tasoMatchId)} canOpen={canOpen} busy={busy} locale={locale} t={t} onOpen={open} />
            ) : (
              <li key={item.id} className="py-2.5" data-testid="club-fixtures-tournament">
                <div className="flex items-center gap-2.5">
                  <HiOutlineTrophy className="h-5 w-5 flex-shrink-0 text-action" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-[15px] font-semibold leading-snug text-ink">{item.name}</p>
                    <p className="text-[13px] leading-tight text-ink-3">
                      <span className="capitalize">{dayLabel(item.fixtures[0].date, locale)}</span> ·{' '}
                      {t('clubFixtures.tournamentGames', '{{count}} games', { count: item.fixtures.length })}
                    </p>
                  </div>
                  {canOpen && item.fixtures.some((f) => isOpenable(f) && !gameIds.has(f.tasoMatchId)) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => createAll(item.fixtures)}
                      className={`s1-ghost h-10 flex-shrink-0 rounded-full px-3.5 text-[13px] font-semibold disabled:opacity-50 ${FOCUS}`}
                      data-testid="club-fixtures-create-all"
                    >
                      {t('clubFixtures.createAll', 'Create all games')}
                    </button>
                  )}
                </div>
                <ul className="mt-1 ml-2 flex flex-col border-l border-hairline">
                  {item.fixtures.map((f) => (
                    <FixtureRow key={f.tasoMatchId} f={f} nested hasGame={gameIds.has(f.tasoMatchId)} canOpen={canOpen} busy={busy} locale={locale} t={t} onOpen={open} />
                  ))}
                </ul>
              </li>
            ),
          )}
        </ul>
      )}
      {upcoming.length > COLLAPSED_ROWS && (
        <button type="button" onClick={() => setExpanded((v) => !v)} className={`mt-1 h-11 w-full rounded-full text-[14px] font-semibold text-action ${FOCUS}`} data-testid="club-fixtures-more">
          {expanded ? t('clubFixtures.showLess', 'Show less') : t('clubFixtures.showAll', 'Show all ({{count}})', { count: upcoming.length })}
        </button>
      )}
      {played.length > 0 && (
        <div className="border-t border-hairline">
          <button type="button" onClick={() => setShowPlayed((v) => !v)} aria-expanded={showPlayed} className={`flex h-11 w-full items-center justify-between text-[14px] font-semibold text-ink-2 ${FOCUS}`} data-testid="club-fixtures-played-toggle">
            {t('clubFixtures.recentlyPlayed', 'Recently played ({{count}})', { count: played.length })}
            <HiOutlineChevronRight className={`h-4 w-4 transition-transform ${showPlayed ? 'rotate-90' : ''}`} aria-hidden="true" />
          </button>
          {showPlayed && (
            <ul className="flex flex-col divide-y divide-hairline">
              {played.map((f) => (
                <FixtureRow key={f.tasoMatchId} f={f} hasGame={gameIds.has(f.tasoMatchId)} canOpen={canOpen} busy={busy} locale={locale} t={t} onOpen={open} />
              ))}
            </ul>
          )}
        </div>
      )}
      {message && (
        <p role={message.kind === 'error' ? 'alert' : 'status'} className={`pb-1.5 text-[14px] ${message.kind === 'error' ? 'text-red-300' : 'text-win'}`} data-testid="club-fixtures-message">
          {message.text}
        </p>
      )}
    </section>
  );
}

/** The Taso match ids that already have a game on this account (the "Game" mark). */
function useFixtureGameIds(enabled: boolean): Set<string> {
  const { userId, getStore } = useDataStore();
  const q = useQuery({
    queryKey: [...queryKeys.clubFixtures, 'games', userId],
    queryFn: async () => {
      const games = await (await getStore()).getGames();
      return Object.values(games).flatMap((g) => (g?.tasoMatchId ? [g.tasoMatchId] : []));
    },
    enabled,
  });
  return useMemo(() => new Set(q.data ?? []), [q.data]);
}

const ClubFixturesCard: React.FC<{ onOpenGame?: (gameId: string) => void; locale: string }> = ({ onOpenGame, locale }) => {
  const { t } = useTranslation();
  const { groups, load, refetch } = useCoachFixtures();
  const gameIds = useFixtureGameIds(groups.length > 0);
  if (groups.length === 0) return null;
  return (
    <div className="flex flex-col gap-2.5" data-testid="club-fixtures">
      <p className="px-1 text-xs font-semibold uppercase tracking-[0.09em] text-ink-3">{t('clubFixtures.title', 'Club matches')}</p>
      {load === 'error' ? (
        <div role="alert" className="s1-list flex items-center gap-3 px-4 py-3.5 text-[15px] text-ink-2" data-testid="club-fixtures-error">
          <span className="flex-1">{t('clubFixtures.loadFailed', "Couldn't load the club's matches.")}</span>
          <button type="button" onClick={refetch} className={`s1-ghost h-10 rounded-full px-4 text-[14px] font-semibold ${FOCUS}`}>
            {t('clubAdmin.retry', 'Try again')}
          </button>
        </div>
      ) : load === 'loading' ? (
        <p className="s1-list px-4 py-3.5 text-[15px] text-ink-3" role="status">{t('clubAdmin.loading', 'Loading…')}</p>
      ) : (
        groups.map((g) => <TeamFixtures key={g.team.id} group={g} gameIds={gameIds} locale={locale} t={t} onOpenGame={onOpenGame} />)
      )}
    </div>
  );
};

export default ClubFixturesCard;
