'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  HiArrowPath,
  HiForward,
  HiOutlineArrowsPointingOut,
  HiOutlineBellAlert,
  HiOutlineBellSlash,
  HiOutlineCheck,
  HiOutlinePencilSquare,
  HiOutlineShare,
  HiOutlineUserGroup,
  HiPlay,
  HiStop,
  HiXMark,
} from 'react-icons/hi2';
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
  wizardCloseButtonStyle,
} from '@/styles/modalStyles';
import TrainingModal from './TrainingModal';
import ConfirmationModal from '@/components/ConfirmationModal';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { useWakeLock } from '@/hooks/useWakeLock';
import { useTeamsQuery } from '@/hooks/useTeamQueries';
import { usePersonnel } from '@/hooks/usePersonnel';
import type { GameType } from '@/types/game';
import { DisplayBoard, DrillDiagramThumb, PhaseControls, usePhasePlayback } from './DrillDiagramBoard';
import { DiagramFullscreenViewer, fitBoard, useLandscape } from './DiagramFullscreen';
import { DrillAdaptations, TextParagraphs, pointsHeadingLabel } from './DrillEditor';
import { practiceAgeGroup, practiceGroupLabel, practiceTeamName } from './drillLibrary';
import { blockName, groupLabel, modelName, partDrillName } from './SessionBlocks';
import { effectiveGroups, groupPool, localDate, partDrillStarts, rotationSchedule, stationLabel } from './sessionBuilder';
import { useTrainingRoster, useTrainingSettings } from './useTrainingSettings';
import { lazyModal } from '@/components/lazyModal';
import {
  attendanceCounts,
  attendanceStatusOf,
  blockIndexByClock,
  cardAttendance,
  formatSeconds,
  minutesToClock,
  clockToMinutes,
  coachPartView,
  nextBlock,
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
} from './practiceCard';
import type { DrillCopy, DrillDiagram, GroupsBlock, LevelVariant, PointsHeading, TrainingSession } from './types';
import { TRAINING_GROUPS_ENABLED } from './feature';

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
  /** False while another surface (the session editor) is on top. */
  active?: boolean;
}

type T = ReturnType<typeof useTranslation>['t'];

const TIMER_KEY = 'matchops.training.timer.';

/** "Jaa" (#8): loaded when the coach opens it; the file making is loaded only on a format tap. */
const PracticeShareSheet = lazyModal(() => import('./PracticeShareSheet'), { warm: false });

/**
 * The block timer of one session, kept in sessionStorage so it survives the
 * card being closed and reopened (or a reload) during the session. UI state
 * only; never synced.
 */
function usePracticeTimer(sessionId: string): [PracticeTimer | null, (timer: PracticeTimer | null) => void] {
  const key = TIMER_KEY + sessionId;
  const [timer, setTimerState] = useState<PracticeTimer | null>(() => {
    try {
      const raw = typeof window !== 'undefined' ? window.sessionStorage.getItem(key) : null;
      const parsed = raw ? (JSON.parse(raw) as Partial<PracticeTimer>) : null;
      return parsed && Number.isInteger(parsed.blockIndex) && typeof parsed.startedAt === 'number'
        ? { blockIndex: parsed.blockIndex as number, startedAt: parsed.startedAt }
        : null;
    } catch {
      return null;
    }
  });
  const setTimer = useCallback(
    (next: PracticeTimer | null) => {
      setTimerState(next);
      try {
        if (next) window.sessionStorage.setItem(key, JSON.stringify(next));
        else window.sessionStorage.removeItem(key);
      } catch {
        // Private mode / storage full: the timer still runs for this view.
      }
    },
    [key],
  );
  return [timer, setTimer];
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
 * "Napauta suurentaaksesi" (phase 1 P): shown once on this device, under the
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

const VIBRATE_KEY = 'matchops.training.vibrate';

/**
 * Vibration at each station change and block end (owner 2026-12-04): on by
 * default, the coach can turn it off on the card (remembered on this device).
 * navigator.vibrate needs no permission; where it is missing nothing happens.
 */
function useVibrationSetting(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => {
    try {
      return typeof window === 'undefined' || window.localStorage.getItem(VIBRATE_KEY) !== 'off';
    } catch {
      return true;
    }
  });
  const set = useCallback((next: boolean) => {
    setOn(next);
    try {
      window.localStorage.setItem(VIBRATE_KEY, next ? 'on' : 'off');
    } catch {
      // Storage unavailable: the choice holds for this view.
    }
  }, []);
  return [on, set];
}

