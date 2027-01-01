'use client';

/**
 * "Suunnitellut peliajat": who has been planned the least playing time over one
 * team's matches this season. Opened from a match's plan (PlanQuickView) and
 * from Home's Tilastot tab.
 *
 * Copy rule: PLANNED time only, never "played"; and the page says itself that
 * the same children's matches in other teams are not in it. The sums and what
 * counts are in `plannedMinutes.ts`.
 */

import React, { useEffect, useId, useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { HiOutlineChartBar } from 'react-icons/hi2';
import { HomeTeamScopeSelect } from '@/components/HomeDashboard';
import { EmptyCard, FailedCard } from '@/components/StateCards';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import {
  startingTeam,
  teamPlannedMinutes,
  usePlannedMinutes,
  type PlannedMinutesData,
  type TeamPlannedMinutes,
} from '@/hooks/usePlannedMinutes';
import { buildHomeTeamScopeOptions } from '@/utils/homeTeamScope';
import { NO_TEAM, type PlannedMinutesRow, type SeasonShown } from '@/utils/playtimePlanner/plannedMinutes';
import { sortTeamsByName } from '@/utils/teams';
import type { TranslationKey } from '@/i18n-types';
import {
  CollapsibleModalHeader,
  modalContainerStyle,
  ScrollableContent,
  sectionLabelStyle,
  subtextStyle,
  Z_LAYER,
} from '@/styles/modalStyles';

/** The headline names this many players; the rest are a number. */
const HEADLINE_NAMES = 3;

export interface PlannedMinutesModalProps {
  userId: string | undefined;
  /** The team to open on; without it, the team of the newest match that counts. */
  teamId?: string;
  onClose: () => void;
}

/** What the rows that open this page say: "3 peliä tällä kaudella", or the season when it is last season. */
export const plannedGamesText = ({ matchCount, season }: { matchCount: number; season: SeasonShown }, t: TFunction): string =>
  season.current
    ? t('plannedMinutes.rowThisSeason', '{{count}} games this season', { count: matchCount })
    : t('plannedMinutes.rowSeason', '{{count}} games in season {{season}}', { count: matchCount, season: season.label });

const percent = (share: number): number => Math.round(share * 100);

/** Short names for the headline; the full name when two players on the list share the short one. */
function headlineNames(low: PlannedMinutesRow[], list: TeamPlannedMinutes, players: PlannedMinutesData['players']): string[] {
  const used = new Map<string, number>();
  for (const { playerId } of list.rows) {
    const short = players[playerId].shortName;
    used.set(short, (used.get(short) ?? 0) + 1);
  }
  return low.map(({ playerId }) => {
    const { name, shortName } = players[playerId];
    return (used.get(shortName) ?? 0) > 1 ? name : shortName;
  });
}

const PlayerRow: React.FC<{ row: PlannedMinutesRow; name: string; average: number | null }> = ({ row, name, average }) => {
  const { t } = useTranslation();
  // The average answers "is it fair when they are there", the total "how much altogether";
  // then why a player is outside the comparison.
  const details = [
    t('plannedMinutes.games', '{{count}} games', { count: row.matchCount }),
    row.matchCount > 1
      ? t('plannedMinutes.total', '{{minutes}}′ in total', { minutes: Math.round(row.seconds / 60) })
      : null,
    row.keeper ? t('plannedMinutes.keeper', 'goalkeeper') : null,
    row.inTeam ? null : t('plannedMinutes.notInTeam', 'not in the team'),
  ].filter(Boolean);
  return (
    <li
      className="px-4 pb-[13px] pt-3 shadow-[inset_0_1px_0_var(--color-hairline)] first:shadow-none"
      data-testid={`planned-minutes-${row.playerId}`}
      data-low={row.low || undefined}
    >
      {/* With large text the name takes the first line alone: names must not break mid-word. */}
      <div className="flex flex-wrap items-baseline gap-x-3">
        <span className="min-w-0 flex-1 basis-36 break-words text-base font-semibold leading-snug text-ink">{name}</span>
        <span className="ml-auto min-w-[3.4rem] flex-none pr-[2px] text-right font-display text-2xl font-bold italic leading-none tabular-nums text-ink">
          {row.matchCount > 1 && (
            <span className={`${subtextStyle} mr-1.5 font-ui font-normal not-italic`}>{t('plannedMinutes.avg', 'avg.')}</span>
          )}
          {Math.round(row.seconds / row.matchCount / 60)}
          <span className="text-base" aria-hidden="true">&prime;</span>
          <span className="sr-only"> min</span>
        </span>
      </div>
      <p className={subtextStyle}>{details.join(' · ')}</p>
      <div className="relative mt-2 h-2 rounded-full bg-white/[0.07]" aria-hidden="true">
        <span
          className={`absolute inset-y-0 left-0 rounded-full ${row.low ? 'min-w-2 bg-action' : 'bg-ink-3'}`}
          style={{ width: `${percent(row.share)}%` }}
        />
        {average !== null && (
          <span className="absolute -inset-y-[3px] w-0.5 rounded-full bg-ink" style={{ left: `${percent(average)}%` }} />
        )}
      </div>
      <span className="sr-only">
        {t('plannedMinutes.shareAria', '{{share}} % of the length of the games', { share: percent(row.share) })}
      </span>
    </li>
  );
};

const TeamList: React.FC<{ list: TeamPlannedMinutes; players: PlannedMinutesData['players'] }> = ({ list, players }) => {
  const { t, i18n } = useTranslation();
  const low = list.rows.filter((r) => r.low);
  const names = headlineNames(low, list, players);
  const shown = names.slice(0, HEADLINE_NAMES);
  if (names.length > shown.length) {
    shown.push(t('plannedMinutes.more', '{{count}} more', { count: names.length - shown.length }));
  }
  const sentence = new Intl.ListFormat(i18n.language?.startsWith('en') ? 'en' : 'fi', { type: 'conjunction' }).format(shown);

  return (
    <>
      <section className="s1-hero s1-hero-quiet px-[18px] pb-[18px] pt-4" data-testid="planned-minutes-summary">
        <p className={sectionLabelStyle}>
          {t('plannedMinutes.season', 'Season {{season}}', { season: list.season.label })}
        </p>
        <h3 className="mt-2 break-words font-display text-[28px] font-bold leading-[1.1] text-ink" data-testid="planned-minutes-headline">
          {!list.comparing
            ? t('plannedMinutes.tooFew', 'Players are compared from the third game on')
            : low.length > 0
              ? t('plannedMinutes.below', 'Clearly below the average: {{names}}', { names: sentence })
              : t('plannedMinutes.noneLow', 'Nobody is clearly below the average')}
        </h3>
        <p className="mt-2 text-sm leading-snug text-ink">
          {t('plannedMinutes.basis', 'Average planned playing time per game. From the earlier plans of the season ({{count}} games).', { count: list.matchCount })}
        </p>
        <p className={`${subtextStyle} mt-2`}>
          {t(
            'plannedMinutes.note',
            "This is a rough guide: changes made during a game and the players' games in other teams are not included.",
          )}
        </p>
      </section>
      <section className="s1-list pb-1.5 pt-1" aria-labelledby="planned-minutes-players">
        <div className="flex items-center justify-between gap-3 px-4 pb-1.5 pt-3">
          <h3 id="planned-minutes-players" className={sectionLabelStyle}>{t('plannedMinutes.players', 'Players')}</h3>
          {list.averageShare !== null && (
            <span className={`${subtextStyle} flex items-center gap-1.5`}>
              <span aria-hidden="true" className="h-3 w-0.5 rounded-full bg-ink" />
              {t('plannedMinutes.average', 'team average')}
              <span className="sr-only"> {percent(list.averageShare)} %</span>
            </span>
          )}
        </div>
        <ul data-testid="planned-minutes-list">
          {list.rows.map((row) => (
            <PlayerRow key={row.playerId} row={row} name={players[row.playerId].name} average={list.averageShare} />
          ))}
        </ul>
        {list.neverThereIds.length > 0 && (
          <div className="px-4 pb-3 pt-3 shadow-[inset_0_1px_0_var(--color-hairline)]" data-testid="planned-minutes-never-there">
            <p className={subtextStyle}>{t('plannedMinutes.neverThere', 'Away from every game')}</p>
            <p className="break-words text-base leading-snug text-ink">
              {list.neverThereIds.map((id) => players[id].name).sort((a, b) => a.localeCompare(b, 'fi')).join(', ')}
            </p>
          </div>
        )}
      </section>
    </>
  );
};

const PlannedMinutesModal: React.FC<PlannedMinutesModalProps> = ({ userId, teamId, onClose }) => {
  const { t } = useTranslation();
  const titleId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const { data, isError, refetch } = usePlannedMinutes(userId);
  const [picked, setPicked] = useState<string | undefined>(teamId);

  useModalHardwareBack(true, onClose);
  useFocusTrap(rootRef, true);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const body = () => {
    if (!data) {
      return isError ? (
        <FailedCard
          title={t('plannedMinutes.loadFailed', 'Could not load the playing times')}
          action={{ label: t('common.retry', 'Retry'), onClick: () => void refetch() }}
          testId="planned-minutes-failed"
        />
      ) : (
        <p className={`${subtextStyle} py-6 text-center`} role="status">{t('common.loading', 'Loading...')}</p>
      );
    }
    const team = startingTeam(data, picked);
    const options = buildHomeTeamScopeOptions(sortTeamsByName(data.teams), data.seasons, data.tournaments, {
      futsal: t('common.gameTypeFutsal', 'Futsal'),
      level: (level) => t(`common.level${level}` as TranslationKey, level),
    });
    if (data.matches.some((m) => m.teamId === NO_TEAM)) {
      options.push({ id: NO_TEAM, label: t('startScreen.dashNoTeam', 'No team') });
    }
    const list = teamPlannedMinutes(data, team);
    return (
      <>
        <HomeTeamScopeSelect
          teams={options}
          scope={team}
          onChange={setPicked}
          allTeams={false}
          label={t('plannedMinutes.pickTeam', "Which team's playing times are shown")}
          t={t}
        />
        {list.rows.length === 0 ? (
          <EmptyCard
            icon={HiOutlineChartBar}
            title={t('plannedMinutes.empty', 'No planned playing time yet')}
            body={t('plannedMinutes.emptyHint', 'Make a plan for a game. Its planned playing times appear here after the game.')}
            testId="planned-minutes-empty"
          />
        ) : (
          <TeamList list={list} players={data.players} />
        )}
      </>
    );
  };

  return (
    <div
      ref={rootRef}
      className={`fixed inset-0 ${Z_LAYER.modalNested} flex`}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      data-testid="planned-minutes"
    >
      <div className={`${modalContainerStyle} h-full w-full`}>
        <CollapsibleModalHeader
          title={t('plannedMinutes.title', 'Planned playing time')}
          titleId={titleId}
          onClose={onClose}
          closeLabel={t('common.backButton', 'Back')}
          closeTestId="planned-minutes-back"
          back
        />
        <ScrollableContent className="px-4 pb-8 font-ui">
          <div className="mx-auto flex w-full max-w-md flex-col gap-3.5">{body()}</div>
        </ScrollableContent>
      </div>
    </div>
  );
};

export default PlannedMinutesModal;
