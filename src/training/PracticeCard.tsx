'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  HiArrowPath,
  HiChevronDown,
  HiOutlineArrowsPointingOut,
  HiOutlineBellAlert,
  HiOutlineBellSlash,
  HiOutlineCheck,
  HiOutlineClipboardDocumentList,
  HiOutlinePencil,
  HiOutlineShare,
  HiOutlineUserGroup,
  HiPlay,
  HiPlus,
} from 'react-icons/hi2';
import { EmptyCard } from '@/components/StateCards';
import {
  ModalStickyPrimary,
  Z_LAYER,
  chipSelectedStyle,
  chipStyle,
  errorBoxStyle,
  groupedListStyle,
  listRowStyle,
  modalStickyBarStyle,
  primaryButtonStyle,
  secondaryButtonStyle,
  sectionLabelStyle,
  subtextStyle,
  useCollapsingHeader,
} from '@/styles/modalStyles';
import TrainingModal from './TrainingModal';
import ConfirmationModal from '@/components/ConfirmationModal';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { useToast } from '@/contexts/ToastProvider';
import { useWakeLock } from '@/hooks/useWakeLock';
import { usePracticeTeams } from './usePracticeTeams';
import { usePersonnel } from '@/hooks/usePersonnel';
import DrillPicture from './DrillPicture';
import { fitBoard, useLandscape } from './DiagramFullscreen';
import { DrillAdaptations, TextParagraphs } from './DrillEditor';
import { pointListLabel } from './pointLists';
import { DrillView } from './CardDrillView';
import PracticeRun, { BREAK_BLUE, BreakDropIcon, runBlockName } from './PracticeRun';
import PracticeSummary from './PracticeSummary';
import PastSessionView from './PastSessionView';
import RastiRun from './RastiRun';
import { activeKindOf, enteredBlocks, liveEnteredBlock, rastiCue, rastiSectionAt, rastiSections, roundsText, setName, setTitle, type RastiCue } from './rasti';
import { VIBRATION, canVibrate, usePauseReminder, useVibrationSetting, vibrate } from './vibration';
import RastiSetGroup from './RastiSetGroup';
import { finishActiveTime, isPaused, pauseActive, resumeActive, showsActiveTarget, startActiveTime, type ActiveTimeRecord, type LiveActiveTime } from './activeTime';
import { useActiveTimeRecords, useLiveActiveTime } from './useActiveTime';
import MeasureEditor from './MeasureEditor';
import { detachOthers, stopClockForRun } from './measurementLinks';
import {
  addMinute,
  advanceTimer,
  backToPrevious,
  isBreakBlock,
  isHeldSession,
  readRunFinish,
  readRunTimer,
  skipToNext,
  stopRun,
  writeRunFinish,
  writeRunTimer,
  coverRunRoot,
  type AdvanceResult,
  type RunFinish,
} from './practiceRun';
import { practiceAgeGroup, practiceAgeLabel, practiceGroupLabel, practiceTeamName } from './drillLibraryLogic';
import { blockName, groupLabel, modelName, partDrillName } from './SessionBlocks';
import { effectiveGroups, groupPool, localDate, partDrillStarts, rotationSchedule, stationLabel } from './sessionBuilder';
import { useTrainingRoster, useTrainingSettings } from './useTrainingSettings';
import { lazyModal } from '@/components/lazyModal';
import {
  attendanceCounts,
  attendanceStatusOf,
  blockIndexByClock,
  cardAttendance,
  minutesToClock,
  clockToMinutes,
  coachPartView,
  partCoachIds,
  partRoundAt,
  regroupFromPresent,
  sessionTimeline,
  setAttendance,
  startTimer,
  timerSignal,
  timerStatus,
  toggledAttendance,
  type CardAttendance,
  type PracticeTimer,
  type TimerStatus,
  type TimelineEntry,
} from './practiceCardLogic';
import type { ActivityBlock, DrillCopy, GroupsBlock, LevelVariant, PointListKind, TrainingRunRating, TrainingSession } from './types';
import { TRAINING_GROUPS_ENABLED } from './feature';
import { formatClock } from '@/utils/localeFormat';

/**
 * The Practice Card (harjoituskortti): the whole session as one glanceable
 * view for the field. The harjoitteet in order with their clock times, the one
 * on now highlighted, "Ryhmissä" parts by model (A the same harjoitteet per
 * group, B pistes with the rotation table, C each coach's route) with the
 * named groups and who leads them (#10 / #12), and each coach's OWN view when
 * the coach picks themselves ("Näytä": A "your group: 1 -> 2 -> 3", B "your
 * piste, groups coming 2 -> 3 -> 1", C "your group's route"); drill pictures
 * that open full size, instructions and coaching points, level variants; a
 * simple timer (start / next / stop) and - only when the coach has turned
 * name-by-name attendance on (#3) - attendance (present / absent). Big type
 * and 44+ px targets for outdoor use; the screen stays awake while it is open.
 *
 * Works offline: the session and the roster come from the local-first
 * stores, and every change (attendance, groups) is saved through
 * `onChange` (useTrainingSessions: IndexedDB at once, the cloud push queued).
 * Plan: docs/03-active-plans/training-planner-plan.md, sections 5 and 13.
 */

export interface PracticeCardProps {
  session: TrainingSession;
  /** Save a change made on the card (attendance, groups). Resolves false when it failed. */
  onChange: (session: TrainingSession) => Promise<boolean>;
  /** Opens the session editor. Absent in the basic layout (light version: no session builder). */
  onEdit?: () => void;
  onClose: () => void;
  /**
   * Delete the practice (r33 T4: the held practice's ⋯ menu; the planned one deletes in the editor).
   * Resolves false when it failed.
   */
  onDelete?: (id: string) => Promise<boolean>;
  /** False while another surface (the session editor) is on top. */
  active?: boolean;
}

type T = ReturnType<typeof useTranslation>['t'];

/** "Jaa" (#8): loaded when the coach opens it; the file making is loaded only on a format tap. */
const PracticeShareSheet = lazyModal(() => import('./PracticeShareSheet'), { warm: false });
/** r38 A22: the share sheet ahead of its first "Jaa" (called by the Treenit panel when idle). */
export const preloadPracticeCardViews = (): Promise<void> => PracticeShareSheet.preload();
/**
 * Final review S7 / owner D3: the file-making code (PDF, images) fetched when a card opens, so the
 * first "Jaa" works offline on the field (the service worker keeps the chunk; this session keeps the
 * module). Never throws: offline with nothing cached, the share sheet says so when it is used.
 */
export const preloadShareCode = (): Promise<void> => import('./sharePractice').then(
  () => undefined,
  () => undefined,
);

/**
 * The block timer of one session, kept in localStorage (Treenit back fix: it
 * survives the card closing with back, a reload and the app closing). UI state
 * only; never synced. See readRunTimer for the stale-run rule.
 */
function usePracticeTimer(sessionId: string): [PracticeTimer | null, (timer: PracticeTimer | null) => void] {
  const [timer, setTimerState] = useState<PracticeTimer | null>(() => readRunTimer(sessionId));
  const setTimer = useCallback(
    (next: PracticeTimer | null) => {
      setTimerState(next);
      writeRunTimer(sessionId, next);
    },
    [sessionId],
  );
  return [timer, setTimer];
}

/**
 * A run that is over but not yet saved (the summary is open), kept like the
 * timer so a reload, a closed card or a closed app brings the summary back.
 */
function useFinishedRun(sessionId: string): [RunFinish | null, (run: RunFinish | null) => void] {
  const [run, setRunState] = useState<RunFinish | null>(() => readRunFinish(sessionId));
  const setRun = useCallback(
    (next: RunFinish | null) => {
      setRunState(next);
      writeRunFinish(sessionId, next);
    },
    [sessionId],
  );
  return [run, setRun];
}

/** The time now, ticking every second while the timer runs and every 30 s otherwise. */
function useNow(fast: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), fast ? 1000 : 30_000);
    return () => window.clearInterval(id);
  }, [fast]);
  return now;
}

const VIEWER_KEY = 'matchops.training.cardViewer';

/**
 * Whose view the card shows ("Näytä": everyone, or one coach's own view of the
 * groups parts). Remembered on this device: a coach's phone shows their view.
 */