const VIBRATION = { rotation: [200], blockEnd: [250, 120, 250] } as const;

function vibrate(pattern: readonly number[]): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate([...pattern]);
  } catch {
    // Some browsers throw when vibration is blocked: never break the timer for it.
  }
}

/** "60 min" never breaks between the number and "min" (C3). */
const keepTogether = (text: string) => text.replace(/ /g, '\u00a0');

/** The round 48 px button of the timer bar. */
const TIMER_ICON_BTN =
  'flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full s1-raised text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';

export const attendanceLabel = (t: T, status: CardAttendance): string =>
  status === 'present' ? t('training.card.status.present', 'Present') : t('training.card.status.absent', 'Absent');

export default function PracticeCard({ session, onChange, onEdit, onClose, active = true }: PracticeCardProps) {
  const { t, i18n } = useTranslation();
  const [view, setView] = useState<
    { kind: 'drill'; title: string; item: DrillCopy; big?: boolean } | { kind: 'attendance' } | { kind: 'share' } | null
  >(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [timer, setTimer] = usePracticeTimer(session.id);
  // Stop asks first (release review U3): the stop square sits next to "Seuraava",
  // and one mis-tap on the field must not end the running practice.
  const [stopAsk, setStopAsk] = useState(false);
  const now = useNow(!!timer);
  const [vibrateOn, setVibrateOn] = useVibrationSetting();
  const scrollRef = useRef<HTMLDivElement>(null);

  const { data: teams = [] } = useTeamsQuery();
  // The whole age group (#2): the master roster.
  const roster = useTrainingRoster();
  const { attendanceEnabled, levels } = useTrainingSettings();
  const { data: personnel = [] } = usePersonnel();
  const [viewerId, setViewer] = useViewer();
  const gameType: GameType = teams.find((x) => x.id === session.teamId)?.gameType ?? 'soccer';
  // The age group for the shared header: the session's team, else the one age group all teams share.
  const ageGroup = useMemo(() => practiceAgeGroup(teams, session.teamId), [teams, session.teamId]);
  // The header names who the practice is for, as the PDF does (U11): "Whole age group" only when nothing tells.
  const forWhom = useMemo(() => practiceGroupLabel(teams, session.teamId), [teams, session.teamId]);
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

  // --- Keep the screen awake while the card is open.
  const { syncWakeLock } = useWakeLock();
  useEffect(() => {
    void syncWakeLock(true);
    return () => {
      void syncWakeLock(false);
    };
  }, [syncWakeLock]);

  const requestClose = useCallback(() => {
    if (stopAsk) {
      setStopAsk(false);
      return true;
    }
    if (view) {
      setView(null);
      return true;
    }
    onClose();
    return false;
  }, [stopAsk, view, onClose]);
  // The share sheet answers Escape itself (it stays open while the files are made).
  // The picture on the full screen (#21) answers Escape and back itself.
  // The stop question answers Escape itself (ConfirmationModal).
  useEscapeToClose(active && !stopAsk && view?.kind !== 'share' && !(view?.kind === 'drill' && view.big), () => void requestClose());
  useModalHardwareBack(true, requestClose);

  // --- What is on now: the timer's block, else the clock's (the session is today).
  const timeline = useMemo(() => sessionTimeline(session.blocks, session.startTime), [session.blocks, session.startTime]);
  // P: the one-time "Napauta suurentaaksesi" under the first single drill's picture.
  const hintIndex = timeline.findIndex((e) => e.block.type === 'activity' && !!e.block.diagram);
  const tapHint = useThumbHint(hintIndex >= 0);
  const status = timer ? timerStatus(timer, session.blocks, now) : null;
  const nowDate = new Date(now);
  const clockIndex = blockIndexByClock(timeline, session, localDate(nowDate), nowDate.getHours() * 60 + nowDate.getMinutes());
  const currentIndex = status ? status.blockIndex : clockIndex;
  const totalMinutes = timeline.length > 0 ? timeline[timeline.length - 1].endMinute : 0;
  const start = clockToMinutes(session.startTime);

  // --- Buzz once at each station change and block end.
  const lastStatus = useRef<TimerStatus | null>(null);
  useEffect(() => {
    const signal = timerSignal(lastStatus.current, status);
    lastStatus.current = status;
    if (signal && vibrateOn) vibrate(VIBRATION[signal]);
  }, [status, vibrateOn]);

  // --- Bring the block on now into view when the card opens and when the timer moves on.
  const scrolledTo = useRef<number | null>(null);
  useEffect(() => {
    if (currentIndex === null || currentIndex === scrolledTo.current) return;
    if (scrolledTo.current !== null && !timer) return; // a clock change mid-read never jumps the view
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
  };

  const toggle = (playerId: string) =>
    void save({
      ...session,
      attendance: setAttendance(session.attendance, rosterIds, playerId, toggledAttendance(attendanceStatusOf(session.attendance, playerId))),
    });

  const regroup = (block: GroupsBlock) =>
    void save({ ...session, blocks: session.blocks.map((b) => (b.id === block.id ? regroupFromPresent(block, here) : b)) });

  const counts = attendanceCounts(session.attendance, rosterIds);
  const hereCount = counts.present;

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

  const nextLabel = status && status.blockIndex + 1 < session.blocks.length ? t('training.card.nextShort', 'Next') : t('training.card.finish', 'Finish');

  // Timer bar: what is on and its time on one line, the controls on their own line under it,
  // so nothing is cut on a 320 px phone (C2). The house sticky bar (X9), pinned under the card.
  const timerBar =
    timeline.length > 0 ? (
      <div className={modalStickyBarStyle} aria-hidden={covered ? true : undefined} data-testid="card-timer">
        {status && (
          <div className="mb-2.5 flex items-end gap-3" aria-live="off">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[14px] font-semibold text-ink-2">
                {status.blockIndex + 1}. {blockName(t, session.blocks[status.blockIndex])}
              </p>
              {status.secondsToRotation !== null && (
                <p className="whitespace-nowrap text-[13px] font-semibold text-ink-2" data-testid="timer-rotation">
                  {t('training.card.nextRotation', 'Next change {{time}}', { time: formatSeconds(status.secondsToRotation) })}
                </p>
              )}
            </div>
            <p
              className={`flex-shrink-0 font-display text-[34px] font-extrabold leading-none tabular-nums ${status.remainingSeconds < 0 ? 'text-loss' : 'text-ink'}`}
              data-testid="timer-remaining"
            >
              {formatSeconds(status.remainingSeconds)}
            </p>
          </div>
        )}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setVibrateOn(!vibrateOn)}
            aria-pressed={vibrateOn}
            aria-label={t('training.card.vibrate', 'Vibrate at each change and when a drill ends')}
            className={`${TIMER_ICON_BTN} ${vibrateOn ? '' : 'text-ink-3!'}`}
            data-testid="timer-vibrate"
          >
            {vibrateOn ? <HiOutlineBellAlert className="h-6 w-6" aria-hidden="true" /> : <HiOutlineBellSlash className="h-6 w-6" aria-hidden="true" />}
          </button>
          {status ? (
            <>
              <button type="button" onClick={() => setStopAsk(true)} aria-label={t('training.card.stop', 'Stop the timer')} className={TIMER_ICON_BTN} data-testid="timer-stop">
                <HiStop className="h-6 w-6" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setTimer(nextBlock(timer!, session.blocks.length, Date.now()))}
                aria-label={status.blockIndex + 1 < session.blocks.length ? t('training.card.next', 'Next drill') : undefined}
                className={`${primaryButtonStyle} min-h-12 min-w-0 flex-1 whitespace-nowrap text-base font-bold`}
                data-testid="timer-next"
              >
                <HiForward className="h-6 w-6 flex-shrink-0" aria-hidden="true" />
                {nextLabel}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setTimer(startTimer(Date.now()))}
              className={`${primaryButtonStyle} min-h-12 min-w-0 flex-1 text-base font-bold`}
              data-testid="timer-start"
            >
              <HiPlay className="h-6 w-6" aria-hidden="true" />
              {t('training.card.start', 'Start')}
            </button>
          )}
        </div>
      </div>
    ) : undefined;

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
                <HiOutlinePencilSquare className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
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
              start !== null ? `${session.startTime}–${minutesToClock(start + totalMinutes)}` : null,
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

        {/* Attendance (only when the coach uses name-by-name attendance, #3) */}
        {attendanceEnabled && (
          <button
            type="button"
            onClick={() => setView({ kind: 'attendance' })}
            className="s1-list flex min-h-14 w-full items-center gap-3 px-4 text-left transition-colors hover:bg-white/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
            data-testid="card-attendance-open"
          >
            <HiOutlineUserGroup className="h-6 w-6 flex-shrink-0 text-ink-2" aria-hidden="true" />
            <span className="min-w-0 flex-1 text-[16px] font-semibold text-ink">{t('training.card.attendance', 'Attendance')}</span>
            <span className="font-display text-[22px] font-extrabold tabular-nums text-ink" data-testid="card-attendance-count">
              {t('training.card.hereOfTotal', '{{here}}/{{total}}', { here: hereCount, total: rosterIds.length })}
            </span>
          </button>
        )}
        {saveFailed && (
          <p role="alert" className={`${errorBoxStyle} font-ui text-[15px] text-ink`} data-testid="card-save-failed">
            {t('training.card.saveFailed', 'Could not save the change. Try again.')}
          </p>
        )}

        {/* Blocks */}
        {timeline.length === 0 ? (
          <p className={`${subtextStyle} py-5 text-center`} data-testid="card-no-blocks">
            {t('training.card.noBlocks', 'This practice session has no drills yet. Add them with Edit.')}
          </p>
        ) : (
          <ol className="flex flex-col gap-2.5" aria-label={t('training.session.blocks', 'Drills')}>
            {timeline.map((entry, i) => (
              <CardBlock
                key={entry.block.id}
                t={t}
                entry={entry}
                index={i}
                current={i === currentIndex}
                done={currentIndex !== null && i < currentIndex}
                round={i === currentIndex ? (status?.round ?? clockRound(entry, start, nowDate)) : null}
                gameType={gameType}
                sessionStart={start}
                groups={entry.block.type === 'groups' ? effectiveGroups(entry.block, here) : undefined}
                hasRoster={rosterIds.length > 0}
                playerName={playerName}
                coachName={coachName}
                levelName={levelName}
                viewer={viewer}
                onOpenDrill={(title, item) => setView({ kind: 'drill', title, item })}
                tapHint={tapHint && i === hintIndex}
                onRegroup={TRAINING_GROUPS_ENABLED && attendanceEnabled ? regroup : undefined}
              />
            ))}
          </ol>
        )}
      </TrainingModal>

      {view?.kind === 'drill' && (
        <DrillView
          t={t}
          title={view.title}
          item={view.item}
          gameType={gameType}
          big={!!view.big}
          onBig={(big) => setView({ ...view, big })}
          onClose={() => setView(null)}
        />
      )}
      {view?.kind === 'share' && (
        <PracticeShareSheet
          session={session}
          ageGroup={ageGroup}
          teamName={teamName}
          gameType={gameType}
          playerName={playerName}
          coachName={coachName}
          poolIds={here}
          onClose={() => setView(null)}
        />
      )}
      {view?.kind === 'attendance' && (
        <AttendanceSheet
          t={t}
          roster={roster.map((p) => ({ id: p.id, name: p.nickname || p.name, number: p.jerseyNumber }))}
          statusOf={(id) => cardAttendance(attendanceStatusOf(session.attendance, id))}
          hereCount={hereCount}
          onToggle={toggle}
          onClose={() => setView(null)}
        />
      )}
      <ConfirmationModal
        isOpen={stopAsk}
        title={t('training.card.stopTitle', 'Stop the practice session?')}
        message={t('training.card.stopBody', 'The timer is reset.')}
        confirmLabel={t('training.card.stopConfirm', 'Stop')}
        cancelLabel={t('training.card.stopCancel', 'Keep going')}
        variant="danger"
        onConfirm={() => {
          setStopAsk(false);
          setTimer(null);
        }}
        onCancel={() => setStopAsk(false)}
      />
    </>
  );
}

