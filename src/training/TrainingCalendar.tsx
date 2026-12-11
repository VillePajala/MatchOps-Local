'use client';

import React, { useMemo, useState } from 'react';
import type { TFunction } from 'i18next';
import { HiChevronLeft, HiChevronRight, HiFlag, HiOutlineCalendarDays, HiPlus, HiXMark } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { appLocale, formatAppDateRange } from '@/utils/localeFormat';
import {
  MODAL_BACKDROP_BLOCKING,
  Z_LAYER,
  dialogTitleStyle,
  groupedListStyle,
  secondaryButtonStyle,
  segmentSelectedStyle,
  segmentStyle,
  segmentTrackStyle,
  wizardCloseButtonStyle,
} from '@/styles/modalStyles';
import {
  addDays,
  calendarMarks,
  dayAction,
  isoWeekNumber,
  monthGrid,
  noonOf,
  shiftMonth,
  weekDates,
  type CalendarGame,
  type CalendarMark,
} from './calendar';
import BodyLayer from './BodyLayer';
import type { TrainingSchedule, TrainingSession, TrainingSlot } from './types';

/**
 * The Treenit calendar (owner 2026-12-07, plan section 13.10 #25 / #26): a
 * month view and a week view (the last choice remembered on the device), the
 * practices, the games and - with regular slots - the slot days with nothing
 * planned yet, so the week's load shows at a glance. Monday first; today
 * marked; the day and month names in the app's language.
 *
 * Tapping a day: its one practice opens; one unplanned slot plans it; an
 * empty day plans a practice on that date; anything else opens the day's list
 * (practices, games, unplanned slots and "Plan a practice session").
 */

export type CalendarView = 'month' | 'week';
const VIEW_KEY = 'matchops.training.calendarView';

/** The last view chosen on this device (month by default). */
export function storedCalendarView(): CalendarView {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(VIEW_KEY) === 'week' ? 'week' : 'month';
  } catch {
    return 'month';
  }
}
export function storeCalendarView(view: CalendarView) {
  try {
    window.localStorage.setItem(VIEW_KEY, view);
  } catch {
    // Storage refused (private mode): the choice lasts for this visit only.
  }
}

export interface TrainingCalendarProps {
  t: TFunction;
  locale?: string;
  today: string;
  sessions: readonly TrainingSession[];
  games: readonly CalendarGame[];
  schedule: TrainingSchedule;
  onOpenPractice: (session: TrainingSession) => void;
  onPlanDate: (date: string) => void;
  onPlanSlot: (date: string, slot: TrainingSlot) => void;
  onOpenGame?: (id: string) => void;
  /** "Lisää harjoitusvuorot": opens the training settings at the slots. */
  onAddSlots: () => void;
  /**
   * Month or week, chosen outside (the Treenit tab's one "Month · Week · List"
   * control, U20). Without it the calendar shows its own Month / Week control.
   */
  view?: CalendarView;
  /**
   * The Tapahtumat page's compact month (r5 design 4): shorter day cells and
   * a one-line legend, so the hero card and the agenda stay on screen.
   */
  compact?: boolean;
}

const capitalized = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

/** The mark glyphs: a filled dot = practice (green once held), a flag = game, a dashed ring = not planned yet. */
function MarkGlyph({ kind, done = false, className = '' }: { kind: CalendarMark['kind']; done?: boolean; className?: string }) {
  if (kind === 'game') return <HiFlag className={`h-[11px] w-[11px] flex-shrink-0 text-ink-2 ${className}`} aria-hidden="true" />;
  if (kind === 'unplanned')
    return <span className={`h-[10px] w-[10px] flex-shrink-0 rounded-full border-[1.5px] border-dashed border-ink-2 ${className}`} aria-hidden="true" />;
  return <span className={`h-2 w-2 flex-shrink-0 rounded-full ${done ? 'bg-win' : 'bg-ink'} ${className}`} aria-hidden="true" data-done={done ? 'true' : undefined} />;
}

/** A practice mark that was held (r5: done = a green dot). */
const isDone = (m: CalendarMark) => m.kind === 'practice' && m.session.status === 'done';

