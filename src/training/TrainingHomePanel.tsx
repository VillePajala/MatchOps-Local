'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import {
  HiOutlineAdjustmentsHorizontal,
  HiOutlineCamera,
  HiOutlineChevronRight,
  HiOutlineClipboardDocumentList,
  HiOutlineDocument,
  HiOutlineFire,
  HiOutlineLightBulb,
  HiOutlineSquares2X2,
  HiPlus,
  HiXMark,
} from 'react-icons/hi2';
import { HOME_CARD } from '@/components/HomeDashboard';
import { lazyModal } from '@/components/lazyModal';
import { useToast } from '@/contexts/ToastProvider';
import { activityFromDrill, blocksTotalMinutes, localDate, nextSessionDefaults, sessionForDate, sessionForSlot, splitSessions } from './sessionBuilder';
import TrainingCalendar, { storeCalendarView, storedCalendarView, type CalendarView } from './TrainingCalendar';
import { useCalendarGames } from './useCalendarGames';
import BodyLayer from './BodyLayer';
import ChoiceSheet from './ChoiceSheet';
import type { DrillSection } from './DrillLibrary';
import { useTrainingSessions } from './useTrainingSessions';
import { useTrainingSettings } from './useTrainingSettings';
import { attendanceSummary } from './practiceCard';
import { TRAINING_GROUPS_ENABLED } from './feature';
import TrainingModal, { useTrainingSentryArea } from './TrainingModal';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { liftedSurfaceCount, useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { useAiProviderState } from '@/utils/aiProvider';
import type { PlanResult } from './aiPlan';
import { PlanPhotoMemory } from './aiFunnel';
import type { PhotoValue } from './PhotoCropPicker';
import type { AiPracticeDraftInfo } from './SessionEditor';
import {
  Z_LAYER,
  groupedListStyle,
  primaryButtonStyle,
  secondaryButtonStyle,
  segmentSelectedStyle,
  segmentStyle,
  segmentTrackStyle,
} from '@/styles/modalStyles';
import type { TrainingSession } from './types';
import type { ThemePracticeFromLibrary as FromLibrary } from './ThemePracticeSheet';

/**
 * How many starter drills there are, for the first-open card's text. A constant
 * so Home does not import the starter drills (T8); a test pins it to
 * STARTER_DRILL_DEFS.length.
 */
export const STARTER_DRILL_COUNT = 45;

/**
 * Treenit's two parts (phase 1 S, owner 2026-12-10): Tapahtumat (the practice
 * sessions: calendar, list, "+ Uusi harjoitustapahtuma") and Harjoitteet (the
 * drill library in place). The last choice on this device; Tapahtumat by default.
 */
export type TrainingSegment = 'sessions' | 'drills';
export const SEGMENT_KEY = 'matchops.training.segment';
function storedSegment(): TrainingSegment {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(SEGMENT_KEY) === 'drills' ? 'drills' : 'sessions';
  } catch {
    return 'sessions';
  }
}

/** Kalenteri / Lista (#25): the last choice on this device; the calendar by default. */
type PanelMode = 'calendar' | 'list';
const MODE_KEY = 'matchops.training.panelMode';
/** The first-open card (release review U2): set once the coach dismisses it, on this device. */
const INTRO_KEY = 'matchops.training.introDismissed';
function storedIntroDismissed(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(INTRO_KEY) === '1';
  } catch {
    return false;
  }
}

function storedMode(): PanelMode {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(MODE_KEY) === 'list' ? 'list' : 'calendar';
  } catch {
    return 'calendar';
  }
}

