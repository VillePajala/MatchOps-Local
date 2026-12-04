'use client';

import React, { useMemo, useState } from 'react';
import type { TFunction } from 'i18next';
import { HiOutlineChevronRight, HiOutlineClipboardDocumentList, HiOutlineFlag } from 'react-icons/hi2';
import { HOME_CARD, HOME_FOCUS } from '@/components/HomeDashboard';
import { lazyModal } from '@/components/lazyModal';
import { useToast } from '@/contexts/ToastProvider';
import type { HomeUpcomingGame } from '@/utils/homeSummary';
import { localDate, nextTrainingSession } from './sessionBuilder';
import BodyLayer from './BodyLayer';
import { useTrainingSessions } from './useTrainingSessions';
import type { TrainingSession } from './types';

/**
 * The training planner on the Pelit tab and on the basic Home (plan section 3,
 * A6), both behind the `training` flag (the caller decides):
 * - `TrainingWeekStrip` ("Tällä viikolla" / "Seuraavaksi"): the next training
 *   and the next game side by side, with dates; a tap opens the session's
 *   Practice Card / the game.
 * - `NextTrainingCard` (basic layout, the light version): the next training
 *   as one row that opens its Practice Card (attendance included). No editing:
 *   building sessions is in the full view only.
 */

const PracticeCard = lazyModal(() => import('./PracticeCard'), { warm: false });
const SessionEditor = lazyModal(() => import('./SessionEditor'), { warm: false });

/** "Today" / "Tomorrow" / "Tue 8.12." for a YYYY-MM-DD date. */
export function dayLabel(t: TFunction, date: string, today: string, locale?: string): string {
  if (date === today) return t('training.week.today', 'Today');
  const next = new Date(`${today}T12:00:00`);
  next.setDate(next.getDate() + 1);
  if (date === localDate(next)) return t('training.week.tomorrow', 'Tomorrow');
  return new Intl.DateTimeFormat(locale || undefined, { weekday: 'short', day: 'numeric', month: 'numeric' }).format(new Date(`${date}T12:00:00`));
}

/** Monday of the week a YYYY-MM-DD date falls in (Finnish weeks start on Monday). */
function weekStart(date: string): string {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return localDate(d);
}

/**
 * The strip's heading (owner 2026-12-05): "This week" when both the next
 * training and the next game fall in the current week, else "Up next". The
 * tiles always show the dates.
 */
export function stripHeading(t: TFunction, today: string, trainingDate?: string | null, gameDate?: string | null): string {
  const week = weekStart(today);
  const thisWeek = !!trainingDate && !!gameDate && weekStart(trainingDate) === week && weekStart(gameDate) === week;
  return thisWeek ? t('training.week.title', 'This week') : t('training.week.upNext', 'Up next');
}

/**
 * The next session and its Practice Card. The card shows the stored session by
 * id, so attendance marked on it shows at once; `allowEdit` adds the card's
 * Edit (the session editor), off in the basic layout.
 */
function useNextTraining(t: TFunction, teamId: string | null, allowEdit: boolean) {
  const { sessions, save, remove } = useTrainingSessions();
  const { showToast } = useToast();
  const [cardId, setCardId] = useState<string | null>(null);
  const [editing, setEditing] = useState<TrainingSession | null>(null);
  const next = useMemo(() => nextTrainingSession(sessions, new Date(), teamId), [sessions, teamId]);
  const cardSession = cardId ? sessions.find((s) => s.id === cardId) : undefined;

  const host = (
    <BodyLayer>
      {cardSession && (
        <PracticeCard
          session={cardSession}
          onChange={async (s) => !!(await save(s))}
          onEdit={allowEdit ? () => setEditing(cardSession) : undefined}
          onClose={() => setCardId(null)}
          active={!editing}
        />
      )}
      {editing && (
        <SessionEditor
          session={editing}
          isNew={false}
          onSave={async (s) => {
            const ok = !!(await save(s));
            if (!ok) showToast(t('training.session.saveFailed', 'Could not save the session. Try again.'), 'error');
            return ok;
          }}
          onDelete={async (id) => {
            const ok = await remove(id);
            if (ok && id === cardId) setCardId(null);
            return ok;
          }}
          onClose={() => setEditing(null)}
        />
      )}
    </BodyLayer>
  );
  return { next, open: (id: string) => setCardId(id), host };
}

const capitalized = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

/** "Tomorrow 17:30" / "Tue 8.12. 17:30" (the first letter up: Finnish weekdays are lower case). */
function sessionWhen(t: TFunction, s: TrainingSession, today: string, locale?: string): string {
  return capitalized([dayLabel(t, s.date, today, locale), s.startTime || null].filter(Boolean).join(' '));
}

const TILE = `s1-raised flex min-h-[100px] w-full min-w-0 flex-col gap-1 rounded-[18px] p-3 text-left ${HOME_FOCUS}`;