function useViewer(): [string | null, (id: string | null) => void] {
  const [viewer, setViewerState] = useState<string | null>(() => {
    try {
      return typeof window === 'undefined' ? null : window.localStorage.getItem(VIEWER_KEY);
    } catch {
      return null;
    }
  });
  const setViewer = useCallback((id: string | null) => {
    setViewerState(id);
    try {
      if (id) window.localStorage.setItem(VIEWER_KEY, id);
      else window.localStorage.removeItem(VIEWER_KEY);
    } catch {
      // Storage unavailable: the choice holds for this view.
    }
  }, []);
  return [viewer, setViewer];
}

const THUMB_HINT_KEY = 'matchops.training.thumbHintSeen';

/**
 * "Suurenna painamalla" (phase 1 P): shown once on this device, under the
 * first drill picture of the first Practice Card that has one; remembered as
 * seen as soon as it shows. Storage unavailable: shown, never remembered.
 */
function useThumbHint(hasPicture: boolean): boolean {
  const [show] = useState(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem(THUMB_HINT_KEY) !== '1';
    } catch {
      return false;
    }
  });
  const shown = show && hasPicture;
  useEffect(() => {
    if (!shown) return;
    try {
      window.localStorage.setItem(THUMB_HINT_KEY, '1');
    } catch {
      // Storage unavailable: the hint shows again next time.
    }
  }, [shown]);
  return shown;
}

/** "60 min" never breaks between the number and "min" (C3). */
const keepTogether = (text: string) => text.replace(/ /g, '\u00a0');

/** The round 48 px button of the timer bar. */
const TIMER_ICON_BTN =
  'flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full s1-raised text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';

export const attendanceLabel = (t: T, status: CardAttendance): string =>
  status === 'present' ? t('training.card.status.present', 'Present') : t('training.card.status.absent', 'Absent');