/** Loaded when the coach first opens Harjoitteet (nobody who never does downloads it). */
const DrillLibrary = lazyModal(() => import('./DrillLibrary'), { warm: false });
const SessionEditor = lazyModal(() => import('./SessionEditor'), { warm: false });
const TrainingSettingsSheet = lazyModal(() => import('./TrainingSettingsSheet'), { warm: false });
// With the coach's library and the starter drills (T8): the starters (~110 kB) load with this chunk, not with Home.
const ThemePracticeFromLibrary = lazyModal<React.ComponentProps<typeof FromLibrary>>(
  () => import('./ThemePracticeSheet').then((m) => ({ default: m.ThemePracticeFromLibrary })),
  { warm: false },
);
/** "Harjoitustapahtuma kuvasta (AI)": labs only; the sheet, the library and the starters load only when it opens. */
const PracticePhotoFromLibrary = lazyModal<React.ComponentProps<typeof import('./PracticePhotoSheet').PracticePhotoFromLibrary>>(
  () => import('./PracticePhotoSheet').then((m) => ({ default: m.PracticePhotoFromLibrary })),
  { warm: false },
);
const loadPracticeCard = () => import('./PracticeCard');
const PracticeCard = lazyModal(loadPracticeCard, { warm: false });

/** Past sessions shown before "show all". */
const PAST_SHOWN = 5;

/**
 * The Treenit (Training) Home tab's panel (src/training/feature.ts decides who
 * sees it). At the top a segmented control (phase 1 S, owner 2026-12-10):
 * - Tapahtumat: one "+ Uusi harjoitustapahtuma" (a sheet: Tyhjä · Teemasta ·
 *   Kuvasta (AI)), the month calendar / week / list of the sessions (every
 *   practice is for the whole age group, plan section 13 #2), the training
 *   settings (slots, attendance) and the warm-up plan ("Lämmittely": the one
 *   plan the match view opens too; a session's warm-up block is a copy of it).
 * - Harjoitteet: the drill library in place (own + MatchOps starter drills,
 *   with filters; "+ Uusi harjoite": Käsin · Luonnoksesta (AI) · Kuvasta (AI)).
 * The AI rows show only while the coach's own AI is connected (labs).
 * Plan: training-planner-plan.md, section 3.
 */