/** The turn the clock says a groups part is on (no timer running). */
function clockRound(entry: TimelineEntry, start: number | null, now: Date): number | null {
  if (entry.block.type !== 'groups' || start === null) return null;
  const minute = now.getHours() * 60 + now.getMinutes() - start - entry.startMinute;
  return partRoundAt(entry.block, Math.max(0, minute) * 60);
}

/** The harjoite has something to open full size (its picture, instructions, points or Helpota / Vaikeuta). */
const canOpen = (item: DrillCopy): boolean => !!(item.diagram || item.coachingPoints?.length || item.description || item.easier || item.harder);

/** The drill's picture as a button that opens the drill full size. Only a real picture (C4). */
function Thumb({
  t,
  title,
  item,
  gameType,
  onOpen,
  size = 76,
}: {
  t: T;
  title: string;
  /** The harjoite's copy: its picture, instructions and points open full size. */
  item: DrillCopy;
  gameType: GameType;
  onOpen: (title: string, item: DrillCopy) => void;
  /** Width in px. */
  size?: number;
}) {
  if (!item.diagram) return null;
  return (
    <button
      type="button"
      onClick={() => onOpen(title, item)}
      aria-label={t('training.card.openDrill', 'Open the drill: {{name}}', { name: title })}
      style={{ width: size }}
      className="relative block min-h-[44px] flex-shrink-0 overflow-hidden rounded-[10px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
      data-testid="card-drill-thumb"
    >
      <DrillDiagramThumb diagram={item.diagram} gameType={gameType} fallbackWidth={size} />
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

/** The goals list under its heading (#9: Painopisteet / Tekninen sisältö / Taktinen sisältö). */
function Points({ t, points, heading }: { t: T; points?: string[]; heading?: PointsHeading }) {
  if (!points || points.length === 0) return null;
  return (
    <div className="mt-1 flex flex-col gap-0.5" data-testid="card-points">
      <span className="text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3" data-testid="card-points-heading">
        {pointsHeadingLabel(t, heading)}
      </span>
      <ul className="flex flex-col gap-0.5">
        {points.map((p, i) => (
          <li key={i} className="flex gap-2 text-[15px] leading-snug text-ink">
            <span aria-hidden="true" className="text-ink-3">
              •
            </span>
            <span>{p}</span>
          </li>
        ))}
      </ul>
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
  gameType: GameType;
  sessionStart: number | null;
  groups?: string[][];
  hasRoster: boolean;
  playerName: (id: string) => string;
  coachName: (id: string) => string | undefined;
  levelName: (id?: string) => string | undefined;
  /** The coach whose own view is shown; null = everyone. */
  viewer: string | null;
  onOpenDrill: (title: string, item: DrillCopy) => void;
  /** P: this block's picture carries the one-time "Napauta suurentaaksesi" hint. */
  tapHint?: boolean;
  /** Only with name-by-name attendance on: without it the groups already hold everyone (#3). */
  onRegroup?: (block: GroupsBlock) => void;
}

function CardBlock(props: CardBlockProps) {
  const { t, entry, index, current, done, gameType, levelName, onOpenDrill } = props;
  const { block } = entry;
  const name = blockName(t, block);
  const minutes = entry.endMinute - entry.startMinute;
  const time = entry.startClock ? `${entry.startClock}–${entry.endClock}` : `${entry.startMinute}–${entry.endMinute}′`;
  const openable = block.type === 'activity' && canOpen(block);
  // C1: the time on its own line, the name whole under it (it wraps, never cut), and the
  // whole head opens the drill - not only the small picture.
  const head = (
    <>
      <span className="flex items-center gap-2">
        <span className="font-display text-[16px] font-extrabold tabular-nums text-ink-2" data-testid="card-block-time">
          {time}
        </span>
        {current && (
          <span className="rounded-full bg-action px-2 py-0.5 text-[12px] font-bold uppercase tracking-wide text-on-action">{t('training.card.now', 'Now')}</span>
        )}
        <span className="ml-auto whitespace-nowrap text-[14px] font-semibold tabular-nums text-ink-2">
          {keepTogether(t('training.drills.minutesShort', '{{n}} min', { n: minutes }))}
        </span>
      </span>
      <span className="block break-words text-[18px] font-bold leading-snug text-ink" data-testid="card-block-name">
        <span className="sr-only">{index + 1}. </span>
        {name}
      </span>
    </>
  );
  return (
    <li
      className={`flex flex-col gap-1.5 rounded-[18px] px-3.5 py-3 ${current ? 'bg-surface-2 ring-2 ring-action' : 's1-list'} ${done ? 'opacity-60' : ''}`}
      aria-current={current ? 'step' : undefined}
      data-testid="card-block"
      data-current={current ? 'true' : undefined}
    >
      <h3 className="m-0">
        {openable ? (
          <button
            type="button"
            onClick={() => onOpenDrill(name, block)}
            className="flex w-full flex-col gap-0.5 rounded-[10px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
            data-testid="card-block-open"
          >
            {head}
          </button>
        ) : (
          <span className="flex flex-col gap-0.5">{head}</span>
        )}
      </h3>
      {block.focus && <p className="text-[15px] font-semibold text-ink-2">{block.focus}</p>}

      {block.type === 'activity' && (
        <>
          <div className="flex items-start gap-3 empty:hidden">
            {props.tapHint && block.diagram ? (
              <span className="flex w-[76px] flex-shrink-0 flex-col gap-1">
                <Thumb t={t} title={name} item={block} gameType={gameType} onOpen={onOpenDrill} />
                <span className="text-center text-[12px] font-semibold leading-tight text-action" data-testid="card-thumb-hint">
                  {t('training.card.tapToEnlarge', 'Tap to enlarge')}
                </span>
              </span>
            ) : (
              <Thumb t={t} title={name} item={block} gameType={gameType} onOpen={onOpenDrill} />
            )}
            <div className="min-w-0 flex-1 empty:hidden">
              <Points t={t} points={block.coachingPoints} heading={block.pointsHeading} />
            </div>
          </div>
          <Description text={block.description} />
          <DrillAdaptations t={t} easier={block.easier} harder={block.harder} compact testId="card-adaptations" />
          <Variants variants={block.levelVariants} levelName={levelName} />
        </>
      )}

      {block.type === 'groups' && <GroupsPartCard {...props} block={block} blockStart={props.sessionStart === null ? null : props.sessionStart + entry.startMinute} />}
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
  gameType,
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
              className={`flex flex-col gap-1 rounded-[12px] px-2.5 py-2 ${isA && round === i ? 'bg-white/[0.06] ring-1 ring-action' : 'bg-white/[0.04]'}`}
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
                <Thumb t={t} title={dName(i)} item={d} gameType={gameType} onOpen={onOpenDrill} size={64} />
                <div className="min-w-0 flex-1 empty:hidden">
                  <Points t={t} points={d.coachingPoints} heading={d.pointsHeading} />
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
          <caption className="sr-only">{t('training.card.rotationCaption', 'Which group is at each station, turn by turn')}</caption>
          <thead>
            <tr>
              <th scope="col" className="w-[52px] align-bottom text-left text-[13px] font-semibold text-ink-2">
                {t('training.card.turn', 'Turn')}
              </th>
              {block.drills.map((s, i) => {
                const title = dName(i);
                const coaches = block.model === 'rotate' ? coachesOf(s.coachIds) : '';
                return (
                  <th key={s.id} scope="col" className="align-top font-normal" data-testid="card-station">
                    <span className="flex flex-col items-center gap-1">
                      <span className="font-display text-[20px] font-extrabold leading-none text-ink">{stationLabel(i)}</span>
                      <Thumb t={t} title={title} item={s} gameType={gameType} onOpen={onOpenDrill} size={block.drills.length > 3 ? 56 : 72} />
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
 * The drill view's picture: a tap opens it on the full screen. A phased drill
 * (#33) plays here, its controls under the picture.
 */
function DrillViewPicture({
  t,
  title,
  diagram,
  gameType,
  width,
  onBig,
}: {
  t: T;
  title: string;
  diagram: DrillDiagram;
  gameType: GameType;
  width: number;
  onBig: () => void;
}) {
  const playback = usePhasePlayback(diagram);
  // A turned half pitch is taller than wide: never taller than about 60 % of the screen.
  const maxHeight = typeof window !== 'undefined' ? Math.max(240, window.innerHeight * 0.6) : 520;
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={onBig}
        aria-label={t('training.card.openDiagram', 'Show the picture on the full screen: {{name}}', { name: title })}
        className="relative block overflow-hidden rounded-[14px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
        data-testid="card-drill-diagram"
        data-frame={playback.count > 1 ? playback.frame + 1 : undefined}
      >
        <DisplayBoard
          diagram={playback.diagram}
          boxWidth={fitBoard({ w: Math.max(200, Math.floor(width)), h: maxHeight }, diagram.area, 340).boxW}
          gameType={gameType}
          still
          ariaLabel={title}
          arrowOpacity={playback.arrowOpacity}
        />
        {/* Owner round 2: the expand mark sits bottom right - top right is where the X is expected. */}
        <span aria-hidden="true" className="absolute bottom-2 right-2 flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white" data-testid="card-drill-diagram-expand">
          <HiOutlineArrowsPointingOut className="h-5 w-5" />
        </span>
      </button>
      <PhaseControls playback={playback} testId="card-phase-controls" />
    </div>
  );
}

/** A harjoite full size: the picture across the screen, the instructions and the goals list. */
function DrillView({
  t,
  title,
  item,
  gameType,
  big,
  onBig,
  onClose,
}: {
  t: T;
  title: string;
  item: DrillCopy;
  gameType: GameType;
  /** The picture on the full screen (#21: tap it; read-only, one orientation). */
  big: boolean;
  onBig: (big: boolean) => void;
  onClose: () => void;
}) {
  const { diagram, coachingPoints: points, description, pointsHeading, easier, harder } = item;
  const [width, setWidth] = useState(() => (typeof window !== 'undefined' ? Math.min(window.innerWidth - 24, 616) : 340));
  useEffect(() => {
    const measure = () => setWidth(Math.min(window.innerWidth - 24, 616));
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);
  return (
    <TrainingModal
      title={title}
      onClose={onClose}
      closeLabel={t('common.close', 'Close')}
      closeTestId="card-drill-close"
      zClass={Z_LAYER.modalNested}
      testId="card-drill-view"
      // Owner round 2: a clear X top right (where it is looked for); back and a tap on the empty
      // space close it too.
      actions={
        <button type="button" onClick={onClose} aria-label={t('common.close', 'Close')} className={wizardCloseButtonStyle} data-testid="card-drill-x">
          <HiXMark className="h-6 w-6" aria-hidden="true" />
        </button>
      }
      onBackdropClick={onClose}
      hideClose
    >
      {diagram && <DrillViewPicture t={t} title={title} diagram={diagram} gameType={gameType} width={width} onBig={() => onBig(true)} />}
      {diagram && big && <DiagramFullscreenViewer diagram={diagram} gameType={gameType} title={title} onClose={() => onBig(false)} />}
      {/* The points first, the instructions under them: the same order as on the card (C5). */}
      {points && points.length > 0 && (
        <section aria-labelledby="card-drill-points" className="flex flex-col gap-1.5">
          <h3 id="card-drill-points" className={sectionLabelStyle}>
            {pointsHeadingLabel(t, pointsHeading)}
          </h3>
          <ul className="flex flex-col gap-1.5">
            {points.map((p, i) => (
              <li key={i} className="flex gap-2 text-[18px] leading-snug text-ink">
                <span aria-hidden="true" className="text-ink-3">
                  •
                </span>
                <span>{p}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <TextParagraphs text={description} className="text-[17px] leading-relaxed text-ink" testId="card-drill-description" />
      <DrillAdaptations t={t} easier={easier} harder={harder} testId="card-drill-adaptations" />
    </TrainingModal>
  );
}

/**
 * The roster sheet: one row per player, one tap toggles Paikalla / Poissa
 * (owner 2026-12-04). Status only: no reasons, no notes.
 */
function AttendanceSheet({
  t,
  roster,
  statusOf,
  hereCount,
  onToggle,
  onClose,
}: {
  t: T;
  roster: { id: string; name: string; number?: string }[];
  statusOf: (id: string) => CardAttendance;
  hereCount: number;
  onToggle: (id: string) => void;
  onClose: () => void;
}) {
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
          {t('training.card.hereCount', '{{here}}/{{total}} here', { here: hereCount, total: roster.length })}
        </p>
        <p className={subtextStyle}>{t('training.card.attendanceHint', 'Tap a player to switch between present and absent.')}</p>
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
            return (
              <li key={p.id} className="relative before:absolute before:top-0 before:left-4 before:right-0 before:h-px before:bg-hairline first:before:hidden">
                <button
                  type="button"
                  onClick={() => onToggle(p.id)}
                  aria-label={t('training.card.playerStatus', '{{name}}: {{status}}. Tap to change.', { name: p.name, status: label })}
                  className={`${listRowStyle} min-h-[56px] w-full text-left transition-colors hover:bg-white/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action`}
                  data-testid="attendance-row"
                  data-status={status}
                >
                  {p.number && (
                    <span className={`w-8 flex-shrink-0 text-center text-[15px] font-bold tabular-nums ${here ? 'text-ink-2' : 'text-ink-3'}`}>{p.number}</span>
                  )}
                  <span className={`min-w-0 flex-1 truncate text-[18px] font-semibold ${here ? 'text-ink' : 'text-ink-3 line-through decoration-1'}`}>{p.name}</span>
                  <span className={`flex flex-shrink-0 items-center gap-1 text-[15px] font-semibold ${here ? 'text-ink' : 'text-ink-3'}`} aria-hidden="true">
                    {here && <HiOutlineCheck className="h-5 w-5" />}
                    {label}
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
