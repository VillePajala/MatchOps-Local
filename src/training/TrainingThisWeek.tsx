'use client';

import React, { useCallback, useMemo, useState } from 'react';
import type { TFunction } from 'i18next';
import { HiOutlineChevronRight, HiOutlineClipboardDocumentList, HiOutlineDocumentDuplicate, HiOutlineFlag, HiOutlineLightBulb, HiPlus } from 'react-icons/hi2';
import { HOME_CARD, HOME_FOCUS } from '@/components/HomeDashboard';
import { lazyModal } from '@/components/lazyModal';
import { useToast } from '@/contexts/ToastProvider';
import type { HomeUpcomingGame } from '@/utils/homeSummary';
import {
  localDate,
  nextSessionDefaults,
  nextTrainingSession,
  previousPracticeWithDrills,
  sessionForSlot,
  sessionFromPrevious,
} from './sessionBuilder';
import { reminderComesFirst, slotReminder, type SlotReminder } from './calendar';
import { useTrainingSettings } from './useTrainingSettings';
import BodyLayer from './BodyLayer';
import ChoiceSheet from './ChoiceSheet';
import { useTrainingSessions } from './useTrainingSessions';
import { heroItem, isPracticeToday } from './practiceHub';
import PracticeHero, { RunRootBackGuard, RunningPracticeChip, useLiveRun } from './PracticeHero';
import type { TrainingSchedule, TrainingSession } from './types';

/**
 * The training planner on the Pelit tab and on the basic Home (plan section 3,
 * A6), both behind the `training` flag (the caller decides):
 * - `TrainingWeekStrip` (the Pelit tab; owner 2026-12-06 #1 and 2026-12-07,
 *   plan section 13.10): ONE slim training row - a slot reminder, "ti 18:00 ·
 *   <theme>" (opens the Practice Card) or "Plan a practice session" (a new one with
 *   the previous practice's defaults) - and a slim game row only for an
 *   upcoming game that the dashboard's next-match card does not show. The
 *   two-tile "Tällä viikolla" / "Seuraavaksi" strip is gone.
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

/**
 * The next session and its Practice Card. The card shows the stored session by
 * id, so attendance marked on it shows at once; `allowEdit` adds the card's
 * Edit (the session editor), off in the basic layout.
 */
function useNextTraining(t: TFunction, allowEdit: boolean, runGuardOff = false) {
  const { sessions, save, remove } = useTrainingSessions();
  const { schedule } = useTrainingSettings();
  const { showToast } = useToast();
  const [cardId, setCardId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ session: TrainingSession; isNew: boolean } | null>(null);
  const cardSession = cardId ? sessions.find((s) => s.id === cardId) : undefined;
  // A practice left running (or ended, not saved) on this device: "Treeni käynnissä" (owner 2026-12-11).
  const live = useLiveRun(sessions);
  // That practice has its own row: the "next practice" is the one after it (r36 owner review).
  const runningId = live?.session.id ?? null;
  const next = useMemo(() => nextTrainingSession(sessions, new Date(), runningId), [sessions, runningId]);
  const chip = cardSession ? null : <RunningPracticeChip t={t} live={live} onOpen={setCardId} testId="home-running-practice" />;

  // D2 (final review S3): back on Home while the practice runs reopens its run view.
  const reopenRun = useCallback(() => {
    if (runningId) setCardId(runningId);
  }, [runningId]);
  const host = (
    <BodyLayer>
      {live?.kind === 'running' && <RunRootBackGuard active={!cardSession && !runGuardOff} onReopen={reopenRun} />}
      {cardSession && (
        <PracticeCard
          session={cardSession}
          onChange={async (s) => !!(await save(s))}
          onEdit={allowEdit ? () => setEditing({ session: cardSession, isNew: false }) : undefined}
          onClose={() => setCardId(null)}
          active={!editing}
        />
      )}
      {editing && (
        <SessionEditor
          session={editing.session}
          isNew={editing.isNew}
          onSave={async (s) => {
            const ok = !!(await save(s));
            if (!ok) showToast(t('training.session.saveFailed', 'Could not save the practice session. Try again.'), 'error');
            return ok;
          }}
          onDelete={
            editing.isNew
              ? undefined
              : async (id) => {
                  const ok = await remove(id);
                  if (ok && id === cardId) setCardId(null);
                  // Same feedback as the Treenit tab (release review T13).
                  if (!ok) showToast(t('training.session.deleteFailed', 'Could not delete the practice session. Try again.'), 'error');
                  return ok;
                }
          }
          onClose={() => setEditing(null)}
        />
      )}
    </BodyLayer>
  );
  /** A new session from the previous practice's defaults (plan section 13 #6). */
  const startNew = () => setEditing({ session: nextSessionDefaults(sessions, localDate(), schedule), isNew: true });
  /** A new practice for a slot date (#26), with the previous practice's harjoitteet when asked. */
  const planSlot = (reminder: SlotReminder, fromPrevious: boolean) => {
    const occurrence = { date: reminder.date, slot: reminder.slot };
    const session = (fromPrevious ? sessionFromPrevious(sessions, occurrence) : null) ?? sessionForSlot(sessions, occurrence);
    setEditing({ session, isNew: true });
  };
  return {
    next,
    sessions,
    schedule,
    open: (id: string) => setCardId(id),
    edit: (session: TrainingSession) => setEditing({ session, isNew: false }),
    startNew,
    planSlot,
    host,
    chip,
    runningId,
  };
}

