'use client';

import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiCheck, HiPlus } from 'react-icons/hi2';
import { useToast } from '@/contexts/ToastProvider';
import BottomSheet from '@/components/BottomSheet';
import { subtextStyle } from '@/styles/modalStyles';
import { addTargets, sessionHasDrill, withDrillAdded } from './libraryActions';
import { blocksTotalMinutes, localDate } from './sessionBuilder';
import { useTrainingSessions } from './useTrainingSessions';
import type { Drill, TrainingSession } from './types';
import { formatClock } from '@/utils/localeFormat';

/** Upcoming sessions listed before the list scrolls (the sheet stays a sheet). */
const ROWS_MAX = 12;

/**
 * "+ Lisää harjoitustapahtumaan" from a drill's read view (r5 design 5): the
 * upcoming planned practice sessions, soonest first - a tap adds the drill
 * there as a harjoite copy and says so - and "+ Uusi harjoitustapahtuma",
 * which opens a new session with the drill in it (the caller's editor).
 * A session that already has the drill says "Jo mukana" and is not offered.
 */
export default function AddToSessionSheet({
  drill,
  locale,
  onClose,
  onNewSession,
}: {
  drill: Drill;
  locale?: string;
  onClose: () => void;
  /** Opens a new practice session with the drill in it; absent = no "new" row. */
  onNewSession?: () => void;
}) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const { sessions, isLoading, save } = useTrainingSessions();
  const [busy, setBusy] = useState<string | null>(null);
  const today = localDate();
  const targets = useMemo(() => addTargets(sessions, today).slice(0, ROWS_MAX), [sessions, today]);
  const weekday = useMemo(() => new Intl.DateTimeFormat(locale || undefined, { weekday: 'short' }), [locale]);
  const dayMonth = (date: string) => {
    const [, m, d] = date.split('-').map(Number);
    return `${d}.${m}.`;
  };
  const when = (s: TrainingSession) => `${weekday.format(new Date(`${s.date}T12:00:00`))} ${dayMonth(s.date)}`;

  const add = async (session: TrainingSession) => {
    if (busy) return;
    setBusy(session.id);
    const saved = await save(withDrillAdded(session, drill));
    setBusy(null);
    if (!saved) {
      showToast(t('training.session.saveFailed', 'Could not save the practice session. Try again.'), 'error');
      return;
    }
    showToast(t('training.detail.added', 'Added to {{when}}.', { when: [when(session), session.theme?.trim()].filter(Boolean).join(' · ') }), 'success');
    onClose();
  };

  const row =
    's1-raised flex min-h-[64px] w-full items-center gap-3 rounded-[16px] px-3 py-2.5 text-left disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';

  return (
    <BottomSheet
      title={t('training.detail.add', 'Add to a practice session')}
      subtitle={<p className={`${subtextStyle} truncate`}>{drill.name}</p>}
      onClose={onClose}
      layer="takeover"
      phoneBack="modal"
      testId="add-to-session"
      footer={
        onNewSession && (
          <button type="button" onClick={onNewSession} className={`${row} border border-dashed border-white/20 shadow-none!`} data-testid="add-to-session-new">
            <span className="flex h-10 w-14 flex-shrink-0 items-center justify-center">
              <HiPlus className="h-6 w-6 text-action" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[16px] font-bold leading-snug text-ink">{t('training.detail.newSession', 'New practice session')}</span>
              <span className="block text-[13px] leading-snug text-ink-3">{t('training.detail.newSessionHint', 'With this drill in it')}</span>
            </span>
          </button>
        )
      }
    >
      <ul className="flex flex-col gap-2" aria-label={t('training.detail.upcoming', 'Upcoming practice sessions')}>
        {targets.map((s) => {
          const has = sessionHasDrill(s, drill.id);
          const count = s.blocks.length;
          return (
            <li key={s.id}>
              <button type="button" onClick={() => void add(s)} disabled={has || !!busy} className={row} data-testid="add-to-session-row">
                <span className="flex w-14 flex-shrink-0 flex-col items-center rounded-[14px] bg-white/[0.06] py-1.5 leading-none">
                  <span className="text-[12px] font-bold uppercase tracking-[0.08em] text-ink-3">{weekday.format(new Date(`${s.date}T12:00:00`))}</span>
                  <span className="mt-1 font-display text-[20px] font-extrabold text-ink">{dayMonth(s.date)}</span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[16px] font-bold leading-snug text-ink">
                    {[formatClock(s.startTime), s.theme?.trim() || t('training.detail.practice', 'Practice session')].filter(Boolean).join(' · ')}
                  </span>
                  <span className="block truncate text-[13px] leading-snug text-ink-3">
                    {count === 0
                      ? t('training.sessions.noDrillsYet', 'No drills yet')
                      : [
                          t('training.sessions.drillCount', '{{count}} drills', { count }),
                          t('training.drills.minutesShort', '{{n}} min', { n: blocksTotalMinutes(s.blocks) }),
                        ].join(' · ')}
                  </span>
                </span>
                {has ? (
                  <span className="flex flex-shrink-0 items-center gap-1 text-[13px] font-semibold text-ink-3" data-testid="add-to-session-has">
                    <HiCheck className="h-4 w-4" aria-hidden="true" />
                    {t('training.detail.alreadyIn', 'Already in')}
                  </span>
                ) : (
                  <HiPlus className="h-6 w-6 flex-shrink-0 text-action" aria-hidden="true" />
                )}
              </button>
            </li>
          );
        })}
        {!isLoading && targets.length === 0 && (
          <li className={`${subtextStyle} px-1 py-2`} data-testid="add-to-session-none">
            {t('training.detail.noUpcoming', 'No practice sessions planned yet.')}
          </li>
        )}
      </ul>
    </BottomSheet>
  );
}
