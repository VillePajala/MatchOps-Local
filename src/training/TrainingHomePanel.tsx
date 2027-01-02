'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import {
  HiOutlineAdjustmentsHorizontal,
  HiOutlineCamera,
  HiOutlineChevronRight,
  HiOutlineClipboardDocumentList,
  HiOutlineDocument,
  HiOutlineFlag,
  HiOutlineFire,
  HiOutlineLightBulb,
  HiPlus,
  HiXMark,
} from 'react-icons/hi2';
import { EmptyCard, FailedCard } from '@/components/StateCards';
import { HOME_CARD } from '@/components/HomeDashboard';
import { lazyModal } from '@/components/lazyModal';
import { useToast } from '@/contexts/ToastProvider';
import {
  activityFromDrill,
  blocksTotalMinutes,
  localDate,
  nextSessionDefaults,
  previousPracticeWithDrills,
  sessionForDate,
  sessionForSlot,
  sessionFromPrevious,
} from './sessionBuilder';
import type { SlotOccurrence } from './calendar';
import { agendaItems, drillCount, heroItem, pastSessions, sessionTiles, type AgendaItem } from './practiceHub';
import PracticeHero, { BreakDrop, RunningPracticeChip, useLiveRun } from './PracticeHero';
import { RUN_REOPEN_EVENT, takeRunReopen } from './practiceRun';
import DrillPicture from './DrillPicture';
import { PlanSlotSheet, sessionWhen } from './TrainingThisWeek';
import TrainingCalendar, { storeCalendarView, storedCalendarView, type CalendarView } from './TrainingCalendar';
import { useCalendarGames } from './useCalendarGames';
import FeatureVideoLink from '@/components/FeatureVideoLink';
import BodyLayer from './BodyLayer';
import ChoiceSheet from './ChoiceSheet';
import ActiveClockRow from './ActiveClockRow';
import type { DrillSection } from './DrillLibrary';
import { useTrainingSessions } from './useTrainingSessions';
import { useTrainingSettings } from './useTrainingSettings';
import { attendanceSummary } from './practiceCardLogic';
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
  segmentFixedStyle,
  segmentFixedSelectedStyle,
  sectionLabelStyle,
} from '@/styles/modalStyles';
import type { TrainingSession } from './types';
import { draftStillFits, dropPracticeDraft, keepPracticeDraft, readPracticeDrafts, type PracticeDraft } from './practiceDraft';
import UnfinishedPracticeCard from './UnfinishedPracticeCard';
import { STARTER_DRILL_COUNT } from './treenitIntro';
import type { ThemePracticeFromLibrary as FromLibrary } from './ThemePracticeSheet';
import { readKeptTheme, writeKeptTheme, type ThemePracticeValues } from './keptThemePractice';
import { todayIso } from '@/utils/todayIso';
import { formatClock } from '@/utils/localeFormat';

/** The starter drills' count (kept in treenitIntro.ts, shared with the intro sheet; a test pins it). */
export { STARTER_DRILL_COUNT };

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