export function TrainingWeekStrip({
  t,
  locale,
  teamScope,
  nextGame,
  onOpenGame,
  onOpenTrainingTab,
}: {
  t: TFunction;
  locale?: string;
  /** The Home team choice ('all' or a team id): the next training of that team. */
  teamScope?: string;
  nextGame: HomeUpcomingGame | null | undefined;
  onOpenGame?: (id: string) => void;
  /** With no session planned, the training tile opens the Treenit (Training) tab. */
  onOpenTrainingTab?: () => void;
}) {
  const teamId = teamScope && teamScope !== 'all' ? teamScope : null;
  const { next, open, host } = useNextTraining(t, teamId, true);
  const today = localDate();

  return (
    <section className={`${HOME_CARD} flex flex-col gap-2.5 p-3`} aria-labelledby="this-week-title" data-testid="training-week-strip">
      <h2 id="this-week-title" className="px-1 text-xs font-semibold uppercase tracking-[0.09em] text-ink-3">
        {stripHeading(t, today, next?.date, nextGame?.date)}
      </h2>
      <div className="grid grid-cols-2 gap-2.5">
        {next ? (
          <button type="button" className={TILE} onClick={() => open(next.id)} data-testid="week-next-training">
            <span className="flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-[0.06em] text-action">
              <HiOutlineClipboardDocumentList className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
              {t('training.week.training', 'Training')}
            </span>
            <span className="text-[16px] font-bold leading-tight text-ink">{sessionWhen(t, next, today, locale)}</span>
            <span className="line-clamp-2 text-[14px] leading-snug text-ink-2">{next.theme || t('training.sessions.untitled', 'Training session')}</span>
          </button>
        ) : (
          <button
            type="button"
            className={TILE}
            onClick={onOpenTrainingTab}
            disabled={!onOpenTrainingTab}
            data-testid="week-no-training"
          >
            <span className="flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-[0.06em] text-ink-3">
              <HiOutlineClipboardDocumentList className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
              {t('training.week.training', 'Training')}
            </span>
            <span className="text-[15px] leading-snug text-ink-2">{t('training.week.noTraining', 'No session planned')}</span>
            {onOpenTrainingTab && (
              <span className="mt-auto flex items-center gap-1 text-[14px] font-semibold text-ink">
                {t('training.week.plan', 'Plan one')}
                <HiOutlineChevronRight className="h-4 w-4" aria-hidden="true" />
              </span>
            )}
          </button>
        )}
        {nextGame ? (
          <button
            type="button"
            className={TILE}
            onClick={() => onOpenGame?.(nextGame.id)}
            disabled={!onOpenGame}
            data-testid="week-next-game"
          >
            <span className="flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-[0.06em] text-action">
              <HiOutlineFlag className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
              {t('training.week.game', 'Game')}
            </span>
            <span className="text-[16px] font-bold leading-tight text-ink">
              {capitalized([dayLabel(t, nextGame.date, today, locale), nextGame.time || null].filter(Boolean).join(' '))}
            </span>
            <span className="line-clamp-2 text-[14px] leading-snug text-ink-2">
              {t('training.week.vs', 'vs {{opponent}}', { opponent: nextGame.opponent })}
            </span>
          </button>
        ) : (
          <div className={`${TILE} cursor-default`} data-testid="week-no-game">
            <span className="flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-[0.06em] text-ink-3">
              <HiOutlineFlag className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
              {t('training.week.game', 'Game')}
            </span>
            <span className="text-[15px] leading-snug text-ink-2">{t('training.week.noGame', 'No game booked')}</span>
          </div>
        )}
      </div>
      {host}
    </section>
  );
}

/** Basic layout: the next training as one row; nothing when none is planned. */
export function NextTrainingCard({ t, locale }: { t: TFunction; locale?: string }) {
  const { next, open, host } = useNextTraining(t, null, false);
  if (!next) return host;
  const today = localDate();
  return (
    <>
      <div className={`${HOME_CARD} flex flex-col`}>
        <button
          type="button"
          onClick={() => open(next.id)}
          className={`group/row relative flex min-h-[64px] w-full items-center gap-3.5 rounded-[22px] pl-4 pr-4 text-left transition-colors hover:bg-white/[0.04] active:bg-white/[0.06] ${HOME_FOCUS}`}
          data-testid="basic-next-training"
        >
          <HiOutlineClipboardDocumentList className="h-[22px] w-[22px] flex-shrink-0 text-action" aria-hidden="true" />
          <span className="min-w-0 flex-1 py-2.5">
            <span className="block text-[13px] font-semibold uppercase tracking-[0.06em] text-ink-3">{t('training.week.nextTraining', 'Next training')}</span>
            <span className="block truncate text-base font-semibold leading-snug text-ink">
              {[sessionWhen(t, next, today, locale), next.theme].filter(Boolean).join(' · ')}
            </span>
          </span>
          <HiOutlineChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3" aria-hidden="true" />
        </button>
      </div>
      {host}
    </>
  );
}