export default function TrainingHomePanel({
  t,
  locale,
  onOpenWarmup,
  onOpenGame,
}: {
  t: TFunction;
  locale?: string;
  /** Opens the warm-up plan (the same modal as Seura > Valmennus and the match menu). */
  onOpenWarmup?: () => void;
  /** Opens a game from the calendar (#25). */
  onOpenGame?: (id: string) => void;
}) {
  useTrainingSentryArea();
  const [segment, setSegment] = useState<TrainingSegment>(storedSegment);
  /** Harjoitteet: own drills or the starter drills (the first-open card opens the starters). */
  const [drillSection, setDrillSection] = useState<DrillSection>('own');
  /** "+ Uusi harjoitustapahtuma": the ways to start. */
  const [choosingNew, setChoosingNew] = useState(false);
  const [introDismissed, setIntroDismissed] = useState(storedIntroDismissed);
  /** The training settings sheet: open at the top, or at the practice slots (the calendar's tip, #26). */
  const [settingsOpen, setSettingsOpen] = useState<'top' | 'slots' | null>(null);
  const [mode, setMode] = useState<PanelMode>(storedMode);
  const [calendarView, setCalendarView] = useState<CalendarView>(storedCalendarView);
  /** "Uusi harjoitustapahtuma teemasta" (#15): the new session's defaults, while the sheet is open. */
  const [fromTheme, setFromTheme] = useState<TrainingSession | null>(null);
  /** `photo`: the plan photo of a from-photo import, in memory while the editor is open (the AI funnel); released on close. */
  const [editing, setEditing] = useState<{ session: TrainingSession; isNew: boolean; ai?: AiPracticeDraftInfo; photo?: PlanPhotoMemory } | null>(null);
  const editingPhotoRef = useRef<PlanPhotoMemory | undefined>(undefined);
  useEffect(() => {
    editingPhotoRef.current = editing?.photo;
  }, [editing?.photo]);
  // Leaving Treenit with the editor open drops the photo too.
  useEffect(() => () => editingPhotoRef.current?.release(), []);
  const closeEditor = useCallback(() => {
    editing?.photo?.release();
    setEditing(null);
  }, [editing]);
  /** "Harjoitustapahtuma kuvasta (AI)" (#35): the sheet is open. */
  const [fromPhoto, setFromPhoto] = useState(false);
  const ai = useAiProviderState();
  /** The session whose Practice Card is open (by id: the card shows the stored session as it changes). */
  const [cardId, setCardId] = useState<string | null>(null);
  const [view, setView] = useState<'upcoming' | 'past'>('upcoming');
  const [allPast, setAllPast] = useState(false);
  const { showToast } = useToast();
  const { sessions, isLoading, isError, save, remove, refetch } = useTrainingSessions();
  // Read here too, so the settings sheet opens with them loaded.
  const { attendanceEnabled, schedule } = useTrainingSettings();
  const games = useCalendarGames();

  // The Practice Card is opened on the field, often with no connection: fetch
  // its code now (the service worker keeps it), only for accounts that see this tab.
  useEffect(() => {
    loadPracticeCard().catch(() => {
      // Offline now: lazyModal retries when the card is opened.
    });
  }, []);

  const today = localDate();
  const { upcoming, past } = useMemo(() => splitSessions(sessions, today), [sessions, today]);
  const cardSession = cardId ? sessions.find((s) => s.id === cardId) : undefined;
  const list = view === 'upcoming' ? upcoming : allPast ? past : past.slice(0, PAST_SHOWN);

  const dateFmt = useMemo(
    () => new Intl.DateTimeFormat(locale || undefined, { weekday: 'short', day: 'numeric', month: 'numeric' }),
    [locale],
  );
  const dateText = (date: string) => dateFmt.format(new Date(`${date}T12:00:00`));

  // "Näin aloitat" (U2): until the coach dismisses it, while there is no practice yet.
  const showIntro = !introDismissed && !isLoading && !isError && sessions.length === 0;
  const dismissIntro = () => {
    setIntroDismissed(true);
    try {
      window.localStorage.setItem(INTRO_KEY, '1');
    } catch {
      // Storage refused: the card stays away for this visit.
    }
  };

  /** A new session starts from the previous practice (owner 2026-12-06, plan section 13 #6). */
  const startNew = () => setEditing({ session: nextSessionDefaults(sessions, today, schedule), isNew: true });
  const startFromTheme = () => setFromTheme(nextSessionDefaults(sessions, today, schedule));
  const chooseSegment = (next: TrainingSegment) => {
    setSegment(next);
    try {
      window.localStorage.setItem(SEGMENT_KEY, next);
    } catch {
      // Storage refused: the choice lasts for this visit.
    }
  };
  /** The first-open card's "Selaa perusharjoitteita": Harjoitteet, on the starter drills. */
  const browseStarters = () => {
    setDrillSection('starter');
    chooseSegment('drills');
  };
  const chooseMode = (next: PanelMode) => {
    setMode(next);
    try {
      window.localStorage.setItem(MODE_KEY, next);
    } catch {
      // Storage refused: the choice lasts for this visit.
    }
  };
  const chooseCalendar = (next: CalendarView) => {
    chooseMode('calendar');
    setCalendarView(next);
    storeCalendarView(next);
  };

  const saveSession = async (session: TrainingSession): Promise<boolean> => {
    const saved = await save(session);
    if (!saved) showToast(t('training.session.saveFailed', 'Could not save the practice session. Try again.'), 'error');
    return !!saved;
  };
  /** A change made on the Practice Card (attendance, groups): saved at once, local-first. */
  const saveFromCard = async (session: TrainingSession): Promise<boolean> => !!(await save(session));
  const deleteSession = async (id: string): Promise<boolean> => {
    const ok = await remove(id);
    if (ok && id === cardId) setCardId(null);
    if (!ok) showToast(t('training.session.deleteFailed', 'Could not delete the practice session. Try again.'), 'error');
    return ok;
  };

  // A view switch, not an action: the house segmented control (X3).
  const tab = (on: boolean) => (on ? segmentSelectedStyle : segmentStyle);

  /** "3 drills · 45 min", "1 drill · 10 min", "No drills yet" (H2). */
  const summaryText = (s: TrainingSession): string =>
    s.blocks.length === 0
      ? t('training.sessions.noDrillsYet', 'No drills yet')
      : // No-break spaces: "4 drills" and "57 min" each stay on one line.
        [
          t('training.sessions.drillCount', '{{count}} drills', { count: s.blocks.length }),
          t('training.drills.minutesShort', '{{n}} min', { n: blocksTotalMinutes(s.blocks) }),
        ]
          .map((x) => x.replace(/ /g, '\u00a0'))
          .join(' · ');

  return (
    <>
      {/* Tapahtumat | Harjoitteet: a view switch, so tabs (the panels below are their tab panels). */}
      <div role="tablist" aria-label={t('training.segment.label', 'Training')} className={segmentTrackStyle} data-testid="training-segments">
        {(['sessions', 'drills'] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`training-segment-${id}`}
            aria-selected={segment === id}
            aria-controls={`training-panel-${id}`}
            className={`${tab(segment === id)} min-h-11`}
            onClick={() => chooseSegment(id)}
            data-testid={`training-segment-${id}`}
          >
            {id === 'sessions' ? t('training.segment.sessions', 'Sessions') : t('training.segment.drills', 'Drills')}
          </button>
        ))}
      </div>
      {segment === 'drills' ? (
        <section
          id="training-panel-drills"
          role="tabpanel"
          aria-labelledby="training-segment-drills"
          // No card around it: the drill cards are the cards, and the filter rows run to the screen edge.
          className="flex flex-col gap-3"
          data-testid="home-training-drills"
        >
          <DrillLibrary
            section={drillSection}
            onSectionChange={setDrillSection}
            locale={locale}
            // "Lisää harjoitustapahtumaan" > "+ Uusi harjoitustapahtuma": a new practice with the drill, in the editor (not saved yet).
            onAddToNewSession={(drill) => {
              const base = nextSessionDefaults(sessions, today, schedule);
              setEditing({ session: { ...base, blocks: [activityFromDrill(drill)] }, isNew: true });
            }}
          />
        </section>
      ) : (
      <div id="training-panel-sessions" role="tabpanel" aria-labelledby="training-segment-sessions" className="flex flex-col gap-3.5">
      {showIntro && (
        <section className={`${HOME_CARD} relative flex flex-col gap-3 p-4`} aria-labelledby="training-intro-title" data-testid="training-intro">
          <button
            type="button"
            onClick={dismissIntro}
            aria-label={t('training.intro.dismissLabel', 'Hide the introduction')}
            className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-full text-ink-3 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
            data-testid="training-intro-close"
          >
            <HiXMark className="h-5 w-5" aria-hidden="true" />
          </button>
          <h2 id="training-intro-title" className="pr-10 font-display text-[20px] font-bold leading-tight text-ink">
            {t('training.intro.title', 'Training: plan a practice session in a few minutes')}
          </h2>
          <p className="text-[15px] leading-relaxed text-ink-2">
            {t(
              'training.intro.body',
              'Pick a theme and we suggest drills from {{count}} ready-made starter drills. On the pitch, open the practice session: you see a timer and the next drill.',
              { count: STARTER_DRILL_COUNT },
            )}
          </p>
          <p className="text-[15px] leading-relaxed text-ink-2" data-testid="training-intro-where">
            {t('training.intro.where', 'Sessions has your calendar and practice sessions; Drills has your own drills and the starter drills.')}
          </p>
          <button type="button" onClick={startFromTheme} className={`${primaryButtonStyle} w-full`} data-testid="training-intro-theme">
            <HiOutlineLightBulb className="h-5 w-5" aria-hidden="true" />
            {t('training.suggest.title', 'New practice session from a theme')}
          </button>
          <button type="button" onClick={browseStarters} className={`${secondaryButtonStyle} w-full`} data-testid="training-intro-starters">
            <HiOutlineSquares2X2 className="h-5 w-5" aria-hidden="true" />
            {t('training.starter.browse', 'Browse the starter drills')}
          </button>
          <button type="button" onClick={dismissIntro} className={`${secondaryButtonStyle} w-full`} data-testid="training-intro-ok">
            {t('training.intro.ok', 'Got it')}
          </button>
        </section>
      )}
      <section className={`${HOME_CARD} flex flex-col gap-3 p-4`} data-testid="home-training-panel" aria-labelledby="home-training-title">
        {/* The tab already says "Treenit": the heading is for screen readers only (X8). */}
        <h2 id="home-training-title" className="sr-only">
          {t('training.sessions.title', 'Practice sessions')}
        </h2>
        <button type="button" onClick={() => setChoosingNew(true)} className={`${primaryButtonStyle} w-full`} data-testid="training-new-session">
          <HiPlus className="h-5 w-5" aria-hidden="true" />
          {t('training.sessions.new', 'New practice session')}
        </button>

        {/* One control for how the practices show (U20): it used to be Calendar / List with Month / Week under it. */}
        <div role="group" aria-label={t('training.calendar.modeLabel', 'Show as')} className={`${segmentTrackStyle} mt-1`}>
          {(['month', 'week'] as const).map((v) => {
            const on = mode === 'calendar' && calendarView === v;
            return (
              <button key={v} type="button" className={tab(on)} aria-pressed={on} onClick={() => chooseCalendar(v)} data-testid={`sessions-mode-${v}`}>
                {v === 'month' ? t('training.calendar.month', 'Month') : t('training.calendar.week', 'Week')}
              </button>
            );
          })}
          <button type="button" className={tab(mode === 'list')} aria-pressed={mode === 'list'} onClick={() => chooseMode('list')} data-testid="sessions-mode-list">
            {t('training.calendar.list', 'List')}
          </button>
        </div>

        {mode === 'calendar' && !isError && (
          <TrainingCalendar
            t={t}
            locale={locale}
            today={today}
            sessions={sessions}
            games={games}
            schedule={schedule}
            onOpenPractice={(s) => setCardId(s.id)}
            onPlanDate={(date) => setEditing({ session: sessionForDate(sessions, date), isNew: true })}
            onPlanSlot={(date, slot) => setEditing({ session: sessionForSlot(sessions, { date, slot }), isNew: true })}
            onOpenGame={onOpenGame}
            onAddSlots={() => setSettingsOpen('slots')}
            view={calendarView}
          />
        )}

        {mode === 'list' && sessions.length > 0 && (
          <div role="group" aria-label={t('training.sessions.show', 'Show')} className={segmentTrackStyle}>
            <button type="button" className={tab(view === 'upcoming')} aria-pressed={view === 'upcoming'} onClick={() => setView('upcoming')} data-testid="sessions-upcoming">
              {t('training.sessions.upcoming', 'Upcoming')} ({upcoming.length})
            </button>
            <button type="button" className={tab(view === 'past')} aria-pressed={view === 'past'} onClick={() => setView('past')} data-testid="sessions-past">
              {t('training.sessions.past', 'Past')} ({past.length})
            </button>
          </div>
        )}

        {isError ? (
          <div role="alert" className="flex flex-col items-center gap-2 py-3 text-center" data-testid="sessions-load-error">
            <p className="text-[14px] text-ink-2">{t('training.sessions.loadFailed', 'Could not load your practice sessions. Try again later.')}</p>
            <button type="button" onClick={refetch} className={secondaryButtonStyle} data-testid="sessions-retry">
              {t('training.sessions.retry', 'Try again')}
            </button>
          </div>
        ) : mode === 'calendar' ? null : !isLoading && list.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-4 text-center" data-testid="sessions-empty">
            <HiOutlineClipboardDocumentList className="h-9 w-9 text-ink-2" aria-hidden="true" />
            <p className="max-w-[34ch] text-sm leading-relaxed text-ink-3">
              {sessions.length === 0
                ? TRAINING_GROUPS_ENABLED
                  ? t('training.sessions.emptyBody', 'Plan a practice session: the drills in order, from your library or new ones, and parts in groups.')
                  : t('training.sessions.emptyBodyPlain', 'Plan a practice session: the drills in order, from your library or new ones.')
                : view === 'upcoming'
                  ? t('training.sessions.noUpcoming', 'No upcoming practice sessions.')
                  : t('training.sessions.noPast', 'No past practice sessions.')}
            </p>
          </div>
        ) : (
          // One grouped list with hairline rows, like the other Home lists (X4).
          <ul
            className={groupedListStyle}
            aria-label={view === 'upcoming' ? t('training.sessions.upcoming', 'Upcoming') : t('training.sessions.past', 'Past')}
          >
            {list.map((s) => (
              <li key={s.id} className="relative before:absolute before:top-0 before:left-4 before:right-0 before:h-px before:bg-hairline first:before:hidden">
                <button
                  type="button"
                  onClick={() => setCardId(s.id)}
                  className="flex min-h-[64px] w-full items-center gap-3 py-3 pl-4 pr-3 text-left transition-colors hover:bg-white/[0.04] active:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action"
                  data-testid="session-row"
                >
                  <span className="flex w-[68px] flex-shrink-0 flex-col items-start gap-1 self-start">
                    <span className="text-[15px] font-bold capitalize leading-tight text-ink">{dateText(s.date)}</span>
                    <span className="text-[13px] tabular-nums text-ink-3">{s.startTime || '–'}</span>
                    {attendanceEnabled && <AttendanceChip t={t} session={s} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    {/* The theme may take two lines: it is what tells the sessions apart (H1). */}
                    {/* No theme: a short muted "Ei teemaa" - the word "harjoitustapahtuma" does not fit a 320 px row (owner 2026-12-10, W). */}
                    <span
                      className={`line-clamp-2 break-words text-[16px] leading-snug ${s.theme?.trim() ? 'font-semibold text-ink' : 'font-medium text-ink-3'}`}
                      data-testid="session-row-title"
                    >
                      {s.theme?.trim() || t('training.sessions.noTheme', 'No theme')}
                    </span>
                    <span className="mt-0.5 block text-[13px] leading-snug text-ink-3" data-testid="session-row-summary">
                      {[s.location, summaryText(s)].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <HiOutlineChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {mode === 'list' && view === 'past' && !allPast && past.length > PAST_SHOWN && (
          <button type="button" onClick={() => setAllPast(true)} className={`${secondaryButtonStyle} self-center`}>
            {t('training.sessions.showAllPast', 'Show all ({{n}})', { n: past.length })}
          </button>
        )}
      </section>

      <div className={`${HOME_CARD} flex flex-col`}>
        <button
          type="button"
          onClick={() => setSettingsOpen('top')}
          data-testid="training-settings-row"
          className="group/row relative flex w-full items-stretch gap-3.5 rounded-[22px] pl-4 text-left transition-colors hover:bg-white/[0.04] active:bg-white/[0.06] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action"
        >
          <HiOutlineAdjustmentsHorizontal className="h-[22px] w-[22px] flex-shrink-0 self-center text-ink-2" aria-hidden="true" />
          <span className="flex min-h-14 min-w-0 flex-1 items-center gap-3 py-2.5 pr-4">
            <span className="min-w-0 flex-1">
              <span className="block break-words text-base font-semibold leading-snug text-ink">{t('training.settings.title', 'Training settings')}</span>
              <span className="block break-words text-[13px] leading-tight text-ink-3">
                {TRAINING_GROUPS_ENABLED
                  ? t('training.settings.rowSub', 'Attendance and player levels')
                  : t('training.settings.rowSubSlots', 'Practice slots and attendance')}
              </span>
            </span>
            <HiOutlineChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3" aria-hidden="true" />
          </span>
        </button>
        {onOpenWarmup && (
          <button
            type="button"
            onClick={onOpenWarmup}
            data-testid="training-warmup-row"
            className="group/row relative flex w-full items-stretch gap-3.5 rounded-[22px] pl-4 text-left transition-colors hover:bg-white/[0.04] active:bg-white/[0.06] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action"
          >
            <HiOutlineFire className="h-[22px] w-[22px] flex-shrink-0 self-center text-ink-2" aria-hidden="true" />
            <span className="flex min-h-14 min-w-0 flex-1 items-center gap-3 border-t border-hairline py-2.5 pr-4">
              <span className="min-w-0 flex-1">
                <span className="block break-words text-base font-semibold leading-snug text-ink">{t('training.warmupRow', 'Warm-up')}</span>
                <span className="block break-words text-[13px] leading-tight text-ink-3">
                  {t('training.warmupRowSub', 'Before games, and as a drill in your practice sessions')}
                </span>
              </span>
              <HiOutlineChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3" aria-hidden="true" />
            </span>
          </button>
        )}
      </div>
      </div>
      )}

      <BodyLayer>
        {choosingNew && (
          <ChoiceSheet
            t={t}
            title={t('training.sessions.new', 'New practice session')}
            testId="training-new-sheet"
            onClose={() => setChoosingNew(false)}
            options={[
              {
                id: 'training-new-blank',
                icon: HiOutlineDocument,
                label: t('training.newSession.blank', 'Blank'),
                hint: t('training.newSession.blankHint', 'You pick the drills yourself'),
                onSelect: () => {
                  setChoosingNew(false);
                  startNew();
                },
              },
              {
                id: 'training-new-from-theme',
                icon: HiOutlineLightBulb,
                label: t('training.newSession.theme', 'From a theme'),
                hint: t('training.newSession.themeHint', 'We suggest drills that suit the theme'),
                onSelect: () => {
                  setChoosingNew(false);
                  startFromTheme();
                },
              },
              ...(ai.connected
                ? [
                    {
                      id: 'training-new-from-photo',
                      icon: HiOutlineCamera,
                      label: t('training.newSession.photo', 'From a photo (AI)'),
                      hint: t('training.newSession.photoHint', 'Take a photo of your plan and the AI makes a practice session'),
                      onSelect: () => {
                        setChoosingNew(false);
                        setFromPhoto(true);
                      },
                    },
                  ]
                : []),
            ]}
          />
        )}
        {settingsOpen && <TrainingSettingsSheet initialSection={settingsOpen === 'slots' ? 'slots' : undefined} onClose={() => setSettingsOpen(null)} />}
        {fromTheme && (
          <ThemePracticeFromLibrary
            locale={locale}
            teamId={fromTheme.teamId}
            sessions={sessions}
            initialMinutes={fromTheme.durationMinutes ?? 75}
            onApply={({ theme, minutes, blocks }) => {
              // The suggestion opens in the session editor, where everything stays editable.
              setEditing({ session: { ...fromTheme, theme, durationMinutes: minutes, blocks }, isNew: true });
              setFromTheme(null);
            }}
            onClose={() => setFromTheme(null)}
          />
        )}
        {fromPhoto && (
          <PracticePhotoFromLibrary
            locale={locale}
            onResult={(result: PlanResult, photo: PhotoValue) => {
              // The practice opens in the session editor, unsaved; the date and time the photo did not show come from the next practice.
              const base = nextSessionDefaults(sessions, today, schedule);
              setEditing({
                session: {
                  ...base,
                  theme: result.title || base.theme,
                  date: result.date ?? base.date,
                  startTime: result.startTime ?? base.startTime,
                  durationMinutes: undefined,
                  blocks: result.blocks,
                },
                isNew: true,
                ai: {
                  model: result.model,
                  note: result.note,
                  matched: result.matched,
                  created: result.created,
                  leftOut: result.unknownIds + result.dropped,
                  breakIds: result.breakIds,
                },
                // Held only when a row has no drill (the funnel's "Luo harjoite (AI)" crops by the row).
                ...(result.unfilledRows.length > 0 ? { photo: new PlanPhotoMemory(photo.photo, photo.crop, result.unfilledRows) } : {}),
              });
              setFromPhoto(false);
            }}
            onClose={() => setFromPhoto(false)}
          />
        )}
        {cardSession && (
          <PracticeCard
            session={cardSession}
            onChange={saveFromCard}
            onEdit={() => setEditing({ session: cardSession, isNew: false })}
            onClose={() => setCardId(null)}
            active={!editing}
          />
        )}
        {editing && (
          <SessionEditor
            session={editing.session}
            isNew={editing.isNew}
            aiDraft={editing.ai}
            planPhoto={editing.photo}
            onSave={saveSession}
            onDelete={editing.isNew ? undefined : deleteSession}
            onClose={closeEditor}
          />
        )}
      </BodyLayer>
    </>
  );
}

/**
 * Treenit in the basic layout (Kevennetty näkymä has no tab bar; release
 * review U1): the same panel in the house full-screen modal, opened from the
 * basic Home's "Treenit" row. Everything the panel opens stacks above it (its
 * surfaces portal to the body later, on the same layer).
 */
export function TrainingPanelModal({
  t,
  locale,
  onOpenGame,
  onClose,
}: {
  t: TFunction;
  locale?: string;
  /** Opens a game from the calendar: the modal closes first. */
  onOpenGame?: (id: string) => void;
  onClose: () => void;
}) {
  useModalHardwareBack(true, () => {
    onClose();
    return false;
  });
  // Escape closes this modal only while nothing the panel opened is on top
  // (each of those registers with the back stack and handles its own Escape).
  const ownDepth = useRef<number | null>(null);
  useEffect(() => {
    ownDepth.current = liftedSurfaceCount();
  }, []);
  const escape = useCallback(() => {
    if (ownDepth.current === null || liftedSurfaceCount() <= ownDepth.current) onClose();
  }, [onClose]);
  useEscapeToClose(true, escape);
  return (
    <TrainingModal
      title={t('startScreen.tabTraining', 'Training')}
      onClose={onClose}
      closeLabel={t('common.close', 'Close')}
      closeTestId="training-panel-modal-close"
      zClass={Z_LAYER.modal}
      testId="training-panel-modal"
    >
      <TrainingHomePanel
        t={t}
        locale={locale}
        onOpenGame={
          onOpenGame
            ? (id) => {
                onClose();
                onOpenGame(id);
              }
            : undefined
        }
      />
    </TrainingModal>
  );
}

/** "11/14" on a session row once attendance has been taken (here = present or late). */
function AttendanceChip({ t, session }: { t: TFunction; session: TrainingSession }) {
  const summary = attendanceSummary(session.attendance);
  if (!summary) return null;
  return (
    <span
      className="rounded-full bg-white/[0.08] px-2 py-0.5 text-[13px] font-bold tabular-nums text-ink-2"
      aria-label={t('training.sessions.attendanceLabel', '{{here}} of {{total}} here', summary)}
      data-testid="session-attendance"
    >
      {t('training.card.hereOfTotal', '{{here}}/{{total}}', summary)}
    </span>
  );
}