/** The first-open card (release review U2): set once the coach dismisses it, on this device. */
const INTRO_KEY = 'matchops.training.introDismissed';
function storedIntroDismissed(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(INTRO_KEY) === '1';
  } catch {
    return false;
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
const PracticeCard = lazyModal(() => import('./PracticeCard'), { warm: false });
/** The stand-alone Aktiivinen aika clock (owner Q4): loaded when opened. */
const ActiveClock = lazyModal(() => import('./ActiveClock'), { warm: false });

/** Past sessions shown before "show all". */
const PAST_SHOWN = 5;
/** Agenda rows shown before "show all". */
const AGENDA_SHOWN = 8;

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
  /** Harjoitteet's "+" in the top row: each tap a new number, the library starts a new drill (0 = none yet). */
  const [newDrillRequest, setNewDrillRequest] = useState(0);
  const [introDismissed, setIntroDismissed] = useState(storedIntroDismissed);
  /** The training settings sheet: open at the top, or at the practice slots (the calendar's tip, #26). */
  const [settingsOpen, setSettingsOpen] = useState<'top' | 'slots' | null>(null);
  const [calendarView, setCalendarView] = useState<CalendarView>(storedCalendarView);
  /** "Uusi harjoitustapahtuma teemasta" (#15): the new session's defaults, while the sheet is open. */
  const [fromTheme, setFromTheme] = useState<{
    session: TrainingSession;
    /** The way in, and what an earlier sheet opened the same way today was left with. */
    source: string;
    kept: ThemePracticeValues | null;
    /** A new number opens the sheet afresh ("Aloita alusta"). */
    run: number;
  } | null>(null);
  /** `photo`: the plan photo of a from-photo import, in memory while the editor is open (the AI funnel); released on close. */
  const [editing, setEditing] = useState<{ session: TrainingSession; isNew: boolean; ai?: AiPracticeDraftInfo; photo?: PlanPhotoMemory; resumed?: PracticeDraft } | null>(null);
  const { sessions, isLoading, isError, save, remove, refetch, userId } = useTrainingSessions();
  const openFromTheme = (session: TrainingSession, source: string) => {
    const kept = readKeptTheme(userId, todayIso());
    setFromTheme({ session, source, kept: kept?.source === source ? kept.values : null, run: 0 });
  };
  const themeSource = fromTheme?.source;
  const keepTheme = useCallback(
    (values: ThemePracticeValues | null) => {
      if (themeSource === undefined) return;
      const day = todayIso();
      if (values) writeKeptTheme(userId, { source: themeSource, day, values });
      // Only looking: what another way in was left with stays.
      else if (readKeptTheme(userId, day)?.source === themeSource) writeKeptTheme(userId, null);
    },
    [themeSource, userId],
  );
  /** Practices left half-made when the app closed (practiceDraft.ts), newest first. */
  const [drafts, setDrafts] = useState<PracticeDraft[]>(() => readPracticeDrafts(userId));
  const [draftsOf, setDraftsOf] = useState(userId);
  if (draftsOf !== userId) {
    // The account came in (or changed) after the first render.
    setDraftsOf(userId);
    setDrafts(readPracticeDrafts(userId));
  }
  const editingPhotoRef = useRef<PlanPhotoMemory | undefined>(undefined);
  useEffect(() => {
    editingPhotoRef.current = editing?.photo;
  }, [editing?.photo]);
  // Leaving Treenit with the editor open drops the photo too.
  useEffect(() => () => editingPhotoRef.current?.release(), []);
  const closeEditor = useCallback(() => {
    editing?.photo?.release();
    // Saved, deleted or discarded: nothing is left half-made.
    if (editing) dropPracticeDraft(userId, editing.session.id);
    setDrafts(readPracticeDrafts(userId));
    setEditing(null);
  }, [editing, userId]);
  const editedSession = editing?.session;
  const editedIsNew = editing?.isNew ?? false;
  const keepDraft = useCallback(
    (work: Pick<PracticeDraft, 'draft' | 'repeat'> | null) => {
      if (!editedSession) return;
      if (work) keepPracticeDraft(userId, { at: Date.now(), isNew: editedIsNew, base: editedSession, ...work });
      else dropPracticeDraft(userId, editedSession.id);
    },
    [editedSession, editedIsNew, userId],
  );
  /** "Harjoitustapahtuma kuvasta (AI)" (#35): the sheet is open. */
  const [fromPhoto, setFromPhoto] = useState(false);
  const ai = useAiProviderState();
  /** The session whose Practice Card is open (by id: the card shows the stored session as it changes). */
  const [cardId, setCardId] = useState<string | null>(null);
  const [showPast, setShowPast] = useState(false);
  /** The stand-alone Aktiivinen aika clock (owner Q4, 2026-12-18) is open. */
  const [clockOpen, setClockOpen] = useState(false);
  const [allPast, setAllPast] = useState(false);
  const [allAgenda, setAllAgenda] = useState(false);
  /** An unplanned slot date being planned: the choice sheet (r5: a slot day never jumps straight into the editor). */
  const [planning, setPlanning] = useState<SlotOccurrence | null>(null);
  const { showToast } = useToast();
  // A practice left running (or ended, not saved) on this device (owner 2026-12-11).
  const live = useLiveRun(sessions);
  // D2: a back at any root while something runs asks this panel to reopen the run view (the
  // app-wide guard, AppRunBackGuard). Taken on mount too: the app may switch here just for it.
  useEffect(() => {
    const take = () => {
      const what = takeRunReopen();
      if (what?.kind === 'practice') setCardId(what.id);
      else if (what?.kind === 'clock') setClockOpen(true);
    };
    take();
    window.addEventListener(RUN_REOPEN_EVENT, take);
    return () => window.removeEventListener(RUN_REOPEN_EVENT, take);
  }, []);
  // Read here too, so the settings sheet opens with them loaded.
  const { attendanceEnabled, schedule } = useTrainingSettings();
  const games = useCalendarGames();

  // The Practice Card is opened on the field, often with no connection: fetch
  // its code now (the service worker keeps it), only for accounts that see this tab.
  // r38 A22: the views opened from here (Harjoitteet, the card, Muokkaa, Jaa) are fetched once the tab
  // is idle, so their first open renders at once instead of a blank moment.
  useEffect(() => {
    void PracticeCard.preload();
    const idle = (cb: () => void) =>
      typeof window.requestIdleCallback === 'function' ? window.requestIdleCallback(cb, { timeout: 2000 }) : window.setTimeout(cb, 300);
    const cancel = (id: number) => (typeof window.cancelIdleCallback === 'function' ? window.cancelIdleCallback(id) : window.clearTimeout(id));
    const id = idle(() => {
      void DrillLibrary.preload();
      void SessionEditor.preload();
      void import('./PracticeCard').then((m) => m.preloadPracticeCardViews()).catch(() => undefined);
    });
    return () => cancel(id);
  }, []);

  const today = localDate();
  // Recomputed on every render (a minute later a practice may be over); cheap for hundreds of records.
  const now = new Date();
  // A practice running now has its own row: the hero shows the one after it (r36 owner review).
  const hero = heroItem(sessions, schedule, now, live?.session.id ?? null);
  const agenda = agendaItems(sessions, games, schedule, hero, now, live?.session.id ?? null);
  const past = pastSessions(sessions, now);
  const cardSession = cardId ? sessions.find((s) => s.id === cardId) : undefined;

  // "Näin aloitat" (U2): until the coach dismisses it, while there is no practice yet.
  const showIntro = !introDismissed && !isLoading && !isError && sessions.length === 0;
  /** Nothing coming up: the empty card (under the error and the hero in the chain below). */
  const showEmpty = !isError && !hero && !isLoading && !showIntro;
  const dismissIntro = () => {
    setIntroDismissed(true);
    try {
      window.localStorage.setItem(INTRO_KEY, '1');
    } catch {
      // Storage refused: the card stays away for this visit.
    }
  };

  /** The newest half-made practice that can still be continued. */
  const unfinished = isLoading || isError ? undefined : drafts.find((d) => draftStillFits(d, sessions));
  const discardDraft = (draft: PracticeDraft) => {
    dropPracticeDraft(userId, draft.draft.id);
    setDrafts(readPracticeDrafts(userId));
  };
  /** Editing a saved practice: one left half-made goes on from there, so its work is never silently replaced. */
  const editSaved = (session: TrainingSession) => {
    const resumed = drafts.find((d) => !d.isNew && d.draft.id === session.id && draftStillFits(d, sessions));
    setEditing({ session, isNew: false, ...(resumed ? { resumed } : {}) });
  };

  /** A new session starts from the previous practice (owner 2026-12-06, plan section 13 #6). */
  const startNew = () => setEditing({ session: nextSessionDefaults(sessions, today, schedule), isNew: true });
  const startFromTheme = () => openFromTheme(nextSessionDefaults(sessions, today, schedule), 'new');
  const chooseSegment = (next: TrainingSegment) => {
    setSegment(next);
    // The library mounts afresh on its tab: an old "+" tap must not start a new drill there.
    setNewDrillRequest(0);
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
  const chooseCalendar = (next: CalendarView) => {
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

  return (
    <>
      {/* Tapahtumat | Harjoitteet + the round "+" (r5 design 4): the segment is a view switch, so tabs. */}
      <div className="flex items-center gap-2.5">
      <div role="tablist" aria-label={t('training.segment.label', 'Training')} className={`${segmentTrackStyle} min-w-0 flex-1`} data-testid="training-segments">
        {(['sessions', 'drills'] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`training-segment-${id}`}
            aria-selected={segment === id}
            aria-controls={`training-panel-${id}`}
            // r38 A4: with large text the two labels touched or ran into each other; the font stops
            // growing at 3.9 % of the screen width (14 px at 360 px), the padding stays 6 px, and a
            // label still too long ends in "…".
            className={`${tab(segment === id)} min-h-11`}
            style={{ fontSize: 'min(0.875rem, 3.9vw)', paddingInline: 6 }}
            onClick={() => chooseSegment(id)}
            data-testid={`training-segment-${id}`}
          >
            <span className="block truncate">{id === 'sessions' ? t('training.segment.sessions', 'Sessions') : t('training.segment.drills', 'Drills')}</span>
          </button>
        ))}
      </div>
        {/* The same "+" in the same place on both tabs (owner r3 2026-12-11): a new practice session, or a new drill. */}
        <button
          type="button"
          onClick={() => (segment === 'sessions' ? setChoosingNew(true) : setNewDrillRequest((n) => n + 1))}
          aria-label={segment === 'sessions' ? t('training.sessions.new', 'New practice session') : t('training.drills.new', 'New drill')}
          title={segment === 'sessions' ? undefined : t('training.drills.new', 'New drill')}
          className="s1-primary flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action focus-visible:ring-offset-2 focus-visible:ring-offset-carbon"
          data-testid={segment === 'sessions' ? 'training-new-session' : 'drill-new'}
        >
          <HiPlus className="h-6 w-6" strokeWidth={1.2} aria-hidden="true" />
        </button>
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
            newRequest={newDrillRequest}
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
      {/* The tab already says "Treenit": the heading is for screen readers only (X8). */}
      <h2 id="home-training-title" className="sr-only">
        {t('training.sessions.title', 'Practice sessions')}
      </h2>
      {!cardId && <RunningPracticeChip t={t} live={live} onOpen={setCardId} testId="treenit-running-practice" />}
      {unfinished && !editing && (
        <UnfinishedPracticeCard
          t={t}
          when={sessionWhen(t, unfinished.draft, today, locale)}
          session={unfinished.draft}
          isNew={unfinished.isNew}
          onContinue={() => setEditing({ session: unfinished.base, isNew: unfinished.isNew, resumed: unfinished })}
          onDiscard={() => discardDraft(unfinished)}
        />
      )}
      {showIntro && <IntroSteps t={t} onTheme={startFromTheme} onStarters={browseStarters} onDismiss={dismissIntro} />}

      {isError ? (
        <FailedCard
          title={t('training.sessions.loadFailed', 'Could not load your practice sessions')}
          action={{ label: t('training.sessions.retry', 'Try again'), onClick: refetch, testId: 'sessions-retry' }}
          testId="sessions-load-error"
        />
      ) : hero ? (
        <PracticeHero
          t={t}
          locale={locale}
          item={hero}
          onOpen={() => hero.kind === 'session' && setCardId(hero.session.id)}
          onEdit={hero.kind === 'session' ? () => editSaved(hero.session) : undefined}
          onPlan={hero.kind === 'slot' ? () => setPlanning(hero.occurrence) : undefined}
        />
      ) : showEmpty ? (
        <EmptyCard
          icon={HiOutlineClipboardDocumentList}
          title={t('training.hub.emptyTitle', 'No practice sessions coming up')}
          body={TRAINING_GROUPS_ENABLED
            ? t('training.sessions.emptyBody', 'Build a practice session: pick drills from your library or make new ones.')
            : t('training.sessions.emptyBodyPlain', 'Build a practice session: pick drills from your library or make new ones.')}
          action={{ label: t('training.week.planTraining', 'Plan a practice session'), onClick: () => setChoosingNew(true), icon: HiPlus, testId: 'sessions-empty-plan' }}
          testId="sessions-empty"
        >
          {/* r28 O2 (owner option A): the Treenit video, quiet, under the button. */}
          <FeatureVideoLink
            id="treenit"
            text={(length) => t('training.video.watchShort', 'Watch the video ({{length}})', { length })}
            testId="sessions-empty-video"
            className="-mb-2"
          />
        </EmptyCard>
      ) : null}

      {!isError && (
        <section className={`${HOME_CARD} flex flex-col gap-1 px-3 pb-3 pt-2`} data-testid="home-training-panel" aria-label={t('training.hub.calendar', 'Calendar')}>
          {/* A small Kuukausi / Viikko toggle at most (r5): the month stays compact and visible. */}
          {/* Wraps with large text so the toggle stays inside the card. */}
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 pl-1">
            <span className={sectionLabelStyle}>{t('training.hub.calendar', 'Calendar')}</span>
            <div role="group" aria-label={t('training.calendar.viewLabel', 'Calendar view')} className={`${segmentTrackStyle} ml-auto`}>
              {(['month', 'week'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={calendarView === v}
                  onClick={() => chooseCalendar(v)}
                  className={`${calendarView === v ? segmentFixedSelectedStyle : segmentFixedStyle} px-[12px]!`}
                  data-testid={`sessions-mode-${v}`}
                >
                  {v === 'month' ? t('training.calendar.month', 'Month') : t('training.calendar.week', 'Week')}
                </button>
              ))}
            </div>
          </div>
          <TrainingCalendar
            t={t}
            locale={locale}
            today={today}
            sessions={sessions}
            games={games}
            schedule={schedule}
            onOpenPractice={(s) => setCardId(s.id)}
            onPlanDate={(date) => setEditing({ session: sessionForDate(sessions, date), isNew: true })}
            onPlanSlot={(date, slot) => setPlanning({ date, slot })}
            onOpenGame={onOpenGame}
            onAddSlots={() => setSettingsOpen('slots')}
            view={calendarView}
            compact
          />
        </section>
      )}

      {!isError && (agenda.length > 0 || past.length > 0) && (
        <section className="flex flex-col gap-2" aria-labelledby="training-agenda-title" data-testid="training-agenda">
          {agenda.length > 0 && (
            <>
              <h3 id="training-agenda-title" className={`${sectionLabelStyle} px-1 pt-1`}>
                {t('training.hub.upcoming', 'Coming up')}
              </h3>
              <ul className={groupedListStyle} aria-labelledby="training-agenda-title">
                {(allAgenda ? agenda : agenda.slice(0, AGENDA_SHOWN)).map((item) => (
                  <AgendaRow
                    key={item.kind === 'session' ? item.session.id : item.kind === 'game' ? `g-${item.game.id}` : `s-${item.date}-${item.occurrence.slot.id}`}
                    t={t}
                    locale={locale}
                    item={item}
                    attendanceEnabled={attendanceEnabled}
                    onOpenSession={(id) => setCardId(id)}
                    onOpenGame={onOpenGame}
                    onPlanSlot={(o) => setPlanning(o)}
                  />
                ))}
              </ul>
              {!allAgenda && agenda.length > AGENDA_SHOWN && (
                <button type="button" onClick={() => setAllAgenda(true)} className={`${secondaryButtonStyle} self-center`} data-testid="agenda-show-all">
                  {t('training.sessions.showAllPast', 'Show all ({{n}})', { n: agenda.length })}
                </button>
              )}
            </>
          )}
          {past.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => setShowPast((v) => !v)}
                aria-expanded={showPast}
                className="flex min-h-11 items-center gap-2 self-start rounded-full px-2 text-[14px] font-semibold text-ink-3 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                data-testid="sessions-past"
              >
                {t('training.sessions.past', 'Past')} ({past.length})
                <HiOutlineChevronRight className={`h-4 w-4 transition-transform ${showPast ? 'rotate-90' : ''}`} aria-hidden="true" />
              </button>
              {showPast && (
                <ul className={groupedListStyle} aria-label={t('training.sessions.past', 'Past')}>
                  {(allPast ? past : past.slice(0, PAST_SHOWN)).map((s) => (
                    <AgendaRow
                      key={s.id}
                      t={t}
                      locale={locale}
                      item={{ kind: 'session', date: s.date, time: s.startTime, session: s }}
                      attendanceEnabled={attendanceEnabled}
                      onOpenSession={(id) => setCardId(id)}
                    />
                  ))}
                </ul>
              )}
              {showPast && !allPast && past.length > PAST_SHOWN && (
                <button type="button" onClick={() => setAllPast(true)} className={`${secondaryButtonStyle} self-center`}>
                  {t('training.sessions.showAllPast', 'Show all ({{n}})', { n: past.length })}
                </button>
              )}
            </>
          )}
        </section>
      )}

      {/* Aktiivinen aika without a plan (owner Q4 = A, mock picture 14). */}
      <div className={`${HOME_CARD} flex flex-col`}>
        <ActiveClockRow t={t} onOpen={() => setClockOpen(true)} />
      </div>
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
      {/* r28 O2 (owner option A): the Treenit video, a quiet link at the end of the list. The empty
          card carries its own, so the list's end has none then. */}
      {!showEmpty && (
        <div className="flex justify-center">
          <FeatureVideoLink
            id="treenit"
            text={(length) => t('training.video.watchTreenit', 'Watch the Training video ({{length}})', { length })}
            testId="training-video"
          />
        </div>
      )}
      </div>
      )}

      <BodyLayer>
        {clockOpen && <ActiveClock t={t} locale={locale} onClose={() => setClockOpen(false)} />}
        {choosingNew && (
          <ChoiceSheet
            title={t('training.sessions.new', 'New practice session')}
            testId="training-new-sheet"
            onClose={() => setChoosingNew(false)}
            options={[
              // Polish #11: the suggested way first (as on a slot day's sheet), then blank, then the AI.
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
        {planning && (
          <PlanSlotSheet
            t={t}
            locale={locale}
            title={[capitalized(new Intl.DateTimeFormat(locale || undefined, { weekday: 'short', day: 'numeric', month: 'numeric' }).format(new Date(`${planning.date}T12:00:00`))), formatClock(planning.slot.start)].join(' ')}
            previous={previousPracticeWithDrills(sessions, planning.date)}
            onUsePrevious={() => {
              const session = sessionFromPrevious(sessions, planning) ?? sessionForSlot(sessions, planning);
              setPlanning(null);
              setEditing({ session, isNew: true });
            }}
            onFromTheme={() => {
              openFromTheme(sessionForSlot(sessions, planning), `${planning.date} ${planning.slot.start}`);
              setPlanning(null);
            }}
            onPlan={() => {
              setEditing({ session: sessionForSlot(sessions, planning), isNew: true });
              setPlanning(null);
            }}
            onClose={() => setPlanning(null)}
          />
        )}
        {settingsOpen && <TrainingSettingsSheet initialSection={settingsOpen === 'slots' ? 'slots' : undefined} onClose={() => setSettingsOpen(null)} />}
        {fromTheme && (
          <ThemePracticeFromLibrary
            key={fromTheme.run}
            locale={locale}
            teamId={fromTheme.session.teamId}
            sessions={sessions}
            initialMinutes={fromTheme.session.durationMinutes ?? 75}
            initialDate={fromTheme.session.date}
            kept={fromTheme.kept}
            onKeep={keepTheme}
            onStartOver={() => {
              writeKeptTheme(userId, null);
              setFromTheme({ ...fromTheme, kept: null, run: fromTheme.run + 1 });
            }}
            onApply={({ theme, minutes, blocks, date }) => {
              writeKeptTheme(userId, null);
              // The suggestion opens in the session editor, where everything stays editable.
              setEditing({ session: { ...fromTheme.session, ...(date ? { date } : {}), theme, durationMinutes: minutes, blocks }, isNew: true });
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
            onEdit={() => editSaved(cardSession)}
            onClose={() => setCardId(null)}
            onDelete={deleteSession}
            active={!editing}
          />
        )}
        {editing && (
          <SessionEditor
            session={editing.session}
            isNew={editing.isNew}
            aiDraft={editing.ai}
            planPhoto={editing.photo}
            resumed={editing.resumed}
            onDraftChange={keepDraft}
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

/** An unplanned slot's "Suunnittele" chip (beside the row, or under its title when the row is narrow). */
const PLAN_CHIP = 'rounded-full bg-action/10 px-3 py-1 text-[13px] font-bold text-action ring-1 ring-inset ring-action/50';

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

const capitalized = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

/**
 * "Näin aloitat" (release review U2, redone in r5): three steps as a picture -
 * pick a theme, get drills from the starter drills, open the practice card on
 * the pitch - and ONE primary button. Shown until dismissed, while there is no
 * practice yet.
 */
function IntroSteps({ t, onTheme, onStarters, onDismiss }: { t: TFunction; onTheme: () => void; onStarters: () => void; onDismiss: () => void }) {
  const steps = [
    { n: 1, title: t('training.intro.step1', 'Pick a theme'), body: t('training.intro.step1Body', 'Passing, finishing, 1v1 ...') },
    {
      n: 2,
      title: t('training.intro.step2', 'Get the drills'),
      body: t('training.intro.step2Body', 'Suggested from {{count}} starter drills', { count: STARTER_DRILL_COUNT }),
    },
    { n: 3, title: t('training.intro.step3', 'Open it on the pitch'), body: t('training.intro.step3Body', 'A timer and the next drill on the practice card') },
  ];
  return (
    <section className={`${HOME_CARD} relative flex flex-col gap-4 p-5`} aria-labelledby="training-intro-title" data-testid="training-intro">
      <button
        type="button"
        onClick={onDismiss}
        aria-label={t('training.intro.dismissLabel', 'Hide the introduction')}
        className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-full text-ink-3 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
        data-testid="training-intro-close"
      >
        <HiXMark className="h-5 w-5" aria-hidden="true" />
      </button>
      <div className="pr-10">
        <p className={sectionLabelStyle}>{t('training.intro.eyebrow', 'How to start')}</p>
        <h2 id="training-intro-title" className="mt-1 font-display text-[26px] font-bold leading-[1.1] text-ink">
          {t('training.intro.title', 'A practice session ready in minutes')}
        </h2>
      </div>
      <ol className="relative flex flex-col gap-3.5" data-testid="training-intro-steps">
        {/* The line that joins the three discs. */}
        <span className="absolute bottom-4 left-[17px] top-4 w-px bg-white/15" aria-hidden="true" />
        {steps.map((step) => (
          <li key={step.n} className="relative flex items-start gap-3.5">
            <span className="relative flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-action font-display text-[19px] font-bold text-on-action shadow-[0_0_0_4px_var(--color-surface)]">
              {step.n}
            </span>
            <span className="min-w-0 pt-0.5">
              <span className="block text-[16px] font-semibold leading-snug text-ink">{step.title}</span>
              {step.n === 2 ? (
                <button
                  type="button"
                  onClick={onStarters}
                  className="relative block text-left text-[14px] leading-snug text-ink-2 underline after:absolute after:inset-x-0 after:-inset-y-3 after:content-[''] decoration-ink-3 underline-offset-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                  data-testid="training-intro-starters"
                >
                  {step.body}
                </button>
              ) : (
                <span className="block text-[14px] leading-snug text-ink-3">{step.body}</span>
              )}
            </span>
          </li>
        ))}
      </ol>
      <button type="button" onClick={onTheme} className={`${primaryButtonStyle} w-full`} data-testid="training-intro-theme">
        <HiOutlineLightBulb className="h-5 w-5" aria-hidden="true" />
        {t('training.hub.startFromTheme', 'Start from a theme')}
      </button>
    </section>
  );
}

/**
 * One "Tulossa" row (r5 design 4): a date block, then the time and title with
 * "4 harjoitetta · 90 min" and the first drill's picture; a game with a flag;
 * an unplanned slot with a "Suunnittele" chip. A held practice is green ("Pidetty").
 */
function AgendaRow({
  t,
  locale,
  item,
  attendanceEnabled,
  onOpenSession,
  onOpenGame,
  onPlanSlot,
}: {
  t: TFunction;
  locale?: string;
  item: AgendaItem;
  attendanceEnabled: boolean;
  onOpenSession: (id: string) => void;
  onOpenGame?: (id: string) => void;
  onPlanSlot?: (o: SlotOccurrence) => void;
}) {
  const day = new Date(`${item.date}T12:00:00`);
  const weekday = new Intl.DateTimeFormat(locale || undefined, { weekday: 'short' }).format(day).replace(/\.$/, '');
  const done = item.kind === 'session' && item.session.status === 'done';
  const tap =
    item.kind === 'session'
      ? () => onOpenSession(item.session.id)
      : item.kind === 'game'
        ? onOpenGame && (() => onOpenGame(item.game.id))
        : onPlanSlot && (() => onPlanSlot(item.occurrence));

  let title: string;
  let titleMuted = false;
  let summary: string;
  let thumb: React.ReactNode = null;
  if (item.kind === 'session') {
    const s = item.session;
    title = s.theme?.trim() || t('training.sessions.noTheme', 'No theme');
    titleMuted = !s.theme?.trim();
    const count = drillCount(s.blocks);
    // No-break spaces: "4 drills" and "57 min" each stay on one line.
    summary =
      count === 0
        ? t('training.sessions.noDrillsYet', 'No drills yet')
        : [
            t('training.sessions.drillCount', '{{count}} drills', { count }),
            t('training.drills.minutesShort', '{{n}} min', { n: s.durationMinutes ?? blocksTotalMinutes(s.blocks) }),
          ]
            .map((x) => x.replace(/ /g, '\u00a0'))
            .join(' · ');
    const first = sessionTiles(s.blocks).find((tile) => tile.kind === 'drill');
    if (first && first.kind === 'drill') thumb = <DrillPicture diagram={first.diagram} kind={first.phase} fallbackWidth={58} className="h-[44px] w-[58px]" phaseBadge={false} />;
    else if (s.blocks.length > 0) thumb = (
      <span className="drill-pic flex h-[44px] w-[58px] flex-shrink-0 items-center justify-center bg-sky-400/15 text-sky-300">
        <BreakDrop />
      </span>
    );
  } else if (item.kind === 'game') {
    title = item.game.opponent ? t('training.week.vs', 'vs {{opponent}}', { opponent: item.game.opponent }) : t('training.week.game', 'Game');
    summary = t('training.week.game', 'Game');
  } else {
    title = t('training.calendar.slot', 'Practice slot');
    summary = [t('training.hub.notPlanned', 'Not planned yet'), item.occurrence.slot.location].filter(Boolean).join(' · ');
  }

  // The row's colour (r5): orange = a practice, blue = a game, green = held; a slot's bar is dashed.
  const accent = done ? 'text-win' : item.kind === 'game' ? 'text-sky-300' : item.kind === 'slot' ? 'text-ink-2' : 'text-action';
  const bar = done ? 'bg-win' : item.kind === 'game' ? 'bg-sky-400' : item.kind === 'slot' ? 'border-l-2 border-dashed border-white/30' : 'bg-action';
  return (
    // @container (final review S15): an unplanned slot's "Suunnittele" chip moves under the title when the row is
    // narrow (below 23 rem: a 360 px phone, or large text), so the title is no longer cut to "Harjoi…".
    <li className="@container relative before:absolute before:top-0 before:left-[72px] before:right-0 before:h-px before:bg-hairline first:before:hidden">
      <button
        type="button"
        onClick={tap || undefined}
        disabled={!tap}
        className="flex min-h-[72px] w-full items-center gap-3 py-3 pl-3 pr-3 text-left transition-colors hover:bg-white/[0.04] active:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action"
        data-testid={item.kind === 'session' ? 'session-row' : item.kind === 'game' ? 'agenda-game-row' : 'agenda-slot-row'}
        data-done={done ? 'true' : undefined}
      >
        <span className="flex w-[44px] flex-shrink-0 flex-col items-center" aria-hidden="true">
          <span className="text-[12px] font-semibold uppercase leading-none tracking-[0.16em] text-ink-3">{weekday}</span>
          <span className="mt-1 font-display text-[26px] font-bold leading-none tabular-nums text-ink">{day.getDate()}</span>
        </span>
        <span className={`w-[3px] flex-shrink-0 self-stretch rounded-full ${bar}`} aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-baseline gap-2 tight:flex-wrap tight:gap-y-0">
            {item.time && <span className={`flex-shrink-0 font-display text-[19px] font-bold leading-none tabular-nums ${accent}`}>{formatClock(item.time)}</span>}
            <span
              className={`min-w-0 truncate tight:whitespace-normal tight:overflow-visible tight:break-words text-[16px] leading-snug ${titleMuted ? 'font-medium text-ink-3' : 'font-semibold text-ink'}`}
              data-testid={item.kind === 'session' ? 'session-row-title' : undefined}
            >
              {title}
            </span>
          </span>
          <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[14px] leading-snug text-ink-3">
            <span className="sr-only">{new Intl.DateTimeFormat(locale || undefined, { weekday: 'long', day: 'numeric', month: 'numeric' }).format(day)}</span>
            {done && (
              <span className="flex-shrink-0 rounded-full bg-win/15 px-1.5 py-px text-[11px] font-bold uppercase tracking-[0.06em] text-win" data-testid="session-held">
                {t('training.hub.held', 'Held')}
              </span>
            )}
            {item.kind === 'session' && attendanceEnabled && <AttendanceChip t={t} session={item.session} />}
            <span className="min-w-0 truncate tight:whitespace-normal tight:overflow-visible tight:break-words" data-testid={item.kind === 'session' ? 'session-row-summary' : undefined}>
              {summary}
            </span>
          </span>
          {item.kind === 'slot' && (
            <span className={`${PLAN_CHIP} mt-1.5 inline-block @min-[23rem]:hidden`} data-testid="agenda-plan-chip-below">
              {t('training.hub.plan', 'Plan')}
            </span>
          )}
        </span>
        {item.kind === 'slot' ? (
          <span className={`${PLAN_CHIP} hidden flex-shrink-0 @min-[23rem]:inline-block`} data-testid="agenda-plan-chip">
            {t('training.hub.plan', 'Plan')}
          </span>
        ) : item.kind === 'game' ? (
          <HiOutlineFlag className="h-6 w-6 flex-shrink-0 text-sky-300" aria-hidden="true" />
        ) : (
          thumb
        )}
      </button>
    </li>
  );
}