const capitalized = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

/** "Tomorrow 17:30" / "Tue 8.12. 17:30" (the first letter up: Finnish weekdays are lower case). */
function sessionWhen(t: TFunction, s: TrainingSession, today: string, locale?: string): string {
  return capitalized([dayLabel(t, s.date, today, locale), s.startTime || null].filter(Boolean).join(' '));
}

/**
 * The slim row's "when" (plan section 13 #1): "Today 18:00", "Tomorrow",
 * "ti 18:00" within the next six days, else "ti 15.12. 18:00".
 */
export function slimWhen(t: TFunction, s: Pick<TrainingSession, 'date' | 'startTime'>, today: string, locale?: string): string {
  const days = Math.round((Date.parse(`${s.date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
  const day =
    days >= 2 && days <= 6
      ? new Intl.DateTimeFormat(locale || undefined, { weekday: 'short' }).format(new Date(`${s.date}T12:00:00`))
      : dayLabel(t, s.date, today, locale);
  return [day, s.startTime || null].filter(Boolean).join(' ');
}

/** One slim Home row (owner 2026-12-06 #1 / 2026-12-07): one line, cut with an ellipsis, never wraps. */
const SLIM_ROW = `flex min-h-[48px] w-full min-w-0 items-center gap-3 px-4 text-left transition-colors hover:bg-white/[0.04] active:bg-white/[0.06] ${HOME_FOCUS}`;

/**
 * The Home training row's text and what a tap does (plan section 13.10 #26):
 * an unplanned slot before the next planned practice reminds the day before
 * ("Huomenna ti 17:00 – harjoitustapahtumaa ei ole vielä suunniteltu ·
 * Suunnittele") and on the day ("Tänään 17:00 – suunnittele tai käytä viime
 * kerran pohjaa"); else the next practice ("ti 18:00 · <teema>", or only the
 * time when it has no theme); else "Suunnittele harjoitustapahtuma".
 */
export type TrainingRowState =
  | { kind: 'reminder'; reminder: SlotReminder; hasPrevious: boolean }
  | { kind: 'session'; session: TrainingSession }
  | { kind: 'none' };

export function trainingRowState(
  sessions: readonly TrainingSession[],
  schedule: TrainingSchedule,
  now: Date = new Date(),
  runningId?: string | null,
): TrainingRowState {
  const next = nextTrainingSession(sessions, now, runningId);
  const reminder = slotReminder(schedule, sessions, now);
  if (reminder && reminderComesFirst(reminder, next)) {
    return { kind: 'reminder', reminder, hasPrevious: !!previousPracticeWithDrills(sessions, reminder.date) };
  }
  return next ? { kind: 'session', session: next } : { kind: 'none' };
}

export function trainingRowText(t: TFunction, state: TrainingRowState, today: string, locale?: string): string {
  if (state.kind === 'session') {
    // The slim row (owner 2026-12-10, W): the time and the theme only, never the word "harjoitustapahtuma".
    return [slimWhen(t, state.session, today, locale), state.session.theme?.trim()].filter(Boolean).join(' · ');
  }
  if (state.kind === 'none') return t('training.week.planTraining', 'Plan a practice session');
  const { reminder, hasPrevious } = state;
  if (reminder.kind === 'tomorrow') {
    const day = new Intl.DateTimeFormat(locale || undefined, { weekday: 'short' }).format(new Date(`${reminder.date}T12:00:00`));
    return t('training.reminder.tomorrow', 'Tomorrow {{day}} {{time}} – no practice session planned yet · Plan', { day, time: reminder.slot.start });
  }
  return hasPrevious
    ? t('training.reminder.todayOrPrevious', "Today {{time}} – plan it or use last time's as a base", { time: reminder.slot.start })
    : t('training.reminder.today', 'Today {{time}} – no practice session planned yet · Plan', { time: reminder.slot.start });
}

/**
 * The reminder as SHOWN on the row (release review U4): the day and time, then
 * the action ("Huomenna 17:30: suunnittele"). The action is shown from 360 px
 * up; on a 320 px phone the row keeps the day and time whole and its dashed
 * "not planned" ring says the rest. The full sentence (trainingRowText) stays
 * the row's accessible name.
 */
export function reminderShortText(t: TFunction, state: Extract<TrainingRowState, { kind: 'reminder' }>): { when: string; action: string } {
  const time = state.reminder.slot.start;
  // Today with an earlier practice too: the sheet behind the row offers "use last time's".
  const when = state.reminder.kind === 'tomorrow'
    ? t('training.reminder.tomorrowShort', 'Tomorrow {{time}}', { time })
    : t('training.reminder.todayShort', 'Today {{time}}', { time });
  return { when, action: t('training.reminder.planShort', 'plan it') };
}

/**
 * Whether the Pelit tab shows the training row at all (owner 2026-12-09,
 * release review U5): only for a coach who uses Treenit - at least one
 * practice or one practice slot. Everyone else finds Treenit on its tab, and a
 * coach who never plans practices in the app gets no training row above the
 * next match.
 */
export function showsTrainingRow(sessions: readonly TrainingSession[], schedule: TrainingSchedule): boolean {
  return sessions.length > 0 || schedule.slots.length > 0;
}

/**
 * The Pelit tab's training row (owner 2026-12-07): ALWAYS one slim row for
 * the training - never the two-tile strip - and under it one slim game row
 * only when there is an upcoming game that the dashboard's next-match card
 * does not already show (the game is shown once; never an empty "no game"
 * tile).
 */
export function TrainingWeekStrip({
  t,
  locale,
  nextGame,
  onOpenGame,
  gameOnCard = false,
}: {
  t: TFunction;
  locale?: string;
  nextGame: HomeUpcomingGame | null | undefined;
  onOpenGame?: (id: string) => void;
  /** The dashboard's next-match card shows the next game: no game row here. */
  gameOnCard?: boolean;
}) {
  const { sessions, schedule, open, edit, startNew, planSlot, host, chip, runningId } = useNextTraining(t, true);
  const [choosing, setChoosing] = useState<SlotReminder | null>(null);
  const today = localDate();
  const state = useMemo(() => trainingRowState(sessions, schedule, new Date(), runningId), [sessions, schedule, runningId]);
  const text = trainingRowText(t, state, today, locale);
  const short = state.kind === 'reminder' ? reminderShortText(t, state) : null;
  const showGame = !!nextGame && !gameOnCard;
  const choosingSheet = choosing && (
    <BodyLayer>
      <PlanSlotSheet
        t={t}
        title={trainingRowText(t, { kind: 'reminder', reminder: choosing, hasPrevious: false }, today, locale).split(' – ')[0]}
        previous={previousPracticeWithDrills(sessions, choosing.date)}
        locale={locale}
        onPlan={() => {
          setChoosing(null);
          planSlot(choosing, false);
        }}
        onUsePrevious={() => {
          setChoosing(null);
          planSlot(choosing, true);
        }}
        onClose={() => setChoosing(null)}
      />
    </BodyLayer>
  );
  // U5: no row for a coach who has neither a practice nor a slot. (The Practice
  // Card / editor host stays mounted: a session just deleted from it closes cleanly.)
  if (!showsTrainingRow(sessions, schedule)) {
    return (
      <>
        {chip}
        {host}
      </>
    );
  }

  // A practice day (r5 design 4): the practice as a hero card, like the next-match card below it.
  const hero = heroItem(sessions, schedule, new Date(), runningId);
  if (hero && isPracticeToday(hero)) {
    return (
      <>
        {chip}
        <PracticeHero
          t={t}
          locale={locale}
          item={hero}
          testId="home-practice-hero"
          onOpen={() => hero.kind === 'session' && open(hero.session.id)}
          onEdit={hero.kind === 'session' ? () => edit(hero.session) : undefined}
          onPlan={
            hero.kind === 'slot'
              ? () => {
                  const reminder: SlotReminder = { kind: 'today', date: hero.occurrence.date, slot: hero.occurrence.slot };
                  if (previousPracticeWithDrills(sessions, reminder.date)) setChoosing(reminder);
                  else planSlot(reminder, false);
                }
              : undefined
          }
        />
        {showGame && nextGame && (
          <section className={`${HOME_CARD} flex flex-col overflow-hidden`}>
            <NextGameRow t={t} locale={locale} game={nextGame} today={today} onOpenGame={onOpenGame} />
          </section>
        )}
        {choosingSheet}
        {host}
      </>
    );
  }

  const tap = () => {
    if (state.kind === 'session') open(state.session.id);
    else if (state.kind === 'none') startNew();
    else if (state.reminder.kind === 'today' && state.hasPrevious) setChoosing(state.reminder);
    else planSlot(state.reminder, false);
  };

  return (
    <>
      {chip}
      <section className={`${HOME_CARD} flex flex-col overflow-hidden`} data-testid="training-week-strip">
        <button
          type="button"
          onClick={tap}
          aria-label={state.kind === 'session' ? `${t('training.week.nextTraining', 'Next practice')}: ${text}` : text}
          className={`${SLIM_ROW} rounded-[22px]`}
          data-testid="week-training-row"
          data-state={state.kind === 'reminder' ? `reminder-${state.reminder.kind}` : state.kind}
        >
          {state.kind === 'reminder' ? (
            // The calendar's "not planned" mark (a dashed ring): the row says it before its words do.
            <span className="mx-px h-[18px] w-[18px] flex-shrink-0 rounded-full border-2 border-dashed border-ink-2" aria-hidden="true" data-testid="week-training-unplanned" />
          ) : (
            <HiOutlineClipboardDocumentList className={`h-5 w-5 flex-shrink-0 ${state.kind === 'session' ? 'text-ink-2' : 'text-ink-3'}`} aria-hidden="true" />
          )}
          <span className={`min-w-0 flex-1 truncate whitespace-nowrap text-[15px] font-semibold ${state.kind === 'none' ? 'text-ink-2' : 'text-ink'}`}>
            {short ? (
              <>
                {short.when}
                <span className="hidden min-[360px]:inline" data-testid="week-reminder-action">: {short.action}</span>
              </>
            ) : (
              text
            )}
          </span>
          <HiOutlineChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3" aria-hidden="true" />
        </button>
        {showGame && nextGame && <NextGameRow t={t} locale={locale} game={nextGame} today={today} onOpenGame={onOpenGame} divided />}
        {choosingSheet}
        {host}
      </section>
    </>
  );
}

/** The slim game row under the training row (a game the next-match card does not show). */
function NextGameRow({
  t,
  locale,
  game,
  today,
  onOpenGame,
  divided = false,
}: {
  t: TFunction;
  locale?: string;
  game: HomeUpcomingGame;
  today: string;
  onOpenGame?: (id: string) => void;
  divided?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpenGame?.(game.id)}
      disabled={!onOpenGame}
      className={`${SLIM_ROW} relative ${divided ? 'rounded-b-[22px] before:absolute before:top-0 before:left-4 before:right-0 before:h-px before:bg-hairline' : 'rounded-[22px]'}`}
      data-testid="week-next-game"
    >
      <HiOutlineFlag className="h-5 w-5 flex-shrink-0 text-ink-2" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate whitespace-nowrap text-[15px] font-semibold text-ink">
        {[
          capitalized([dayLabel(t, game.date, today, locale), game.time || null].filter(Boolean).join(' ')),
          t('training.week.vs', 'vs {{opponent}}', { opponent: game.opponent }),
        ].join(' · ')}
      </span>
      <HiOutlineChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3" aria-hidden="true" />
    </button>
  );
}

/**
 * Planning a slot date (#26; r5: a slot day never jumps straight into the
 * editor): start from the previous practice's harjoitteet (when there is one),
 * from a theme (where the theme sheet is at hand), or from the slot alone.
 */
export function PlanSlotSheet({
  t,
  title,
  previous,
  locale,
  onPlan,
  onUsePrevious,
  onFromTheme,
  onClose,
}: {
  t: TFunction;
  title: string;
  previous: TrainingSession | null;
  locale?: string;
  onPlan: () => void;
  onUsePrevious: () => void;
  onFromTheme?: () => void;
  onClose: () => void;
}) {
  const previousText = previous
    ? [
        new Intl.DateTimeFormat(locale || undefined, { weekday: 'short', day: 'numeric', month: 'numeric' }).format(new Date(`${previous.date}T12:00:00`)),
        previous.theme,
        t('training.sessions.drillCount', '{{count}} drills', { count: previous.blocks.length }),
      ]
        .filter(Boolean)
        .join(' · ')
    : '';
  return (
    <ChoiceSheet
      t={t}
      title={title}
      testId="reminder-choice"
      onClose={onClose}
      options={[
        ...(previous
          ? [
              {
                id: 'reminder-use-previous',
                icon: HiOutlineDocumentDuplicate,
                label: t('training.reminder.usePrevious', "Use last time's as a base"),
                hint: previousText,
                onSelect: onUsePrevious,
              },
            ]
          : []),
        ...(onFromTheme
          ? [
              {
                id: 'reminder-from-theme',
                icon: HiOutlineLightBulb,
                label: t('training.newSession.theme', 'From a theme'),
                hint: t('training.newSession.themeHint', 'We suggest drills that suit the theme'),
                onSelect: onFromTheme,
              },
            ]
          : []),
        {
          id: 'reminder-plan',
          icon: HiPlus,
          label: t('training.week.planTraining', 'Plan a practice session'),
          hint: t('training.reminder.planHint', 'Time and place from the slot'),
          onSelect: onPlan,
        },
      ]}
    />
  );
}

/**
 * Home while the onboarding steps fill it (no training row there): only the
 * "Treeni käynnissä" chip, so a practice left running is never out of reach.
 */
export function HomeRunningPracticeChip({ t }: { t: TFunction }) {
  const { chip, host } = useNextTraining(t, true);
  return (
    <>
      {chip}
      {host}
    </>
  );
}

/** Basic layout: the next training as one row; nothing when none is planned. */
export function NextTrainingCard({
  t,
  locale,
  underPanel = false,
}: {
  t: TFunction;
  locale?: string;
  /**
   * The Treenit panel is open over Home (basic layout): its own back handling rules, so Home's
   * back-reopens-the-run guard stays off (no second run view of the same practice).
   */
  underPanel?: boolean;
}) {
  const { next, open, host, chip } = useNextTraining(t, false, underPanel);
  if (!next) {
    return (
      <>
        {chip}
        {host}
      </>
    );
  }
  const today = localDate();
  // A practice day (r5 design 4): the practice as a hero card, like the basic next-game card. No editing here.
  if (next.date === today) {
    return (
      <>
        {chip}
        <PracticeHero t={t} locale={locale} item={{ kind: 'session', session: next }} testId="basic-practice-hero" onOpen={() => open(next.id)} />
        {host}
      </>
    );
  }
  return (
    <>
      {chip}
      <div className={`${HOME_CARD} flex flex-col`}>
        <button
          type="button"
          onClick={() => open(next.id)}
          className={`group/row relative flex min-h-[64px] w-full items-center gap-3.5 rounded-[22px] pl-4 pr-4 text-left transition-colors hover:bg-white/[0.04] active:bg-white/[0.06] ${HOME_FOCUS}`}
          data-testid="basic-next-training"
        >
          <HiOutlineClipboardDocumentList className="h-[22px] w-[22px] flex-shrink-0 text-ink-2" aria-hidden="true" />
          <span className="min-w-0 flex-1 py-2.5">
            <span className="block text-[13px] font-semibold uppercase tracking-[0.06em] text-ink-3">{t('training.week.nextTraining', 'Next practice')}</span>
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