export default function TrainingCalendar({
  t,
  locale,
  today,
  sessions,
  games,
  schedule,
  onOpenPractice,
  onPlanDate,
  onPlanSlot,
  onOpenGame,
  onAddSlots,
  view: chosenView,
  compact = false,
}: TrainingCalendarProps) {
  const [ownView, setView] = useState<CalendarView>(storedCalendarView);
  const view = chosenView ?? ownView;
  /** Any date inside the month / week on screen. */
  const [cursor, setCursor] = useState(today);
  // On a new view (chosen here or outside), the week view opens on today's week when today is in the month on screen.
  const [shownView, setShownView] = useState(view);
  if (shownView !== view) {
    setShownView(view);
    if (view === 'week' && cursor.slice(0, 7) === today.slice(0, 7)) setCursor(today);
  }
  const [dayList, setDayList] = useState<string | null>(null);
  const intlLocale = appLocale(locale);

  const year = Number(cursor.slice(0, 4));
  const month = Number(cursor.slice(5, 7)) - 1;
  const weeks = useMemo(() => (view === 'month' ? monthGrid(year, month) : [weekDates(cursor)]), [view, year, month, cursor]);
  const first = weeks[0][0];
  const last = weeks[weeks.length - 1][6];
  const marks = useMemo(() => calendarMarks(sessions, games, schedule, first, last, today), [sessions, games, schedule, first, last, today]);
  const anyDone = useMemo(() => [...marks.values()].some((day) => day.some(isDone)), [marks]);

  const fmt = useMemo(
    () => ({
      weekdayShort: new Intl.DateTimeFormat(intlLocale, { weekday: 'short' }),
      dayLong: new Intl.DateTimeFormat(intlLocale, { weekday: 'long', day: 'numeric', month: 'long' }),
      dayShort: new Intl.DateTimeFormat(intlLocale, { weekday: 'short', day: 'numeric', month: 'numeric' }),
      dayMonth: new Intl.DateTimeFormat(intlLocale, { day: 'numeric', month: 'numeric' }),
      month: new Intl.DateTimeFormat(intlLocale, { month: 'long', year: 'numeric' }),
    }),
    [intlLocale],
  );
  const weekdayNames = useMemo(() => weekDates(today).map((d) => fmt.weekdayShort.format(noonOf(d))), [fmt, today]);

  const isCurrent = view === 'month' ? cursor.slice(0, 7) === today.slice(0, 7) : weekDates(cursor)[0] === weekDates(today)[0];
  const title =
    view === 'month'
      ? capitalized(fmt.month.format(noonOf(cursor)))
      : t('training.calendar.weekTitle', 'Week {{n}} · {{range}}', {
          n: isoWeekNumber(first),
          range: formatAppDateRange(first, last, locale),
        });

  const step = (delta: -1 | 1) => {
    if (view === 'week') setCursor(addDays(cursor, 7 * delta));
    else {
      const m = shiftMonth(year, month, delta);
      setCursor(`${m.year}-${String(m.month + 1).padStart(2, '0')}-01`);
    }
  };
  // The cursor follows in the render above (the week view opens on today's week).
  const chooseView = (next: CalendarView) => {
    setView(next);
    storeCalendarView(next);
  };

  const markText = (m: CalendarMark): string => {
    // A tight cell (owner 2026-12-10, W): the time and the theme only, never the word "harjoitustapahtuma"
    // (the glyph, the day sheet's label and the accessible name say it). The word only when there is neither.
    if (m.kind === 'practice') return [m.time, m.session.theme?.trim()].filter(Boolean).join(' · ') || t('training.sessions.untitled', 'Practice session');
    if (m.kind === 'game')
      return [m.time, m.game.opponent ? t('training.week.vs', 'vs {{opponent}}', { opponent: m.game.opponent }) : t('training.week.game', 'Game')]
        .filter(Boolean)
        .join(' · ');
    return [m.time, t('training.calendar.unplanned', 'Not planned')].join(' ');
  };
  const markLabel = (m: CalendarMark): string =>
    m.kind === 'practice'
      ? `${t('training.week.training', 'Practice session')} ${markText(m)}`
      : m.kind === 'game'
        ? `${t('training.week.game', 'Game')} ${markText(m)}`
        : `${t('training.calendar.slot', 'Practice slot')} ${markText(m)}`;
  const dayLabelText = (date: string) => {
    const dayMarks = marks.get(date) ?? [];
    const parts = [capitalized(fmt.dayLong.format(noonOf(date)))];
    if (date === today) parts.push(t('training.week.today', 'Today'));
    parts.push(...dayMarks.map(markLabel));
    return parts.join(', ');
  };

  const tapDay = (date: string) => {
    const action = dayAction(marks.get(date) ?? []);
    if (action.kind === 'open') onOpenPractice(action.session);
    else if (action.kind === 'planSlot') onPlanSlot(date, action.slot);
    else if (action.kind === 'plan') onPlanDate(date);
    else setDayList(date);
  };
  const tapMark = (m: CalendarMark) => {
    if (m.kind === 'practice') onOpenPractice(m.session);
    else if (m.kind === 'unplanned') onPlanSlot(m.date, m.slot);
    else if (onOpenGame) onOpenGame(m.game.id);
    else setDayList(m.date);
  };

  const navButton = 'inline-flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-ink-2 hover:bg-white/[0.06] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';

  return (
    <div className="flex flex-col gap-3" data-testid="training-calendar">
      {!chosenView && (
      <div role="group" aria-label={t('training.calendar.viewLabel', 'Calendar view')} className={segmentTrackStyle}>
        <button type="button" className={view === 'month' ? segmentSelectedStyle : segmentStyle} aria-pressed={view === 'month'} onClick={() => chooseView('month')} data-testid="calendar-month">
          {t('training.calendar.month', 'Month')}
        </button>
        <button type="button" className={view === 'week' ? segmentSelectedStyle : segmentStyle} aria-pressed={view === 'week'} onClick={() => chooseView('week')} data-testid="calendar-week">
          {t('training.calendar.week', 'Week')}
        </button>
      </div>
      )}

      <div className="flex items-center gap-1">
        <button type="button" className={navButton} onClick={() => step(-1)} aria-label={view === 'month' ? t('training.calendar.prevMonth', 'Previous month') : t('training.calendar.prevWeek', 'Previous week')} data-testid="calendar-prev">
          <HiChevronLeft className="h-5 w-5" aria-hidden="true" />
        </button>
        <h3 className="min-w-0 flex-1 truncate text-center text-[16px] font-bold text-ink" aria-live="polite" data-testid="calendar-title">
          {title}
        </h3>
        <button type="button" className={navButton} onClick={() => step(1)} aria-label={view === 'month' ? t('training.calendar.nextMonth', 'Next month') : t('training.calendar.nextWeek', 'Next week')} data-testid="calendar-next">
          <HiChevronRight className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      {!isCurrent && (
        <button type="button" onClick={() => setCursor(today)} className={`${secondaryButtonStyle} min-h-10! self-center px-4! text-sm!`} data-testid="calendar-today">
          {t('training.calendar.backToToday', 'Back to today')}
        </button>
      )}

      {view === 'month' ? (
        <div role="grid" aria-label={title} data-testid="calendar-month-grid">
          <div role="row" className="grid grid-cols-7">
            {weekdayNames.map((name) => (
              <span key={name} role="columnheader" className="pb-1 text-center text-[12px] font-semibold uppercase tracking-[0.04em] text-ink-3">
                {name}
              </span>
            ))}
          </div>
          {weeks.map((week) => (
            <div role="row" key={week[0]} className="grid grid-cols-7">
              {week.map((date) => {
                const dayMarks = marks.get(date) ?? [];
                const inMonth = date.slice(5, 7) === cursor.slice(5, 7);
                const isToday = date === today;
                const shown = dayMarks.slice(0, 3);
                return (
                  <div role="gridcell" key={date} className="min-w-0">
                    <button
                      type="button"
                      onClick={() => tapDay(date)}
                      aria-label={dayLabelText(date)}
                      aria-current={isToday ? 'date' : undefined}
                      className={`flex ${compact ? 'h-[42px] gap-0.5 pt-1' : 'h-[54px] gap-1 pt-1.5'} w-full min-w-0 flex-col items-center rounded-xl transition-colors hover:bg-white/[0.05] active:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action ${inMonth ? '' : 'opacity-40'}`}
                      data-testid="calendar-day"
                      data-date={date}
                    >
                      <span
                        className={`flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[14px] tabular-nums leading-none ${
                          isToday ? 'bg-ink font-bold text-carbon' : 'font-medium text-ink'
                        }`}
                      >
                        {Number(date.slice(8, 10))}
                      </span>
                      <span className="flex h-3 items-center justify-center gap-[3px]">
                        {shown.map((m, i) => (
                          <MarkGlyph key={i} kind={m.kind} done={isDone(m)} />
                        ))}
                        {dayMarks.length > shown.length && <span className="text-[10px] font-bold leading-none text-ink-3">+</span>}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
          <ul className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1 text-[12px] text-ink-3" aria-label={t('training.calendar.legend', 'Legend')} data-testid="calendar-legend">
            <li className="flex items-center gap-1.5">
              <MarkGlyph kind="practice" />
              {t('training.week.training', 'Practice session')}
            </li>
            {anyDone && (
              <li className="flex items-center gap-1.5" data-testid="calendar-legend-done">
                <MarkGlyph kind="practice" done />
                {t('training.hub.held', 'Held')}
              </li>
            )}
            <li className="flex items-center gap-1.5">
              <MarkGlyph kind="game" />
              {t('training.week.game', 'Game')}
            </li>
            {schedule.slots.length > 0 && (
              <li className="flex items-center gap-1.5">
                <MarkGlyph kind="unplanned" />
                {t('training.calendar.unplanned', 'Not planned')}
              </li>
            )}
          </ul>
        </div>
      ) : (
        <ul className={groupedListStyle} aria-label={title} data-testid="calendar-week-list">
          {weeks[0].map((date) => {
            const dayMarks = marks.get(date) ?? [];
            const isToday = date === today;
            return (
              <li
                key={date}
                className={`relative flex ${compact ? 'min-h-[48px] py-1' : 'min-h-[56px] py-1.5'} items-stretch gap-2 pl-3 pr-1 before:absolute before:top-0 before:left-3 before:right-0 before:h-px before:bg-hairline first:before:hidden`}
                data-testid="calendar-week-day"
                data-date={date}
              >
                <button
                  type="button"
                  onClick={() => tapDay(date)}
                  aria-label={dayLabelText(date)}
                  aria-current={isToday ? 'date' : undefined}
                  className="flex w-[52px] flex-shrink-0 flex-col items-start justify-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                >
                  <span className={`text-[13px] font-semibold uppercase ${isToday ? 'text-ink' : 'text-ink-3'}`}>{fmt.weekdayShort.format(noonOf(date))}</span>
                  <span
                    className={`mt-0.5 rounded-full text-[14px] tabular-nums ${isToday ? 'bg-ink px-1.5 font-bold text-carbon' : 'font-medium text-ink-2'}`}
                  >
                    {fmt.dayMonth.format(noonOf(date))}
                  </span>
                </button>
                {/* Polish #8: an empty day has no "+" of its own (seven of them read as noise); the whole
                    row plans a practice on it, as the date does, and one line under the week says so. */}
                {dayMarks.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => onPlanDate(date)}
                    aria-label={t('training.calendar.planOn', 'Plan a practice session on {{date}}', { date: fmt.dayShort.format(noonOf(date)) })}
                    className="min-w-0 flex-1 rounded-xl hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                    data-testid="calendar-week-plan"
                  />
                ) : (
                <span className="flex min-w-0 flex-1 flex-col justify-center gap-1">
                  {dayMarks.map((m, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => tapMark(m)}
                      aria-label={markLabel(m)}
                      className={`flex min-h-10 w-full min-w-0 items-center gap-2 rounded-xl px-2.5 text-left text-[14px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
                        m.kind === 'unplanned'
                          ? 'border-[1.5px] border-dashed border-white/25 text-ink-3 hover:bg-white/[0.04]'
                          : m.kind === 'practice'
                            ? 'bg-white/[0.08] font-semibold text-ink hover:bg-white/[0.11]'
                            : 'text-ink-2 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.14)] hover:bg-white/[0.04]'
                      }`}
                      data-testid={`calendar-mark-${m.kind}`}
                    >
                      <MarkGlyph kind={m.kind} done={isDone(m)} />
                      <span className="min-w-0 flex-1 truncate whitespace-nowrap">{markText(m)}</span>
                    </button>
                  ))}
                </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {view === 'week' && (
        <p className="px-1 pt-2 text-[13px] text-ink-3" data-testid="calendar-week-hint">
          {t('training.calendar.weekTapHint', 'Tap a free day to plan a practice session on it.')}
        </p>
      )}

      {schedule.slots.length === 0 && (
        <button
          type="button"
          onClick={onAddSlots}
          className="flex min-h-12 w-full items-center gap-3 rounded-[16px] px-3 py-2 text-left text-[14px] leading-snug text-ink-2 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.10)] hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
          data-testid="calendar-slots-tip"
        >
          <HiOutlineCalendarDays className="h-5 w-5 flex-shrink-0 text-ink-3" aria-hidden="true" />
          <span className="min-w-0 flex-1">{t('training.calendar.slotsTip', 'Add your practice slots to see the days not planned yet')}</span>
          <HiChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3" aria-hidden="true" />
        </button>
      )}

      {dayList && (
        <BodyLayer>
          <DayListSheet
            t={t}
            title={capitalized(fmt.dayLong.format(noonOf(dayList)))}
            marks={marks.get(dayList) ?? []}
            markText={markText}
            canOpenGame={!!onOpenGame}
            onMark={(m) => {
              setDayList(null);
              tapMark(m);
            }}
            onPlan={() => {
              const date = dayList;
              setDayList(null);
              onPlanDate(date);
            }}
            onClose={() => setDayList(null)}
          />
        </BodyLayer>
      )}
    </div>
  );
}

/** A day with several things on it (#25): its practices, games and unplanned slots, and "Plan a practice session". */
function DayListSheet({
  t,
  title,
  marks,
  markText,
  canOpenGame,
  onMark,
  onPlan,
  onClose,
}: {
  t: TFunction;
  title: string;
  marks: readonly CalendarMark[];
  markText: (m: CalendarMark) => string;
  canOpenGame: boolean;
  onMark: (m: CalendarMark) => void;
  onPlan: () => void;
  onClose: () => void;
}) {
  useEscapeToClose(true, onClose);
  useModalHardwareBack(true, () => {
    onClose();
    return false;
  });
  return (
    <div
      className={`${MODAL_BACKDROP_BLOCKING} ${Z_LAYER.modal} items-end! font-ui text-ink sm:items-center!`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      data-testid="calendar-day-list"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="calendar-day-title"
        className="s1-sheet flex w-full max-w-[480px] flex-col gap-3 rounded-t-[24px] p-4 sm:rounded-[24px]"
        style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}
      >
        <div className="flex items-center gap-3">
          <h2 id="calendar-day-title" className={`${dialogTitleStyle} min-w-0 flex-1`}>
            {title}
          </h2>
          <button type="button" onClick={onClose} aria-label={t('common.close', 'Close')} className={wizardCloseButtonStyle}>
            <HiXMark className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        {marks.length > 0 && (
          <ul className={groupedListStyle}>
            {marks.map((m, i) => {
              const tappable = m.kind !== 'game' || canOpenGame;
              const label =
                m.kind === 'practice'
                  ? t('training.week.training', 'Practice session')
                  : m.kind === 'game'
                    ? t('training.week.game', 'Game')
                    : t('training.calendar.slot', 'Practice slot');
              const body = (
                <>
                  <MarkGlyph kind={m.kind} done={isDone(m)} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] text-ink-3">{label}</span>
                    <span className="block truncate text-[16px] font-semibold text-ink">{markText(m)}</span>
                  </span>
                  {tappable && <HiChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3" aria-hidden="true" />}
                </>
              );
              const rowClass =
                'relative flex min-h-14 w-full items-center gap-3 py-2 pl-4 pr-3 text-left before:absolute before:top-0 before:left-4 before:right-0 before:h-px before:bg-hairline first:before:hidden';
              return (
                <li key={i} className="relative before:absolute before:top-0 before:left-4 before:right-0 before:h-px before:bg-hairline first:before:hidden">
                  {tappable ? (
                    <button
                      type="button"
                      onClick={() => onMark(m)}
                      className={`${rowClass} hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action`}
                      data-testid={`day-list-${m.kind}`}
                    >
                      {body}
                    </button>
                  ) : (
                    <div className={rowClass} data-testid={`day-list-${m.kind}`}>
                      {body}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <button type="button" onClick={onPlan} className={`${secondaryButtonStyle} min-h-12`} data-testid="day-list-plan">
          <HiPlus className="h-5 w-5" aria-hidden="true" />
          {t('training.week.planTraining', 'Plan a practice session')}
        </button>
      </div>
    </div>
  );
}