export default function PracticeCard({ session, onChange, onEdit, onClose, onDelete, active = true }: PracticeCardProps) {
  // D2: while open, this surface handles back; the app-wide root guard stays off.
  useEffect(() => coverRunRoot(), []);
  const { t, i18n } = useTranslation();
  const [view, setView] = useState<
    | { kind: 'drill'; title: string; item: DrillCopy; big?: boolean }
    | { kind: 'attendance' }
    | { kind: 'share' }
    // "Muokkaa mittausta" (owner 2026-12-18): the seam editor over the summary / the held practice.
    | { kind: 'measure'; record: ActiveTimeRecord }
    | null
  >(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [timer, setTimer] = usePracticeTimer(session.id);
  // r5: the run is over and the summary is open (not saved yet).
  const [finished, setFinished] = useFinishedRun(session.id);
  // Stop asks first (release review U3): one mis-tap on the field must not end the running practice.
  // 'finish': ⏭ on the practice's last block asks the same question (r36, logic review #5).
  const [stopAsk, setStopAsk] = useState<false | 'stop' | 'finish'>(false);
  // Aktiivinen aika of this run (localStorage like the timer) and "VAIHTO!" on a round change.
  const [live, setLive] = useLiveActiveTime(session.id);
  // r35 rules 14-15: "VAIHTO!" or the new-set cue over the rasti view (null: none).
  const [cue, setCue] = useState<RastiCue>(null);
  const { records: activeRecords, save: saveActive } = useActiveTimeRecords();
  const { showToast } = useToast();
  /** r35 rule 28: a run's measurement replaces the practice's older one(s) with no question (they stay in Aiemmat mittaukset). */
  const saveRunRecord = useCallback(
    async (record: ActiveTimeRecord) => {
      const saved = await saveActive(record);
      if (saved) await detachOthers(activeRecords, saveActive, session.id, saved.id);
      return saved;
    },
    [saveActive, activeRecords, session.id],
  );
  const now = useNow(!!timer || !!live);
  const [vibrateOn, setVibrateOn] = useVibrationSetting();
  const [vibrationSupported] = useState(canVibrate);
  const scrollRef = useRef<HTMLDivElement>(null);

  const teams = usePracticeTeams();
  // The whole age group (#2): the master roster.
  const roster = useTrainingRoster();
  const { attendanceEnabled, levels, runs, saveRun } = useTrainingSettings();
  const { data: personnel = [] } = usePersonnel();
  const [viewerId, setViewer] = useViewer();
  // The session's team's age group, else the one all teams share (stored with a measurement, so never its label).
  const ageGroup = useMemo(() => practiceAgeGroup(teams, session.teamId), [teams, session.teamId]);
  // The header names who the practice is for, as the PDF does (U11): "Whole age group" only when nothing tells.
  const forWhom = useMemo(() => practiceGroupLabel(teams, session.teamId, i18n?.language), [teams, session.teamId, i18n?.language]);
  // The shared files' header (#8): the practice's team, else the coach's only team.
  const teamName = useMemo(() => practiceTeamName(teams, session.teamId), [teams, session.teamId]);
  const rosterIds = useMemo(() => roster.map((p) => p.id), [roster]);
  const names = useMemo(() => new Map(roster.map((p) => [p.id, p.nickname || p.name])), [roster]);
  const playerName = useCallback((id: string) => names.get(id) ?? '?', [names]);
  const coachName = useCallback((id: string) => personnel.find((p) => p.id === id)?.name, [personnel]);
  // Ryhmissä hidden (#20): no level names, no coach views; an old groups part still shows (harjoitteet, groups, players).
  const levelName = (id?: string) => (TRAINING_GROUPS_ENABLED && id ? levels.find((l) => l.id === id)?.name : undefined);
  const here = useMemo(() => groupPool(rosterIds, session.attendance, attendanceEnabled), [rosterIds, session.attendance, attendanceEnabled]);
  // "Näytä": the coaches who lead a group or a piste in this session.
  const viewers = useMemo(
    () =>
      (TRAINING_GROUPS_ENABLED ? partCoachIds(session.blocks) : []).map((id) => ({ id, name: coachName(id) })).filter((x): x is { id: string; name: string } => !!x.name),
    [session.blocks, coachName],
  );
  const viewer = viewers.some((v) => v.id === viewerId) ? viewerId : null;

  // D3: the share code ahead of the first "Jaa" (often offline on the field).
  useEffect(() => {
    void PracticeShareSheet.preload().catch(() => undefined);
    void preloadShareCode();
  }, []);

  // --- Keep the screen awake while the card is open.
  const { syncWakeLock } = useWakeLock();
  useEffect(() => {
    void syncWakeLock(true);
    return () => {
      void syncWakeLock(false);
    };
  }, [syncWakeLock]);

  /** X / Escape: closes the stop question or an open view first. */
  const requestClose = useCallback(() => {
    if (stopAsk) setStopAsk(false);
    else if (view) setView(null);
    else onClose();
  }, [stopAsk, view, onClose]);
  const summaryOpen = !!finished;
  // The share sheet answers Escape itself (it stays open while the files are made).
  // The picture on the full screen (#21) answers Escape and back itself.
  // The stop question answers Escape itself (ConfirmationModal); the summary answers its own.
  // The measurement editor answers Escape and back itself (it asks before dropping changes).
  useEscapeToClose(active && !summaryOpen && !stopAsk && view?.kind !== 'share' && view?.kind !== 'measure' && !(view?.kind === 'drill' && view.big), requestClose);
  // --- What is on now: the timer's block, else the clock's (the session is today).
  const timeline = useMemo(() => sessionTimeline(session.blocks, session.startTime), [session.blocks, session.startTime]);
  const cardSections = useMemo(() => rastiSections(session.blocks), [session.blocks]);
  // P: the one-time "Suurenna painamalla" under the first single drill's picture.
  const hintIndex = timeline.findIndex((e) => e.block.type === 'activity' && !!e.block.diagram);
  const tapHint = useThumbHint(hintIndex >= 0);
  const status = timer ? timerStatus(timer, session.blocks, now) : null;
  const nowDate = new Date(now);
  const clockIndex = blockIndexByClock(timeline, session, localDate(nowDate), nowDate.getHours() * 60 + nowDate.getMinutes());
  const currentIndex = status ? status.blockIndex : clockIndex;
  const totalMinutes = timeline.length > 0 ? timeline[timeline.length - 1].endMinute : 0;
  const start = clockToMinutes(session.startTime);

  // --- Aktiivinen aika follows the run (owner 2026-12-18): each block entered is noted; a break
  // block pauses the clock and its end resumes it; in rasti mode the next round pauses it for the
  // change ("Vaihto", RASTI_CHANGE_MS). The countdown itself never waits (Q2).
  // r35 rule 12: no start question. A plan with rastit always runs them as rastit; only a timer
  // started as "Järjestyksessä" in an older build ('flow') finishes in order.
  const rastiMode = !!timer && timer.mode !== 'flow';
  const liveRef = useRef<LiveActiveTime | null>(live);
  useEffect(() => {
    liveRef.current = live;
  }, [live]);
  const blockLabel = useCallback(
    (index: number, mode: boolean): string => {
      const b = session.blocks[index];
      if (!b) return '';
      if (activeKindOf(session.blocks, index, mode) === 'rasti') return setTitle(t, session.blocks, rastiSectionAt(session.blocks, index)!);
      return isBreakBlock(b) ? runBlockName(t, b) : blockName(t, b);
    },
    [session.blocks, t],
  );
  const [runRecord, setRunRecord] = useState<ActiveTimeRecord | null>(null);
  const timerRef = useRef<PracticeTimer | null>(timer);
  useEffect(() => {
    timerRef.current = timer;
  }, [timer]);

  /**
   * Every timer move (auto, Next, Previous, stop) goes through here: the
   * measurement notes the blocks entered (and pauses / resumes on breaks and
   * rasti changes); when the run ends, the measurement is finished and saved
   * (kept in localStorage until the save succeeds).
   */
  const applyAdvance = useCallback(
    (result: AdvanceResult) => {
      const prev = timerRef.current;
      let current = liveRef.current;
      const next = result.finished ? null : result.timer;
      if (current && prev && next && (prev.blockIndex !== next.blockIndex || prev.startedAt !== next.startedAt)) {
        const mode = next.mode !== 'flow';
        // Each entered block knows the one the run left (the timer, not the measurement's notes, is the record).
        let from = prev.blockIndex;
        for (const e of enteredBlocks(prev, next, session.blocks)) {
          current = liveEnteredBlock(current, session.blocks, e.index, e.at, mode, blockLabel(e.index, mode), from);
          from = e.index;
        }
        setLive(current);
        // A new round ("VAIHTO!") or round 1 of a set (the new-set cue) on the whole screen, with a
        // long buzz - only for a change under a minute old (a phone that slept catches up silently).
        const nextCue = mode ? rastiCue(prev, next, session.blocks, Date.now()) : null;
        setCue(nextCue);
        if (nextCue && vibrateOn) vibrate(VIBRATION.rastiChange);
      } else if (!next) {
        setCue(null);
      }
      if (result.finished) {
        if (current) {
          const record = finishActiveTime(current, result.finished.endedAt);
          setRunRecord(record);
          void saveRunRecord(record).then((saved) => {
            if (saved) setLive(null);
          });
        }
        setFinished(result.finished);
        setTimer(null);
      } else if (next) setTimer(next);
      else setTimer(null);
    },
    [session.blocks, blockLabel, setLive, vibrateOn, saveRunRecord, setFinished, setTimer],
  );

  // ONE reminder (r36 T32): every pause that waits for the coach (their Tauko, a rasti set start or
  // change) buzzes once at 3 min and turns the status line orange. A plan break never reminds.
  const overdue = usePauseReminder(live, now, vibrateOn);

  // A run that ended while its measurement could not be saved (offline store error, app closed
  // mid-save): try again when the card opens on its summary. Once, on open: a run ending while
  // the card is open saves in applyAdvance.
  // A measurement with no run at all (the run was dropped as stale or its blocks changed) has
  // nothing to finish against and is dropped.
  useEffect(() => {
    if (!live || timer) return;
    if (!finished) {
      setLive(null);
      return;
    }
    const record = finishActiveTime(live, finished.endedAt);
    void saveRunRecord(record).then((saved) => {
      if (saved) setLive(null);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on open only (see above)
  }, []);

  /** Start: the timer and the measurement (the clock runs from the first block). */
  const beginRun = () => {
    const at = Date.now();
    // Owner Q3 (r35): a running stand-alone clock stops here, its measurement kept unattached: never two clocks.
    void stopClockForRun(saveActive, at).then((stopped) => {
      if (stopped === 'saved')
        showToast(t('training.activeTime.clockStopped', 'The separate clock was stopped. The measurement was saved in earlier measurements.'), 'info');
      else if (stopped === 'failed') showToast(t('training.activeTime.saveFailed', 'Could not save the measurement. Try again.'), 'error');
    });
    // r35 rule 12: new timers store no mode (a set always runs as rastit).
    const first = startTimer(at);
    setTimer(first);
    const fresh = startActiveTime(at, { source: 'run', sessionId: session.id, ...(session.teamId ? { teamId: session.teamId } : {}), ...(ageGroup ? { ageGroup } : {}) });
    setLive(liveEnteredBlock(fresh, session.blocks, 0, at, true, blockLabel(0, true)));
    const firstCue = rastiCue({ ...first, blockIndex: -1 }, first, session.blocks, at);
    setCue(firstCue);
    if (firstCue && vibrateOn) vibrate(VIBRATION.rastiChange);
  };
  const toggleActive = () => {
    if (!live) return;
    const at = Date.now();
    setLive(isPaused(live) ? resumeActive(live, at) : pauseActive(live, at));
  };

  // --- Auto-advance (r5): a block whose time is up moves on by itself; buzz at each block end.
  useEffect(() => {
    if (!timer || !status || status.remainingSeconds > 0) return;
    const result = advanceTimer(timer, session.blocks, now);
    if (result.advanced === 0) return;
    if (vibrateOn) vibrate(VIBRATION.blockEnd);
    applyAdvance(result);
  }, [timer, status, session.blocks, now, vibrateOn, applyAdvance]);

  // --- Buzz once at each station change inside a groups part.
  const lastStatus = useRef<TimerStatus | null>(null);
  useEffect(() => {
    const signal = timerSignal(lastStatus.current, status);
    lastStatus.current = status;
    if (signal === 'rotation' && vibrateOn) vibrate(VIBRATION.rotation);
  }, [status, vibrateOn]);

  // --- Bring the block on now into view when the card opens.
  const scrolledTo = useRef<number | null>(null);
  useEffect(() => {
    if (timer || currentIndex === null || currentIndex === scrolledTo.current) return;
    if (scrolledTo.current !== null) return; // a clock change mid-read never jumps the view
    scrolledTo.current = currentIndex;
    const container = scrollRef.current;
    const el = container?.querySelectorAll<HTMLElement>('[data-testid="card-block"]')[currentIndex];
    if (container && el) {
      const offset = el.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
      container.scrollTop = Math.max(0, offset - 12);
    }
  }, [currentIndex, timer]);

  // A timer left over from a session whose blocks changed: drop it.
  useEffect(() => {
    if (timer && !session.blocks[timer.blockIndex]) setTimer(null);
  }, [timer, session.blocks, setTimer]);

  const save = async (next: TrainingSession) => {
    const ok = await onChange(next);
    setSaveFailed(!ok);
    return ok;
  };

  const toggle = (playerId: string) =>
    void save({
      ...session,
      attendance: setAttendance(session.attendance, rosterIds, playerId, toggledAttendance(attendanceStatusOf(session.attendance, playerId))),
    });
  /** "Kaikki paikalla": marks the whole roster present in one tap (r5: nothing is marked until the coach marks it). */
  const markAllPresent = () =>
    void save({ ...session, attendance: rosterIds.slice(0, 100).map((playerId) => ({ playerId, status: 'present' as const })) });

  const regroup = (block: GroupsBlock) =>
    void save({ ...session, blocks: session.blocks.map((b) => (b.id === block.id ? regroupFromPresent(block, here) : b)) });

  const counts = attendanceCounts(session.attendance, rosterIds);
  // r5: never "14/14" by default - attendance counts only once the coach has marked it.
  const attendanceMarked = session.attendance.length > 0;
  const hereCount = counts.present;
  const hereSummary = attendanceEnabled && attendanceMarked && rosterIds.length > 0 ? { present: hereCount, total: rosterIds.length } : null;

  const dateText = new Intl.DateTimeFormat(i18n?.language || undefined, { weekday: 'long', day: 'numeric', month: 'numeric' }).format(
    new Date(`${session.date}T12:00:00`),
  );
  const coaches = session.coachIds.map(coachName).filter(Boolean).join(', ');
  const expected =
    TRAINING_GROUPS_ENABLED && typeof session.expectedCount === 'number' && session.expectedCount > 0
      ? t('training.card.expected', '≈{{n}} players', { n: session.expectedCount })
      : null;
  const covered = !!view || !active;

  // A phone on its side has little height: Share / Edit scroll away with the card there
  // (and come back on a scroll up). Upright they stay.
  const landscape = useLandscape();
  const collapse = useCollapsingHeader();

  /** Ohita / Tallenna on the summary: the practice is held; the run kept in the training settings. */
  const saveHeld = async (result: { note?: string; rating?: TrainingRunRating }): Promise<boolean> => {
    if (!finished) return false;
    const ok = await save({ ...session, status: 'done', ...(result.note ? { nextNote: result.note } : {}) });
    if (!ok) return false;
    // The run record is extra: a failure there never undoes the held practice.
    await (saveRun?.(session.id, { ...finished, ...(result.rating ? { rating: result.rating } : {}) }) ?? Promise.resolve(true));
    setFinished(null);
    return true;
  };

  // Device back (Treenit back fix): the card's own entry closes the card. The
  // views over it (drill, attendance, share) and the stop question are layers
  // with their own entries, so back closes them first. A running practice keeps
  // running (owner 2026-12-11): the timer stays stored and Home / Treenit show
  // "Treeni käynnissä". On the end summary, back = Ohita: the practice is saved
  // as held (no note, no rating), then the card closes; a failed save keeps the
  // run stored, so the summary comes back when the card opens again.
  // r38 A26: back keeps a note or rating already typed on the summary (it was dropped silently).
  const summaryInput = useRef<{ note?: string; rating?: TrainingRunRating }>({});
  useModalHardwareBack(true, () => {
    // Final review N9: a failed save says so (the run stays stored; the summary comes back on the next open).
    if (finished) {
      void saveHeld(summaryInput.current).then((ok) => {
        if (!ok) showToast(t('training.session.saveFailed', 'Could not save the practice session. Try again.'), 'error');
      });
    }
    onClose();
  });

  // Plan view: Start (and the vibration switch) pinned under the card, the house sticky bar (X9).
  // r28 O8 (owner): before the timer, the clock may highlight a later drill (the practice opened late),
  // but Start always begins from the first one - the button and a quiet line say so.
  const scheduleBlock = !timer && clockIndex !== null && clockIndex > 0 ? timeline[clockIndex]?.block : undefined;
  // r35 B4: inside a set the line names the set and the round, not one rasti's drill.
  const scheduleSection = scheduleBlock && clockIndex !== null ? rastiSectionAt(session.blocks, clockIndex) : null;
  const scheduleName = scheduleSection
    ? t('training.rasti.scheduleRound', '{{name}} (round {{k}}/{{n}})', {
        name: setName(t, session.blocks, scheduleSection.id),
        k: clockIndex! - scheduleSection.first + 1,
        n: scheduleSection.last - scheduleSection.first + 1,
      })
    : scheduleBlock
      ? isBreakBlock(scheduleBlock)
        ? runBlockName(t, scheduleBlock)
        : blockName(t, scheduleBlock)
      : null;
  const timerBar =
    timeline.length > 0 ? (
      <div className={modalStickyBarStyle} aria-hidden={covered ? true : undefined} data-testid="card-timer">
        {scheduleName && (
          <p className="mb-2 truncate text-center text-[13px] text-ink-3" data-testid="timer-schedule-now">
            {t('training.card.scheduleNow', 'On schedule now: {{name}}', { name: scheduleName })}
          </p>
        )}
        <div className="flex items-center gap-2">
          {vibrationSupported && (
            <button
              type="button"
              onClick={() => setVibrateOn(!vibrateOn)}
              aria-pressed={vibrateOn}
              aria-label={t('training.card.vibrate', 'Vibration')}
              className={`${TIMER_ICON_BTN} ${vibrateOn ? '' : 'text-ink-3!'}`}
              data-testid="timer-vibrate"
            >
              {vibrateOn ? <HiOutlineBellAlert className="h-6 w-6" aria-hidden="true" /> : <HiOutlineBellSlash className="h-6 w-6" aria-hidden="true" />}
            </button>
          )}
          <button
            type="button"
            onClick={beginRun}
            className={`${primaryButtonStyle} min-h-12 min-w-0 flex-1`}
            data-testid="timer-start"
          >
            <HiPlay className="h-6 w-6" aria-hidden="true" />
            {scheduleName ? t('training.card.startFromBeginning', 'Start from the beginning') : t('training.card.start', 'Start')}
          </button>
        </div>
      </div>
    ) : undefined;

  // This practice's measurement: the newest one attached to it (a run's own, or a clock measurement attached later).
  const latestRunRecord = useMemo(() => activeRecords.find((r) => r.sessionId === session.id) ?? null, [activeRecords, session.id]);
  // The held practice's trend: the measured practices up to this one, the last ACTIVE_TIME_LIMITS.HISTORY_N, oldest first.
  const activeHistory = useMemo(() => {
    if (!latestRunRecord) return undefined;
    const seen = new Set<string>();
    const attached = activeRecords.filter((r) => {
      if (!r.sessionId || seen.has(r.sessionId) || r.startedAt > latestRunRecord.startedAt) return false;
      seen.add(r.sessionId);
      return true;
    });
    return attached.slice(0, 6).reverse();
  }, [activeRecords, latestRunRecord]);
  const closeCue = useCallback(() => setCue(null), []);

  const overlays = (
    <>
      {view?.kind === 'drill' && (
        <DrillView
          t={t}
          title={view.title}
          item={view.item}
          big={!!view.big}
          onBig={(big) => setView({ ...view, big })}
          onClose={() => setView(null)}
        />
      )}
      {view?.kind === 'share' && (
        <PracticeShareSheet
          session={session}
          ageGroup={practiceAgeLabel(teams, session.teamId, i18n?.language)}
          teamName={teamName}
          playerName={playerName}
          coachName={coachName}
          poolIds={here}
          onClose={() => setView(null)}
        />
      )}
      {view?.kind === 'measure' && (
        <MeasureEditor
          record={view.record}
          onSave={async (record) => {
            const saved = await saveActive(record);
            if (saved && runRecord?.id === saved.id) setRunRecord(saved);
            return !!saved;
          }}
          onClose={() => setView(null)}
        />
      )}
      {view?.kind === 'attendance' && (
        <AttendanceSheet
          t={t}
          roster={roster.map((p) => ({ id: p.id, name: p.nickname || p.name, number: p.jerseyNumber }))}
          statusOf={(id) => cardAttendance(attendanceStatusOf(session.attendance, id))}
          marked={attendanceMarked}
          hereCount={hereCount}
          onToggle={toggle}
          onAllPresent={markAllPresent}
          onClose={() => setView(null)}
        />
      )}
      <ConfirmationModal
        isOpen={!!stopAsk}
        title={t('training.card.stopTitle', 'End the practice?')}
        message={t('training.card.stopBody', 'After that you see the summary.')}
        confirmLabel={t('training.card.stopConfirm', 'Stop')}
        cancelLabel={t('training.card.stopCancel', 'Keep going')}
        variant="danger"
        onConfirm={() => {
          const ask = stopAsk;
          setStopAsk(false);
          if (!timer) return;
          if (ask === 'finish') applyAdvance(skipToNext(timer, session.blocks, Date.now()));
          else applyAdvance({ timer: null, finished: stopRun(timer, Date.now()), advanced: 0 });
        }}
        onCancel={() => setStopAsk(false)}
        hardwareBack
      />
    </>
  );

  // --- r5: the end of the practice.
  if (finished) {
    return (
      <>
        <PracticeSummary
          session={session}
          run={finished}
          here={hereSummary}
          onSave={saveHeld}
          inputRef={summaryInput}
          covered={!active || view?.kind === 'measure'}
          activeRecord={runRecord ?? latestRunRecord}
          onEditActive={() => {
            const record = runRecord ?? latestRunRecord;
            if (record) setView({ kind: 'measure', record });
          }}
        />
        {overlays}
      </>
    );
  }

  /** ⏭ (and a break's "Seuraava: <name>"): on the practice's last block it asks first, like ⏹ (r36). */
  const next = () => {
    if (!timer) return;
    if (timer.blockIndex >= session.blocks.length - 1) setStopAsk('finish');
    else applyAdvance(skipToNext(timer, session.blocks, Date.now()));
  };

  // --- The rasti view (owner 2026-12-18): a rasti section run in rasti mode.
  const runSection = timer && status && rastiMode ? rastiSectionAt(session.blocks, status.blockIndex) : null;
  if (timer && status && runSection) {
    return (
      <>
        <RastiRun
          session={session}
          section={runSection}
          timer={timer}
          status={status}
          live={live}
          now={now}
          ageGroup={live?.ageGroup ?? ageGroup}
          covered={covered || !!stopAsk}
          cue={cue && cue.section.id === runSection.id ? cue.kind : null}
          onCueClose={closeCue}
          pauseOverdue={overdue}
          onToggleActive={toggleActive}
          onStartRound={() => live && setLive(resumeActive(live, Date.now()))}
          onNext={next}
          onPrevious={() => {
            const back = backToPrevious(timer, Date.now());
            if (back) applyAdvance({ timer: back, finished: null, advanced: 1 });
          }}
          onStop={() => setStopAsk('stop')}
        />
        {overlays}
      </>
    );
  }

  // --- r5: run mode.
  if (timer && status) {
    const nextSection = rastiMode ? rastiSectionAt(session.blocks, status.blockIndex + 1) : null;
    return (
      <>
        <PracticeRun
          active={live ? { live, now, onToggle: toggleActive, overdue, target: showsActiveTarget(live.ageGroup ?? ageGroup) } : undefined}
          nextName={nextSection ? blockLabel(status.blockIndex + 1, true) : undefined}
          nextShortName={nextSection ? setName(t, session.blocks, nextSection.id) : undefined}
          nextSet={
            nextSection
              ? {
                  title: setName(t, session.blocks, nextSection.id),
                  rounds: roundsText(t, session.blocks, nextSection),
                  stations: session.blocks.slice(nextSection.first, nextSection.last + 1) as ActivityBlock[],
                }
              : undefined
          }
          session={session}
          timer={timer}
          status={status}
          covered={covered || !!stopAsk}
          onNext={next}
          onPrevious={() => {
            const back = backToPrevious(timer, Date.now());
            if (back) applyAdvance({ timer: back, finished: null, advanced: 1 });
          }}
          onAddMinute={() => setTimer(addMinute(timer))}
          onStop={() => setStopAsk('stop')}
        />
        {overlays}
      </>
    );
  }

  // --- r5: a held practice opens read-only.
  if (isHeldSession(session)) {
    return (
      <>
        <PastSessionView
          session={session}
          run={runs?.[session.id]}
          activeRecord={latestRunRecord}
          activeHistory={activeHistory}
          onEditActive={latestRunRecord ? () => setView({ kind: 'measure', record: latestRunRecord }) : undefined}
          here={hereSummary}
          onShare={() => setView({ kind: 'share' })}
          onReopen={async () => {
            const ok = await save({ ...session, status: 'planned' });
            // Owner Q4 (r35): a practice that did not happen carries no measurement; it stays in Aiemmat mittaukset.
            if (ok && !(await detachOthers(activeRecords, saveActive, session.id)))
              showToast(t('training.activeTime.saveFailed', 'Could not save the measurement. Try again.'), 'error');
            return ok;
          }}
          onDelete={onDelete ? () => onDelete(session.id) : undefined}
          onClose={() => void requestClose()}
          covered={covered}
        />
        {overlays}
      </>
    );
  }

  return (
    <>
      <TrainingModal
        title={session.theme || t('training.sessions.untitled', 'Practice session')}
        onClose={() => void requestClose()}
        closeLabel={t('common.close', 'Close')}
        closeTestId="card-close"
        zClass={Z_LAYER.modal}
        testId="practice-card"
        bodyTestId="practice-card-body"
        covered={covered}
        scrollRef={scrollRef}
        collapse={landscape ? collapse : undefined}
        // Share and Edit under the title, not beside it: the title keeps the whole row on a 320 px phone (C3).
        header={
          <div className="mx-auto flex w-full max-w-[640px] gap-2 px-4 pt-1 pb-3">
            <button type="button" onClick={() => setView({ kind: 'share' })} className={`${secondaryButtonStyle} min-w-0 flex-1`} data-testid="card-share">
              <HiOutlineShare className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
              {t('training.share.open', 'Share')}
            </button>
            {onEdit && (
              <button type="button" onClick={onEdit} aria-label={t('training.card.edit', 'Edit practice session')} className={`${secondaryButtonStyle} min-w-0 flex-1`} data-testid="card-edit">
                <HiOutlinePencil className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
                {t('training.card.editShort', 'Edit')}
              </button>
            )}
          </div>
        }
        footer={timerBar}
      >
        <div className="flex flex-col items-center gap-0.5 text-center">
          <p className="text-[14px] font-medium text-ink-2">{[forWhom ?? t('training.card.wholeGroup', 'Whole age group'), dateText].join(' · ')}</p>
          <p className="text-[15px] font-semibold text-ink" data-testid="card-meta">
            {[
              start !== null ? `${formatClock(session.startTime)}–${minutesToClock(start + totalMinutes)}` : null,
              keepTogether(t('training.drills.minutesShort', '{{n}} min', { n: totalMinutes })),
              session.location,
              expected,
              coaches || null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>

        {/* "Näytä": everyone, or one coach's own view of the groups parts (#7 / #10). */}
        {viewers.length > 0 && (
          <div role="group" aria-label={t('training.card.viewAs', 'Show')} className="flex flex-wrap items-center gap-2" data-testid="card-viewers">
            <span className={sectionLabelStyle}>{t('training.card.viewAs', 'Show')}</span>
            {[{ id: null as string | null, name: t('training.card.viewAll', 'Everyone') }, ...viewers].map((v) => {
              const on = viewer === v.id;
              return (
                <button
                  key={v.id ?? 'all'}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setViewer(v.id)}
                  className={`${on ? chipSelectedStyle : chipStyle} min-h-11!`}
                  data-testid="card-viewer"
                >
                  {v.name}
                </button>
              );
            })}
          </div>
        )}

        {/* Attendance (only when the coach uses name-by-name attendance, #3); "not marked" until marked (r5). */}
        {attendanceEnabled && (
          <button
            type="button"
            onClick={() => setView({ kind: 'attendance' })}
            className="s1-list flex min-h-14 w-full items-center gap-3 px-4 text-left transition-colors hover:bg-white/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
            data-testid="card-attendance-open"
          >
            <HiOutlineUserGroup className="h-6 w-6 flex-shrink-0 text-ink-2" aria-hidden="true" />
            <span className="min-w-0 flex-1 text-[16px] font-semibold text-ink">{t('training.card.attendance', 'Attendance')}</span>
            {attendanceMarked ? (
              <span className="font-display text-[22px] font-extrabold tabular-nums text-ink" data-testid="card-attendance-count">
                {t('training.card.hereOfTotal', '{{here}}/{{total}}', { here: hereCount, total: rosterIds.length })}
              </span>
            ) : (
              <span className="text-[15px] font-semibold text-ink-3" data-testid="card-attendance-count" data-marked="false">
                {t('training.card.notMarked', 'not marked')}
              </span>
            )}
          </button>
        )}
        {saveFailed && (
          <p role="alert" className={`${errorBoxStyle} font-ui text-[15px] text-ink`} data-testid="card-save-failed">
            {t('training.card.saveFailed', 'Could not save the change. Try again.')}
          </p>
        )}

        {/* Blocks */}
        {timeline.length === 0 ? (
          <EmptyCard
            icon={HiOutlineClipboardDocumentList}
            title={t('training.card.noBlocks', 'No drills yet')}
            action={onEdit ? { label: t('training.card.addDrills', 'Add drills'), onClick: onEdit, icon: HiPlus, testId: 'card-add-drills' } : undefined}
            testId="card-no-blocks"
          />
        ) : (
          <ol className="flex flex-col gap-2.5" aria-label={t('training.session.blocks', 'Drills')}>
            {timeline.map((entry, i) => {
              // r35 rule 19 (T21): a rasti set is ONE group; its rastit have no times of their own.
              const sec = cardSections.find((x) => i >= x.first && i <= x.last);
              if (sec && i !== sec.first) return null;
              const row = (j: number) => {
                const e = timeline[j];
                return (
                  <CardBlock
                    key={e.block.id}
                    t={t}
                    entry={e}
                    index={j}
                    rastiNo={sec ? j - sec.first + 1 : undefined}
                    current={!sec && j === currentIndex}
                    done={!sec && currentIndex !== null && j < currentIndex}
                    round={j === currentIndex ? clockRound(e, start, nowDate) : null}
                    sessionStart={start}
                    groups={e.block.type === 'groups' ? effectiveGroups(e.block, here) : undefined}
                    hasRoster={rosterIds.length > 0}
                    playerName={playerName}
                    coachName={coachName}
                    levelName={levelName}
                    viewer={viewer}
                    onOpenDrill={(title, item) => setView({ kind: 'drill', title, item })}
                    tapHint={tapHint && j === hintIndex}
                    onRegroup={TRAINING_GROUPS_ENABLED && attendanceEnabled ? regroup : undefined}
                  />
                );
              };
              if (!sec) return row(i);
              const inside = currentIndex !== null && currentIndex >= sec.first && currentIndex <= sec.last;
              return (
                <RastiSetGroup
                  key={`rasti-${sec.id}`}
                  t={t}
                  blocks={session.blocks}
                  section={sec}
                  startClock={timeline[sec.first].startClock}
                  endClock={timeline[sec.last].endClock}
                  currentRound={inside ? currentIndex! - sec.first + 1 : null}
                  className={currentIndex !== null && currentIndex > sec.last ? 'opacity-60' : ''}
                >
                  {Array.from({ length: sec.last - sec.first + 1 }, (_, k) => row(sec.first + k))}
                </RastiSetGroup>
              );
            })}
          </ol>
        )}
      </TrainingModal>
      {overlays}
    </>
  );
}

/** The turn the clock says a groups part is on (no timer running). */
function clockRound(entry: TimelineEntry, start: number | null, now: Date): number | null {
  if (entry.block.type !== 'groups' || start === null) return null;
  const minute = now.getHours() * 60 + now.getMinutes() - start - entry.startMinute;
  return partRoundAt(entry.block, Math.max(0, minute) * 60);
}


/** The drill's picture as a button that opens the drill full size. Only a real picture (C4). */
function Thumb({
  t,
  title,
  item,
  onOpen,
  size = 76,
  full = false,
}: {
  t: T;
  title: string;
  /** The harjoite's copy: its picture, instructions and points open full size. */
  item: DrillCopy;
  onOpen: (title: string, item: DrillCopy) => void;
  /** Width in px. */
  size?: number;
  /** r5: the plan's hero - the picture across the card. */
  full?: boolean;
}) {
  if (!item.diagram) return null;
  return (
    <button
      type="button"
      onClick={() => onOpen(title, item)}
      aria-label={t('training.card.openDrill', 'Open the drill: {{name}}', { name: title })}
      style={full ? undefined : { width: size }}
      className={`drill-pic relative block min-h-[44px] flex-shrink-0 overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${full ? 'w-full bg-[#2d5833]' : ''}`}
      data-testid="card-drill-thumb"
    >
      {full ? (
        // r5: the plan's hero never taller than about 220 px (a square or turned picture would fill the screen).
        <span className="mx-auto block" style={{ width: `min(100%, ${fitBoard({ w: 2000, h: 220 }, item.diagram, 340).boxW}px)` }}>
          <DrillPicture shape="pitch" className="w-full" diagram={item.diagram} fallbackWidth={340} />
        </span>
      ) : (
        <DrillPicture shape="pitch" className="w-full" diagram={item.diagram} fallbackWidth={size} />
      )}
      {/* P: the picture opens big (⤢ in its corner). */}
      <span
        aria-hidden="true"
        className="absolute bottom-1 right-1 flex h-[22px] w-[22px] items-center justify-center rounded-full bg-black/60 text-white"
        data-testid="card-drill-thumb-expand"
      >
        <HiOutlineArrowsPointingOut className="h-3.5 w-3.5" />
      </span>
    </button>
  );
}

/** A list under its heading: Painopisteet on the card; Tekninen / Taktinen sisältö (O10) in the open details. */
function Points({ t, points, kind = 'goals' }: { t: T; points?: string[]; kind?: PointListKind }) {
  if (!points || points.length === 0) return null;
  return (
    <div className="mt-1 flex flex-col gap-0.5" data-testid={kind === 'goals' ? 'card-points' : `card-points-${kind}`}>
      <span className="text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3" data-testid="card-points-heading">
        {pointListLabel(t, kind)}
      </span>
      <ol className="flex flex-col gap-1.5">
        {points.map((p, i) => (
          <li key={i} className="flex items-start gap-2.5 text-[15px] leading-snug text-ink">
            <span aria-hidden="true" className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-action font-display text-[13px] font-extrabold text-on-action">
              {i + 1}
            </span>
            <span>{p}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The level variants of a harjoite (#13): "Kilpa: 6v6 ...". Coach-internal (hidden from shared output). */
function Variants({ variants, levelName }: { variants?: LevelVariant[]; levelName: (id?: string) => string | undefined }) {
  const shown = (variants ?? []).filter((v) => levelName(v.levelId));
  if (shown.length === 0) return null;
  return (
    <ul className="mt-1 flex flex-col gap-0.5" data-testid="card-variants">
      {shown.map((v) => (
        <li key={v.levelId} className="text-[15px] leading-snug text-ink">
          <span className="font-bold text-ink">{levelName(v.levelId)}:</span> {v.text}
        </li>
      ))}
    </ul>
  );
}

/** A harjoite's instructions: paragraphs (a blank line) and line breaks kept; `clamp` = the first lines only. */
function Description({ text, clamp }: { text?: string; clamp?: boolean }) {
  if (!text) return null;
  if (clamp) {
    return (
      <p className="line-clamp-4 whitespace-pre-line text-[15px] leading-snug text-ink-2" data-testid="card-description">
        {text}
      </p>
    );
  }
  return <TextParagraphs text={text} className="text-[15px] leading-snug text-ink-2" testId="card-description" />;
}

interface CardBlockProps {
  t: T;
  entry: TimelineEntry;
  index: number;
  current: boolean;
  done: boolean;
  round: number | null;
  sessionStart: number | null;
  groups?: string[][];
  hasRoster: boolean;
  playerName: (id: string) => string;
  coachName: (id: string) => string | undefined;
  levelName: (id?: string) => string | undefined;
  /** The coach whose own view is shown; null = everyone. */
  viewer: string | null;
  onOpenDrill: (title: string, item: DrillCopy) => void;
  /** P: this block's picture carries the one-time "Suurenna painamalla" hint. */
  tapHint?: boolean;
  /** Only with name-by-name attendance on: without it the groups already hold everyone (#3). */
  onRegroup?: (block: GroupsBlock) => void;
  /** A rasti of a set (r35 rule 19): "Rasti N" instead of its own time and minutes. */
  rastiNo?: number;
}

function CardBlock(props: CardBlockProps) {
  const { t, entry, index, current, done, levelName, onOpenDrill, rastiNo } = props;
  const { block } = entry;
  const brk = isBreakBlock(block);
  const name = brk ? runBlockName(t, block) : blockName(t, block);
  const minutes = entry.endMinute - entry.startMinute;
  const time = entry.startClock ? `${entry.startClock}–${entry.endClock}` : `${entry.startMinute}–${entry.endMinute}′`;
  // r5: the instructions, Helpota / Vaikeuta and the level variants fold away (the plan was a wall
  // of text); the picture and the points stay. A groups part is always open.
  const hasDetails =
    block.type === 'activity' && !!(block.description || block.easier || block.harder || block.technicalPoints?.length || block.tacticalPoints?.length || (block.levelVariants ?? []).some((v) => levelName(v.levelId)) || block.focus);
  const [open, setOpen] = useState(false);
  const detailsId = `card-block-details-${block.id}`;
  const head = (
    <>
      {!rastiNo && (
        <span
          aria-hidden="true"
          className={`flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full font-display text-[16px] font-extrabold ${
            brk ? 'bg-sky-400/15 text-sky-400' : current ? 'bg-action text-on-action' : 'border border-white/10 bg-surface-2 text-ink'
          }`}
        >
          {brk ? <BreakDropIcon className="h-4 w-4" /> : index + 1}
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          {rastiNo ? (
            <span className="text-[13px] font-bold uppercase tracking-[0.12em] text-action" data-testid="card-block-rasti">
              {t('training.rasti.rastiN', 'Station {{n}}', { n: rastiNo })}
            </span>
          ) : (
            <span className="font-display text-[15px] font-extrabold tabular-nums text-ink-2" data-testid="card-block-time">
              {time}
            </span>
          )}
          {current && (
            <span className="rounded-full bg-action px-2 py-0.5 text-[12px] font-bold uppercase tracking-wide text-on-action">{t('training.card.now', 'Now')}</span>
          )}
          {/* r35 rule 10: a stored 0-minute row shows no minutes; a rasti shows none of its own. */}
          {!rastiNo && minutes > 0 && (
            <span className="ml-auto whitespace-nowrap text-[14px] font-semibold tabular-nums text-ink-2">
              {keepTogether(t('training.drills.minutesShort', '{{n}} min', { n: minutes }))}
            </span>
          )}
        </span>
        <span className="block break-words font-display text-[21px] font-extrabold leading-tight text-ink" data-testid="card-block-name">
          <span className="sr-only">{index + 1}. </span>
          {name}
        </span>
      </span>
      {hasDetails && (
        <HiChevronDown className={`h-5 w-5 flex-shrink-0 self-center text-ink-3 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      )}
    </>
  );
  return (
    <li
      // A harjoite row is a drill card (r29 O13 principle, r30): the 5 px corner, not 18 px.
      className={`drill-card flex flex-col gap-2.5 px-3.5 py-3 ${
        brk ? 'border-l-4 bg-sky-400/[0.08]' : current ? 'bg-surface-2 ring-2 ring-action' : 's1-list'
      } ${done ? 'opacity-60' : ''}`}
      style={brk ? { borderColor: BREAK_BLUE } : undefined}
      aria-current={current ? 'step' : undefined}
      data-testid="card-block"
      data-current={current ? 'true' : undefined}
      data-break={brk ? 'true' : undefined}
    >
      <h3 className="m-0">
        {hasDetails ? (
          <button
            type="button"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            aria-controls={detailsId}
            className="flex w-full items-start gap-3 rounded-[14px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
            data-testid="card-block-toggle"
          >
            {head}
          </button>
        ) : (
          <span className="flex items-start gap-3">{head}</span>
        )}
      </h3>

      {block.type === 'activity' && !brk && (
        <>
          {block.diagram && (
            <div className="flex flex-col gap-1">
              <Thumb t={t} title={name} item={block} onOpen={onOpenDrill} full />
              {props.tapHint && (
                <span className="text-center text-[13px] font-semibold leading-tight text-action" data-testid="card-thumb-hint">
                  {t('training.card.tapToEnlarge', 'Tap to enlarge')}
                </span>
              )}
            </div>
          )}
          <Points t={t} points={block.coachingPoints} />
          {open && (
            <div id={detailsId} className="flex flex-col gap-1.5" data-testid="card-block-details">
              {block.focus && <p className="text-[15px] font-semibold text-ink-2">{block.focus}</p>}
              {/* The drill view's order (r30): the lists together (Painopisteet above, then
                  Tekninen / Taktinen sisältö), Helpota / Vaikeuta, then the description. */}
              <Points t={t} points={block.technicalPoints} kind="technical" />
              <Points t={t} points={block.tacticalPoints} kind="tactical" />
              <DrillAdaptations t={t} easier={block.easier} harder={block.harder} compact testId="card-adaptations" />
              <Description text={block.description} />
              <Variants variants={block.levelVariants} levelName={levelName} />
            </div>
          )}
        </>
      )}
      {brk && open && block.type === 'activity' && (
        <div id={detailsId} className="flex flex-col gap-1.5" data-testid="card-block-details">
          {block.focus && <p className="text-[15px] font-semibold text-ink-2">{block.focus}</p>}
          <Description text={block.description} />
        </div>
      )}

      {block.type === 'groups' && (
        <>
          {block.focus && <p className="text-[15px] font-semibold text-ink-2">{block.focus}</p>}
          <GroupsPartCard {...props} block={block} blockStart={props.sessionStart === null ? null : props.sessionStart + entry.startMinute} />
        </>
      )}
    </li>
  );
}

/**
 * One "Ryhmissä" part on the card. With a coach picked: their own view first
 * (A your group and the harjoitteet in turn; B your piste and the groups
 * coming; C your group's route), then the whole part. Groups with their
 * names, coaches and players; the re-split from the players here.
 */
function GroupsPartCard({
  t,
  block,
  blockStart,
  round,
  groups = [],
  hasRoster,
  playerName,
  coachName,
  levelName,
  viewer,
  onOpenDrill,
  onRegroup,
}: CardBlockProps & { block: GroupsBlock; blockStart: number | null }) {
  const full = TRAINING_GROUPS_ENABLED;
  // Hidden (#20): every model lists its harjoitteet (A in turn; B / C as numbered pistes), no rotation table.
  const isA = block.model === 'same';
  const asList = isA || !full;
  const schedule = isA ? [] : rotationSchedule(block);
  const starts = isA ? partDrillStarts(block) : schedule.map((r) => r.startMinute);
  const at = (turn: number) => (blockStart === null ? `${starts[turn] ?? 0}′` : minutesToClock(blockStart + (starts[turn] ?? 0)));
  const coachesOf = (ids: string[]) => ids.map(coachName).filter(Boolean).join(', ');
  const levelGroups = block.groups.some((g) => g.levelId);
  const gName = (g: number) => groupLabel(t, block.groups[g], g);
  const dName = (d: number) => partDrillName(t, block.drills[d], d, block.model);
  const own = viewer ? coachPartView(block, viewer) : null;
  const arrow = ' → ';

  return (
    <div className="flex flex-col gap-2">
      {full && (
        <p className="text-[14px] font-semibold text-ink-2" data-testid="card-model">
          {modelName(t, block.model)}
        </p>
      )}

      {viewer && (
        <div className="rounded-[14px] border-2 border-action/70 bg-action/[0.08] px-3 py-2" data-testid="card-coach-view" data-model={block.model}>
          {!own ? (
            <p className="text-[15px] text-ink-2">{t('training.card.ownNone', 'You have no group or station in this part.')}</p>
          ) : own.model === 'same' ? (
            own.groupIndexes.map((g) => (
              <div key={g} className="flex flex-col gap-0.5">
                <p className="text-[16px] font-bold text-white">
                  {t('training.card.ownGroup', 'Your group: {{group}}', { group: gName(g) })}
                  {levelName(block.groups[g]?.levelId) ? ` (${levelName(block.groups[g]?.levelId)})` : ''}
                  {groups[g]?.length ? ` · ${groups[g].length}` : ''}
                </p>
                <p className="text-[16px] font-semibold text-white" data-testid="card-coach-sequence">
                  {block.drills.map((_, d) => `${d + 1}. ${dName(d)}`).join(arrow)}
                </p>
              </div>
            ))
          ) : own.model === 'rotate' ? (
            own.pistes.map(({ pisteIndex, groupsByTurn }) => (
              <div key={pisteIndex} className="flex flex-col gap-0.5">
                <p className="text-[16px] font-bold text-white">
                  {t('training.card.ownStation', 'Your station {{n}}: {{name}}', { n: stationLabel(pisteIndex), name: dName(pisteIndex) })}
                </p>
                <p className="text-[16px] font-semibold text-white" data-testid="card-coach-sequence">
                  {t('training.card.groupsComing', 'Groups coming: {{list}}', {
                    list: groupsByTurn.map((g, turn) => `${at(turn)} ${g === -1 ? '–' : gName(g)}`).join(arrow),
                  })}
                </p>
              </div>
            ))
          ) : (
            own.routes.map(({ groupIndex, pistesByTurn }) => (
              <div key={groupIndex} className="flex flex-col gap-0.5">
                <p className="text-[16px] font-bold text-white">
                  {t('training.card.ownGroup', 'Your group: {{group}}', { group: gName(groupIndex) })}
                  {groups[groupIndex]?.length ? ` · ${groups[groupIndex].length}` : ''}
                </p>
                <p className="text-[16px] font-semibold text-white" data-testid="card-coach-sequence">
                  {t('training.card.route', 'Route: {{list}}', {
                    list: pistesByTurn.map((p, turn) => `${at(turn)} ${stationLabel(p)}. ${dName(p)}`).join(arrow),
                  })}
                </p>
              </div>
            ))
          )}
        </div>
      )}

      {asList ? (
        /* A: the harjoitteet in turn - every group does the same. (Hidden Ryhmissä: B / C pistes listed the same way.) */
        <ol className="flex flex-col gap-1.5" data-testid="card-part-drills">
          {block.drills.map((d, i) => (
            <li
              key={d.id}
              className={`drill-card flex flex-col gap-1 px-2.5 py-2 ${isA && round === i ? 'bg-white/[0.06] ring-1 ring-action' : 'bg-white/[0.04]'}`}
              data-current={isA && round === i ? 'true' : undefined}
            >
              <div className="flex items-baseline gap-2">
                <span className="flex-shrink-0 font-display text-[15px] font-extrabold tabular-nums text-white">{isA ? at(i) : `${stationLabel(i)}.`}</span>
                <span className="min-w-0 flex-1 text-[16px] font-bold text-white">{dName(i)}</span>
                <span className="flex-shrink-0 text-[13px] font-semibold tabular-nums text-ink-2">
                  {t('training.drills.minutesShort', '{{n}} min', { n: isA ? d.minutes : block.rotationMinutes })}
                </span>
              </div>
              <div className="flex gap-3 empty:hidden">
                <Thumb t={t} title={dName(i)} item={d} onOpen={onOpenDrill} size={64} />
                <div className="min-w-0 flex-1 empty:hidden">
                  <Points t={t} points={d.coachingPoints} />
                </div>
              </div>
              <Description text={d.description} clamp />
              <DrillAdaptations t={t} easier={d.easier} harder={d.harder} compact testId="card-adaptations" />
              {levelGroups && <Variants variants={d.levelVariants} levelName={levelName} />}
            </li>
          ))}
        </ol>
      ) : (
        /* B / C: a column per piste (number, picture, name, B: its coach), a row per turn. */
        <table className="w-full table-fixed border-separate border-spacing-1 text-center" data-testid="card-rotation">
          <caption className="sr-only">{t('training.card.rotationCaption', 'Which group is at each station, round by round')}</caption>
          <thead>
            <tr>
              <th scope="col" className="w-[52px] align-bottom text-left text-[13px] font-semibold text-ink-2">
                {t('training.card.turn', 'Round')}
              </th>
              {block.drills.map((s, i) => {
                const title = dName(i);
                const coaches = block.model === 'rotate' ? coachesOf(s.coachIds) : '';
                return (
                  <th key={s.id} scope="col" className="align-top font-normal" data-testid="card-station">
                    <span className="flex flex-col items-center gap-1">
                      <span className="font-display text-[20px] font-extrabold leading-none text-ink">{stationLabel(i)}</span>
                      <Thumb t={t} title={title} item={s} onOpen={onOpenDrill} size={block.drills.length > 3 ? 56 : 72} />
                      {s.title && <span className="line-clamp-2 text-[13px] font-bold leading-tight text-white">{s.title}</span>}
                      {coaches && (
                        <span className="line-clamp-1 text-[12px] font-semibold text-ink-2" data-testid="card-station-coach">
                          {coaches}
                        </span>
                      )}
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {schedule.map((r) => {
              const on = r.round === round;
              return (
                <tr key={r.round} data-testid="card-rotation-row" data-current={on ? 'true' : undefined} aria-current={on ? 'time' : undefined}>
                  <th scope="row" className={`whitespace-nowrap text-left text-[15px] font-bold tabular-nums ${on ? 'text-action' : 'text-ink-2'}`}>
                    {at(r.round)}
                  </th>
                  {block.drills.map((s, station) => {
                    const g = r.stationOfGroup.indexOf(station);
                    return (
                      <td key={s.id} className={`h-10 rounded-[8px] text-[16px] font-extrabold ${on ? 'bg-action text-on-action' : 'bg-white/[0.06] text-ink'}`}>
                        {g === -1 ? '–' : <span aria-label={gName(g)}>{block.groups[g]?.name?.trim() ? gName(g).slice(0, 6) : t('training.card.groupShort', 'G{{n}}', { n: g + 1 })}</span>}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {/* The groups: name, coaches (A / C), level, players as they are today. */}
      <ul className="flex flex-col gap-0.5" data-testid="card-groups">
        {block.groups.map((g, i) => {
          const coaches = full && block.model !== 'rotate' ? coachesOf(g.coachIds) : '';
          const level = levelName(g.levelId);
          return (
            <li key={g.id} className="text-[14px] leading-snug text-ink">
              <span className="font-bold text-white">
                {gName(i)}
                {level ? ` (${level})` : ''}
                {hasRoster ? ` · ${groups[i]?.length ?? 0}` : ''}
              </span>
              {coaches && <span className="font-semibold text-ink-2" data-testid="card-group-coach">{` · ${coaches}`}</span>}
              {hasRoster && (
                <>
                  {': '}
                  {(groups[i] ?? []).map(playerName).join(', ') || '–'}
                </>
              )}
            </li>
          );
        })}
      </ul>
      {hasRoster && onRegroup && (
        <button
          type="button"
          onClick={() => onRegroup(block)}
          className={secondaryButtonStyle}
          data-testid="card-regroup"
        >
          <HiArrowPath className="h-5 w-5" aria-hidden="true" />
          {t('training.card.regroup', 'Re-split from the players here')}
        </button>
      )}
    </div>
  );
}

/**
 * The roster sheet: one row per player, one tap toggles Paikalla / Poissa
 * (owner 2026-12-04). Status only: no reasons, no notes. Each row ends in a
 * round check (filled = here, empty ring = away or not marked yet); "Poissa"
 * is written out only on the away rows (polish #5).
 */
function AttendanceSheet({
  t,
  roster,
  statusOf,
  marked,
  hereCount,
  onToggle,
  onAllPresent,
  onClose,
}: {
  t: T;
  roster: { id: string; name: string; number?: string }[];
  statusOf: (id: string) => CardAttendance;
  /** r5: nothing shows as present until the coach has marked anyone. */
  marked: boolean;
  hereCount: number;
  onToggle: (id: string) => void;
  onAllPresent: () => void;
  onClose: () => void;
}) {
  // A layer over the card with its own entry (back guard): back closes only the
  // attendance, never the card under it.
  useModalHardwareBack(true, () => {
    onClose();
    // Not `true` ("handled, keep me on the stack"): the sheet closes, so its layer goes.
    return false;
  });
  return (
    <TrainingModal
      title={t('training.card.attendance', 'Attendance')}
      onClose={onClose}
      closeLabel={t('common.close', 'Close')}
      closeTestId="attendance-close"
      zClass={Z_LAYER.modalNested}
      testId="card-attendance"
      footer={
        <ModalStickyPrimary onClick={onClose} dataTestId="attendance-done">
          {t('training.card.done', 'Done')}
        </ModalStickyPrimary>
      }
    >
      <div className="text-center">
        <p className="font-display text-[22px] font-bold tabular-nums text-ink" aria-live="polite" data-testid="attendance-here">
          {marked
            ? t('training.card.hereCount', '{{here}}/{{total}} here', { here: hereCount, total: roster.length })
            : t('training.card.notMarkedTitle', 'Not marked yet')}
        </p>
        <p className={subtextStyle}>
          {marked
            ? t('training.card.attendanceHint', 'Tap a player to switch between present and absent.')
            : t('training.card.attendanceHintUnmarked', 'Tap the players who are away, or mark everyone here.')}
        </p>
        {!marked && roster.length > 0 && (
          <button type="button" onClick={onAllPresent} className={`${secondaryButtonStyle} mt-3 w-full`} data-testid="attendance-all-present">
            <HiOutlineCheck className="h-5 w-5" aria-hidden="true" />
            {t('training.card.allPresent', 'Everyone here')}
          </button>
        )}
      </div>
      {roster.length === 0 ? (
        <p className={`${subtextStyle} py-5 text-center`}>{t('training.card.noRoster', 'No players yet.')}</p>
      ) : (
        // Neutral, not green/red: those colours belong to match results (X5). Absent = dimmed.
        <ul className={groupedListStyle}>
          {roster.map((p) => {
            const status = statusOf(p.id);
            const label = attendanceLabel(t, status);
            const here = status === 'present';
            const shownLabel = marked ? label : t('training.card.notMarkedShort', 'Not marked');
            return (
              <li key={p.id} className="relative before:absolute before:top-0 before:left-4 before:right-0 before:h-px before:bg-hairline first:before:hidden">
                <button
                  type="button"
                  onClick={() => onToggle(p.id)}
                  aria-label={t('training.card.playerStatus', '{{name}}: {{status}}. Tap to change.', { name: p.name, status: shownLabel })}
                  className={`${listRowStyle} min-h-[56px] w-full text-left transition-colors hover:bg-white/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action`}
                  data-testid="attendance-row"
                  data-status={marked ? status : 'unmarked'}
                >
                  {p.number && (
                    <span className={`w-8 flex-shrink-0 text-center text-[15px] font-bold tabular-nums ${here ? 'text-ink-2' : 'text-ink-3'}`}>{p.number}</span>
                  )}
                  <span className={`min-w-0 flex-1 truncate text-[18px] font-semibold ${!marked || here ? 'text-ink' : 'text-ink-3 line-through decoration-1'}`}>{p.name}</span>
                  {/* Polish #5: a check disc per row instead of the word "Paikalla" fourteen times; only the
                      exception (away) is spelled out. The words stay in the row's accessible name. */}
                  {marked && !here && (
                    <span className="flex-shrink-0 text-[14px] font-semibold text-ink-3" aria-hidden="true">
                      {label}
                    </span>
                  )}
                  <span
                    className={`flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full transition-colors ${
                      marked && here ? 'bg-action text-carbon' : 'border-2 border-white/20 text-transparent'
                    }`}
                    aria-hidden="true"
                    data-testid="attendance-toggle"
                  >
                    <HiOutlineCheck className="h-5 w-5 stroke-[2.5]" />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </TrainingModal>
  );
}
