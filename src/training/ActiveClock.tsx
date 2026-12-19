'use client';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import { HiCheck, HiOutlineArrowLeft, HiOutlineChevronRight, HiOutlineClock, HiOutlineLink, HiPause, HiPlay, HiXMark } from 'react-icons/hi2';
import ConfirmationModal from '@/components/ConfirmationModal';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { useTeamsQuery } from '@/hooks/useTeamQueries';
import { useToast } from '@/contexts/ToastProvider';
import { MODAL_BACKDROP_BLOCKING, Z_LAYER, dialogTitleStyle, primaryButtonStyle, wizardCloseButtonStyle } from '@/styles/modalStyles';
import { RunShell } from './PracticeRun';
import { formatSeconds, clockToMinutes, minutesToClock } from './practiceCard';
import { clockOf } from './practiceRun';
import { practiceAgeGroup } from './drillLibrary';
import { sessionDurationMinutes, type TrainingSession } from './types';
import { useTrainingSessions } from './useTrainingSessions';
import { ACTIVE_CLOCK_SLOT, useActiveTimeRecords, useLiveActiveTime } from './useActiveTime';
import { EditMeasureButton, EditedMark, OriginalLine, StatTile, TargetBar, palloliittoLine, pctColor } from './ActiveTimeViews';
import MeasureEditor from './MeasureEditor';
import {
  ACTIVE_TARGET_PCT,
  ACTIVE_TIME_LIMITS,
  activeStats,
  activeTimeline,
  averagePct,
  finishActiveTime,
  isPaused,
  pauseActive,
  pausedSince,
  resumeActive,
  showsActiveTarget,
  startActiveTime,
  type ActiveTimeRecord,
} from './activeTime';
import { detachOthers, measurementPct, measurementsOf } from './measurementLinks';

/**
 * The stand-alone Aktiivinen aika clock (owner Q4 = A, 2026-12-18): opened
 * from Treenit > Tapahtumat with no plan needed. Set the practice's length ->
 * "Käynnistä kello" (it runs, waiting for the first harjoite) -> Tauko / Jatka
 * -> Lopeta (asks "Lopetetaanko mittaus?") -> the summary, saved at once; the
 * coach may attach it to a practice session now or later ("Aiemmat
 * mittaukset"). The running clock lives in localStorage: closing this view,
 * back or a reload never stops it.
 */

type T = TFunction;

const mmss = (ms: number) => formatSeconds(Math.round(ms / 1000));
const VIBRATE_KEY = 'matchops.training.activeTime.vibrate';
const LENGTH_KEY = 'matchops.training.activeTime.length';

function readPref(key: string, fallback: string): string {
  try {
    return (typeof window !== 'undefined' && window.localStorage.getItem(key)) || fallback;
  } catch {
    return fallback;
  }
}
function writePref(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage unavailable: the choice holds for this view.
  }
}

function vibrate(pattern: number[]): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(pattern);
  } catch {
    // Blocked: never break the clock for it.
  }
}

import { useTick } from './ActiveClockRow';

const ROUND = 'flex aspect-square w-12 min-w-[44px] shrink-0 items-center justify-center rounded-full';

const HEADER_BTN =
  'flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';

/**
 * The clock's header. r35 T22 (rule 29): the setup and the running clock close
 * to Treenit (X); the history and a measurement go back to where they were
 * opened from (←, the same step as the device back).
 */
function Header({ t, title, onClose, onBack }: { t: T; title: string; onClose?: () => void; onBack?: () => void }) {
  return (
    <div className="flex flex-shrink-0 items-center justify-between gap-2 px-4 pt-3 pb-2">
      {onBack && (
        <button type="button" onClick={onBack} aria-label={t('common.back', 'Back')} className={HEADER_BTN} data-testid="active-clock-back">
          <HiOutlineArrowLeft className="h-6 w-6" aria-hidden="true" />
        </button>
      )}
      <h2 className="flex min-w-0 flex-1 items-center gap-2 font-display text-[24px] font-extrabold leading-tight text-ink">
        <HiOutlineClock className="h-6 w-6 flex-shrink-0 text-action" aria-hidden="true" />
        <span className="min-w-0 break-words">{title}</span>
      </h2>
      {onClose && (
        <button type="button" onClick={onClose} aria-label={t('common.close', 'Close')} className={HEADER_BTN} data-testid="active-clock-close">
          <HiXMark className="h-6 w-6" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

const sessionStartMs = (s: TrainingSession): number | null => {
  const m = clockToMinutes(s.startTime);
  if (m === null) return null;
  const d = new Date(`${s.date}T00:00:00`);
  d.setMinutes(m);
  return d.getTime();
};

/**
 * The practices a measurement may be attached to (picture 20): within three days
 * of it, nearest first; the one on the same day closest in time is chosen.
 */
export function attachCandidates(
  sessions: readonly TrainingSession[],
  record: Pick<ActiveTimeRecord, 'startedAt'>,
): { list: TrainingSession[]; preselect: string | null } {
  const DAY = 24 * 60 * 60 * 1000;
  const scored = sessions
    .map((s) => {
      const at = sessionStartMs(s) ?? new Date(`${s.date}T12:00:00`).getTime();
      return { s, diff: Math.abs(at - record.startedAt) };
    })
    .filter((x) => x.diff <= 3 * DAY)
    .sort((a, b) => a.diff - b.diff)
    .slice(0, 8);
  const day = new Date(record.startedAt);
  const sameDay = (s: TrainingSession) => {
    const [y, m, d] = s.date.split('-').map(Number);
    return y === day.getFullYear() && m === day.getMonth() + 1 && d === day.getDate();
  };
  const best = scored.find((x) => sameDay(x.s));
  return { list: scored.map((x) => x.s), preselect: best ? best.s.id : null };
}

function sessionWhen(s: TrainingSession, locale: string | undefined): string {
  const date = new Intl.DateTimeFormat(locale || undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'numeric',
  }).format(new Date(`${s.date}T12:00:00`));
  const start = clockToMinutes(s.startTime);
  const span = start === null ? '' : ` ${s.startTime}–${minutesToClock(start + sessionDurationMinutes(s))}`;
  return `${date.charAt(0).toLocaleUpperCase(locale) + date.slice(1)}${span}`;
}

/**
 * The practice to preselect (r35 rule 25): the one the measurement is attached
 * to when it is in the list; a link to a practice that is gone (deleted on
 * another device) preselects nothing; an unattached one the nearest same-day.
 */
export function attachPreselect(list: readonly TrainingSession[], record: Pick<ActiveTimeRecord, 'sessionId'>, nearest: string | null): string | null {
  if (record.sessionId) return list.some((s) => s.id === record.sessionId) ? record.sessionId : null;
  return nearest;
}

/**
 * "Liitä treeniin" (picture 20): pick the practice; the measurement stays either way.
 * r35 T23 (rules 25-27): a practice that already has another measurement says so
 * ("Mitattu · 78 %"); picking it asks "Korvataanko mittaus?" first (Peruuta and
 * back return here). Picking the practice it is already on just closes.
 */
function AttachSheet({
  t,
  locale,
  record,
  records,
  sessions,
  attached,
  onAttach,
  onClose,
}: {
  t: T;
  locale?: string;
  record: ActiveTimeRecord;
  records: readonly ActiveTimeRecord[];
  sessions: readonly TrainingSession[];
  attached: boolean;
  onAttach: (sessionId: string) => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const { list, preselect } = useMemo(() => attachCandidates(sessions, record), [sessions, record]);
  const [chosen, setChosen] = useState<string | null>(() => attachPreselect(list, record, preselect));
  const [replaceAsk, setReplaceAsk] = useState(false);
  /** Another measurement attached to the practice (the newest), or null. */
  const otherOf = (sessionId: string) => measurementsOf(records, sessionId, record.id)[0] ?? null;
  const chosenOther = chosen ? otherOf(chosen) : null;
  const confirm = () => {
    if (!chosen) return;
    if (chosen === record.sessionId) onClose();
    else if (chosenOther) setReplaceAsk(true);
    else onAttach(chosen);
  };
  useEscapeToClose(!replaceAsk, onClose);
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
      data-testid="active-attach"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="s1-sheet flex max-h-[90dvh] w-full max-w-[480px] flex-col gap-3 overflow-y-auto rounded-t-[24px] p-4 sm:rounded-[24px]"
        style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}
      >
        <div className="flex items-center gap-3">
          <h2 id={titleId} className={`${dialogTitleStyle} min-w-0 flex-1`}>
            {attached ? t('training.activeTime.changeSession', 'Change the practice session') : t('training.activeTime.attach', 'Attach to a practice')}
          </h2>
          <button type="button" onClick={onClose} aria-label={t('common.close', 'Close')} className={wizardCloseButtonStyle}>
            <HiXMark className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <p className="text-[14px] leading-snug text-ink-3">
          {t('training.activeTime.attachHint', 'The measurement is kept even if you do not attach it to a practice session now.')}
        </p>
        {list.length === 0 ? (
          <p className="text-[15px] text-ink-2" data-testid="active-attach-empty">
            {t('training.activeTime.attachEmpty', 'No practice sessions near this date.')}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {list.map((s) => {
              const on = chosen === s.id;
              const other = otherOf(s.id);
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => setChosen(s.id)}
                    aria-pressed={on}
                    className={`s1-raised flex min-h-[64px] w-full items-center gap-3 rounded-[16px] px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${on ? 'ring-2 ring-action' : ''}`}
                    data-testid="active-attach-option"
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-[13px] font-semibold tabular-nums text-ink-3">{sessionWhen(s, locale)}</span>
                      <span className="truncate text-[16px] font-semibold text-ink">{s.theme || t('training.sessions.untitled', 'Practice session')}</span>
                      {other && (
                        <span className="text-[13px] font-semibold tabular-nums text-ink-2" data-testid="active-attach-measured">
                          {t('training.activeTime.measured', 'Measured · {{pct}} %', { pct: measurementPct(other) })}
                        </span>
                      )}
                    </span>
                    {on ? (
                      <HiCheck className="h-6 w-6 flex-shrink-0 text-action" aria-hidden="true" />
                    ) : (
                      <HiOutlineChevronRight className="h-5 w-5 flex-shrink-0 text-ink-3" aria-hidden="true" />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <button
          type="button"
          disabled={!chosen}
          onClick={confirm}
          className={`${primaryButtonStyle} min-h-14 w-full text-[20px]`}
          data-testid="active-attach-confirm"
        >
          {t('training.activeTime.attachConfirm', 'Attach')}
        </button>
      </div>
      <ConfirmationModal
        isOpen={replaceAsk}
        title={t('training.activeTime.replaceTitle', 'Replace the measurement?')}
        message={t(
          'training.activeTime.replaceBody',
          'This practice session already has a measurement ({{pct}} %). The old one stays in earlier measurements.',
          { pct: chosenOther ? measurementPct(chosenOther) : 0 },
        )}
        confirmLabel={t('training.activeTime.replaceConfirm', 'Replace')}
        cancelLabel={t('common.cancel', 'Cancel')}
        onConfirm={() => {
          setReplaceAsk(false);
          if (chosen) onAttach(chosen);
        }}
        onCancel={() => setReplaceAsk(false)}
        hardwareBack
      />
    </div>
  );
}

/** The summary of one measurement (picture 19), also opened from the history. */
function ClockSummary({
  t,
  locale,
  record,
  sessionName,
  onDone,
  onAttach,
  onEdit,
}: {
  t: T;
  locale?: string;
  record: ActiveTimeRecord;
  sessionName: string | null;
  onDone: () => void;
  onAttach: () => void;
  /** "Muokkaa mittausta" (owner 2026-12-18: the clock's measurements need it too). */
  onEdit: () => void;
}) {
  // An attached measurement (its practice still there): the button changes the practice (r35 rule 27).
  const attached = !!sessionName;
  const target = showsActiveTarget(record.ageGroup);
  const s = activeStats(record, record.endedAt);
  const flow = activeTimeline(record, record.endedAt);
  const total = Math.max(1, record.endedAt - record.startedAt);
  const date = new Intl.DateTimeFormat(locale || undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'numeric',
  }).format(new Date(record.startedAt));
  const dateText = date.charAt(0).toLocaleUpperCase(locale) + date.slice(1);
  const ticks = [record.startedAt, record.startedAt + total / 2, record.endedAt].map(clockOf);
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pt-1 pb-2" data-testid="active-clock-summary">
        <p className="text-[15px] font-semibold text-ink-2">
          {t('training.activeTime.summaryMeta', '{{date}} · {{from}}–{{to}} · {{min}} min · saved', {
            date: dateText,
            from: clockOf(record.startedAt),
            to: clockOf(record.endedAt),
            min: Math.round(s.totalMs / 60_000),
          })}
        </p>
        {sessionName && (
          <p className="-mt-2 flex items-center gap-1.5 text-[14px] text-ink-2" data-testid="active-clock-attached">
            <HiOutlineLink className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
            <span className="min-w-0 truncate">{sessionName}</span>
          </p>
        )}
        <section className="flex flex-col gap-3 rounded-[22px] border border-white/10 bg-surface/80 p-4">
          {record.original && (
            <div className="-mb-1 flex">
              <EditedMark t={t} />
            </div>
          )}
          <div className="flex items-end gap-3">
            <span className={`font-display text-[64px] font-extrabold leading-none tabular-nums ${pctColor(s.pct, target)}`} data-testid="active-summary-pct">
              {s.pct ?? 0} %
            </span>
            <span className="min-w-0 pb-2 text-[15px] font-medium leading-snug text-ink-2">
              {t('training.activeTime.ofTime', 'of the time drills running')}
              {target && (
                <>
                  <br />
                  {t('training.activeTime.targetLower', 'target {{pct}} %', {
                    pct: ACTIVE_TARGET_PCT,
                  })}
                </>
              )}
            </span>
          </div>
          <OriginalLine t={t} record={record} />
          <TargetBar pct={s.pct} h="h-4" target={target} />
          {target && <p className="text-[12px] leading-snug text-ink-3">{palloliittoLine(t)}</p>}
          <div className="grid grid-cols-2 gap-2">
            <StatTile big value={mmss(s.activeMs)} label={t('training.activeTime.running', 'Running')} dot="bg-win" />
            <StatTile big value={mmss(s.pausedMs)} label={t('training.activeTime.breaks', 'Breaks')} dot="bg-sky-400" />
            <StatTile big value={String(s.pauseCount)} label={t('training.activeTime.pauseCount', 'Number of breaks')} dot="bg-white/30" />
            <StatTile big value={mmss(s.longestPauseMs)} label={t('training.activeTime.longest', 'Longest break')} dot="bg-white/30" />
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-[12px] font-bold uppercase tracking-[0.14em] text-ink-3">{t('training.activeTime.flow', 'How the practice went')}</span>
            <div className="flex h-5 overflow-hidden rounded-[5px] bg-white/10" role="presentation" data-testid="active-flow">
              {flow.map((seg, i) => (
                <span key={i} className={seg.paused ? 'bg-sky-400/80' : 'bg-win/85'} style={{ flexGrow: seg.ms, flexBasis: 0 }} />
              ))}
            </div>
            <div className="flex justify-between text-[11px] tabular-nums text-ink-3">
              {ticks.map((x, i) => (
                <span key={i}>{x}</span>
              ))}
            </div>
          </div>
          <EditMeasureButton t={t} onClick={onEdit} />
        </section>
        <p className="text-[12px] leading-snug text-ink-3">
          {t('training.activeTime.disclaimerClock', "Based on the breaks you recorded. Players' movement is not measured.")}
        </p>
      </div>
      <div className="flex flex-shrink-0 gap-2.5 px-4 pt-2 pb-4">
        <button
          type="button"
          onClick={onDone}
          className="flex min-h-14 flex-1 items-center justify-center rounded-full border border-white/10 bg-surface-2 px-3 text-[17px] font-bold text-ink-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
          data-testid="active-clock-done"
        >
          {t('training.activeTime.done', 'Done')}
        </button>
        <button type="button" onClick={onAttach} className={`${primaryButtonStyle} min-h-14 flex-[1.6] text-[18px]`} data-testid="active-clock-attach">
          <HiOutlineLink className="h-6 w-6 flex-shrink-0" aria-hidden="true" />
          {attached ? t('training.activeTime.changeSession', 'Change the practice session') : t('training.activeTime.attach', 'Attach to a practice')}
        </button>
      </div>
    </>
  );
}

/** "Aiemmat mittaukset" (picture 21). */
function ClockHistory({
  t,
  locale,
  records,
  sessionName,
  onOpen,
}: {
  t: T;
  locale?: string;
  records: readonly ActiveTimeRecord[];
  sessionName: (id: string | undefined) => string | null;
  onOpen: (r: ActiveTimeRecord) => void;
}) {
  const recent = records.slice(0, ACTIVE_TIME_LIMITS.HISTORY_N);
  const avg = averagePct(recent);
  const target = showsActiveTarget(records[0]?.ageGroup);
  const fmt = new Intl.DateTimeFormat(locale || undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'numeric',
  });
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pt-1 pb-4" data-testid="active-clock-history">
      <p className="text-[14px] leading-snug text-ink-3">
        {t('training.activeTime.historyHint', 'Measurements are saved with their date and time, so you can attach them to a practice session later.')}
      </p>
      {avg !== null && (
        <div className="flex items-center gap-3 rounded-[18px] border border-white/10 bg-surface/80 px-4 py-3">
          <span className={`font-display text-[34px] font-extrabold tabular-nums ${pctColor(avg, target)}`}>{avg} %</span>
          <span className="text-[14px] leading-snug text-ink-2">
            {t('training.activeTime.average', 'average of the last {{n}}', {
              n: recent.length,
            })}
            {target && (
              <>
                <br />
                <span className="text-ink-3">
                  {t('training.activeTime.targetLower', 'target {{pct}} %', {
                    pct: ACTIVE_TARGET_PCT,
                  })}
                </span>
              </>
            )}
          </span>
        </div>
      )}
      <ul className="drill-card flex flex-col overflow-hidden border border-white/10 bg-surface/80">
        {records.map((r) => {
          const pct = activeStats(r, r.endedAt).pct ?? 0;
          const linked = sessionName(r.sessionId);
          const d = fmt.format(new Date(r.startedAt));
          const rowTarget = showsActiveTarget(r.ageGroup);
          return (
            <li key={r.id} className="border-t border-hairline first:border-t-0">
              <button
                type="button"
                onClick={() => onOpen(r)}
                className="flex min-h-[60px] w-full items-center gap-3 px-4 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action"
                data-testid="active-history-row"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-[15px] font-semibold tabular-nums text-ink">
                    {d.charAt(0).toLocaleUpperCase(locale) + d.slice(1)}{' '}
                    <span className="font-medium text-ink-3">
                      {clockOf(r.startedAt)}–{clockOf(r.endedAt)}
                    </span>
                  </span>
                  {linked ? (
                    <span className="flex min-w-0 items-center gap-1 text-[13px] text-ink-2">
                      <HiOutlineLink className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
                      <span className="truncate">{linked}</span>
                    </span>
                  ) : (
                    <span className="text-[13px] font-semibold text-action">{t('training.activeTime.attach', 'Attach to a practice')}</span>
                  )}
                </span>
                <span className="flex w-[92px] flex-shrink-0 flex-col items-end gap-1">
                  <span className={`font-display text-[22px] font-extrabold leading-none tabular-nums ${pctColor(pct, rowTarget)}`}>
                    {pct} %
                    {r.original && (
                      <span className="text-amber-300" aria-label={t('training.measureEdit.edited', 'edited')} data-testid="active-history-edited">
                        *
                      </span>
                    )}
                  </span>
                  <TargetBar pct={pct} h="h-1.5" target={rowTarget} />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {records.some((r) => r.original) && (
        <p className="text-[12px] text-amber-300" data-testid="active-history-legend">
          {t('training.measureEdit.trendLegend', '* edited measurement')}
        </p>
      )}
    </div>
  );
}

type Screen = { kind: 'main' } | { kind: 'history' } | { kind: 'record'; id: string; from: 'main' | 'history' };

export default function ActiveClock({ t, locale, onClose }: { t: T; locale?: string; onClose: () => void }) {
  const [live, setLive] = useLiveActiveTime(ACTIVE_CLOCK_SLOT);
  const { records, save } = useActiveTimeRecords();
  const { sessions } = useTrainingSessions();
  const { data: teams = [] } = useTeamsQuery();
  const { showToast } = useToast();
  const ageGroup = useMemo(() => practiceAgeGroup(teams, undefined), [teams]);
  const target = showsActiveTarget(live?.ageGroup ?? ageGroup);
  const [screen, setScreen] = useState<Screen>({ kind: 'main' });
  const [stopAsk, setStopAsk] = useState(false);
  const [attaching, setAttaching] = useState(false);
  /** "Muokkaa mittausta" open over the shown measurement (it answers Escape and back itself). */
  const [editing, setEditing] = useState(false);
  const [length, setLength] = useState(() => {
    const n = Number(readPref(LENGTH_KEY, '75'));
    return ACTIVE_TIME_LIMITS.LENGTHS.includes(n) ? n : 75;
  });
  const [vibrateOn, setVibrateOn] = useState(() => readPref(VIBRATE_KEY, 'on') !== 'off');
  const now = useTick(!!live);

  const sessionName = useCallback(
    (id: string | undefined) => {
      if (!id) return null;
      const s = sessions.find((x) => x.id === id);
      return s ? s.theme || t('training.sessions.untitled', 'Practice session') : null;
    },
    [sessions, t],
  );

  const shown = screen.kind === 'record' ? (records.find((r) => r.id === screen.id) ?? null) : null;

  // A pause over two minutes buzzes once (the setting on the setup screen).
  const buzzedFor = useRef<number | null>(null);
  const since = live ? pausedSince(live) : null;
  useEffect(() => {
    if (!vibrateOn || since === null || buzzedFor.current === since) return;
    if (now - since >= ACTIVE_TIME_LIMITS.LONG_PAUSE_MS) {
      buzzedFor.current = since;
      vibrate([400, 150, 400]);
    }
  }, [vibrateOn, since, now]);

  /** Back / Escape / ← (r35 T22): the sheet or the question first, then a measurement to where it was opened from, then away. */
  const back = () => {
    if (attaching) setAttaching(false);
    else if (stopAsk) setStopAsk(false);
    else if (screen.kind === 'record') setScreen({ kind: screen.from });
    else if (screen.kind === 'history') setScreen({ kind: 'main' });
    else onClose();
  };
  useEscapeToClose(!attaching && !stopAsk && !editing, back);
  // The device back: one layer per step, so every back has its own entry (never a
  // re-push, Treenit back fix). The clock itself at the bottom closes to Treenit;
  // the history over it goes back to the setup; a measurement over either goes
  // back to its opener. The attach sheet and the questions have their own layers.
  useModalHardwareBack(true, () => {
    onClose();
    return false;
  });
  const inHistory = screen.kind === 'history' || (screen.kind === 'record' && screen.from === 'history');
  useModalHardwareBack(inHistory, () => {
    setScreen({ kind: 'main' });
    return false;
  });
  useModalHardwareBack(screen.kind === 'record', () => {
    setScreen((s) => (s.kind === 'record' ? { kind: s.from } : s));
    return false;
  });

  const startClock = () => {
    const at = Date.now();
    setLive(
      startActiveTime(
        at,
        {
          source: 'clock',
          plannedMinutes: length,
          ...(ageGroup ? { ageGroup } : {}),
        },
        true,
      ),
    );
  };

  const finish = async () => {
    setStopAsk(false);
    if (!live) return;
    const record = finishActiveTime(live, Date.now());
    const saved = await save(record);
    if (!saved) {
      // The clock keeps the measurement: Lopeta can be pressed again.
      showToast(t('training.activeTime.saveFailed', 'Could not save the measurement. Try again.'), 'error');
      return;
    }
    setLive(null);
    setScreen({ kind: 'record', id: saved.id, from: 'main' });
  };

  /**
   * Liitä / Korvaa (r35 T23): the new link first, then any other measurement of
   * that practice is detached (it stays in Aiemmat mittaukset). If a save fails
   * the toast says so; the practice card shows the newest either way.
   */
  const attach = async (record: ActiveTimeRecord, sessionId: string) => {
    const session = sessions.find((s) => s.id === sessionId);
    const ok = await save({
      ...record,
      sessionId,
      ...(session?.teamId ? { teamId: session.teamId } : {}),
    });
    const others = ok ? await detachOthers(records, save, sessionId, record.id) : false;
    if (!ok || !others) showToast(t('training.activeTime.saveFailed', 'Could not save the measurement. Try again.'), 'error');
    setAttaching(false);
  };

  const title = screen.kind === 'history' ? t('training.activeTime.historyTitle', 'Earlier measurements') : t('training.activeTime.title', 'Active time');

  // --- A finished measurement (just now, or from the history).
  if (shown) {
    // The sheet is a sibling of the hidden shell, not inside it (aria-hidden would hide it too).
    return (
      <>
        <RunShell label={title} testId="active-clock" covered={attaching || editing} fixed>
          <Header t={t} title={title} onBack={back} />
          <ClockSummary
            t={t}
            locale={locale}
            record={shown}
            sessionName={sessionName(shown.sessionId)}
            onDone={() =>
              setScreen({
                kind: screen.kind === 'record' ? screen.from : 'main',
              })
            }
            onAttach={() => setAttaching(true)}
            onEdit={() => setEditing(true)}
          />
        </RunShell>
        {editing && <MeasureEditor record={shown} onSave={async (r) => !!(await save(r))} onClose={() => setEditing(false)} />}
        {attaching && (
          <AttachSheet
            t={t}
            locale={locale}
            record={shown}
            records={records}
            sessions={sessions}
            attached={!!sessionName(shown.sessionId)}
            onAttach={(id) => void attach(shown, id)}
            onClose={() => setAttaching(false)}
          />
        )}
      </>
    );
  }

  if (screen.kind === 'history') {
    return (
      <RunShell label={title} testId="active-clock" fixed>
        <Header t={t} title={title} onBack={back} />
        <ClockHistory
          t={t}
          locale={locale}
          records={records}
          sessionName={sessionName}
          onOpen={(r) => setScreen({ kind: 'record', id: r.id, from: 'history' })}
        />
      </RunShell>
    );
  }

  // --- Setup (picture 15).
  if (!live) {
    return (
      <RunShell label={title} testId="active-clock" fixed>
        <Header t={t} title={title} onClose={onClose} />
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 pt-2 pb-2" data-testid="active-clock-setup">
          <p className="text-[16px] leading-snug text-ink-2">
            {t(
              'training.activeTime.intro',
              'Start the clock when the practice begins. Press each time a drill starts or stops. At the end you see how much of the time the drills were running.',
            )}
          </p>
          <section className="flex flex-col gap-2.5" aria-labelledby="active-length-title">
            <span id="active-length-title" className="text-xs font-bold uppercase tracking-[0.16em] text-ink-3">
              {t('training.activeTime.length', 'Whole practice length')}
            </span>
            <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-labelledby="active-length-title">
              {ACTIVE_TIME_LIMITS.LENGTHS.map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={length === n}
                  onClick={() => {
                    setLength(n);
                    writePref(LENGTH_KEY, String(n));
                  }}
                  className={`flex min-h-14 min-w-0 flex-wrap items-center justify-center rounded-[14px] border px-1 font-display text-[22px] font-extrabold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
                    length === n ? 'border-action bg-action/15 text-ink' : 'border-white/10 bg-surface/80 text-ink-2'
                  }`}
                  data-testid="active-length"
                >
                  {n}
                  <span className="ml-1 text-[14px] font-semibold">min</span>
                </button>
              ))}
            </div>
          </section>
          {target && (
            <section className="rounded-[18px] border border-white/10 bg-surface/80 px-4 py-3" data-testid="active-palloliitto">
              <span className="text-[14px] leading-snug text-ink-2">{palloliittoLine(t)}</span>
            </section>
          )}
          <label className="flex min-h-14 cursor-pointer items-center justify-between gap-3 rounded-[18px] border border-white/10 bg-surface/80 px-4 py-3">
            <span className="text-[16px] font-semibold text-ink">{t('training.activeTime.vibrate', 'Vibrate if a break lasts over 2 minutes')}</span>
            <input
              type="checkbox"
              role="switch"
              checked={vibrateOn}
              onChange={(e) => {
                setVibrateOn(e.target.checked);
                writePref(VIBRATE_KEY, e.target.checked ? 'on' : 'off');
              }}
              className="peer sr-only"
              data-testid="active-vibrate"
            />
            <span
              aria-hidden="true"
              className={`flex h-7 w-12 flex-shrink-0 items-center rounded-full p-1 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-action ${vibrateOn ? 'bg-action' : 'bg-white/15'}`}
            >
              <span className={`h-5 w-5 rounded-full bg-carbon transition-transform ${vibrateOn ? 'translate-x-5' : ''}`} />
            </span>
          </label>
          {records.length > 0 && (
            <button
              type="button"
              onClick={() => setScreen({ kind: 'history' })}
              className="flex min-h-11 items-center gap-2 self-start text-[15px] font-semibold text-action focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
              data-testid="active-history-open"
            >
              {t('training.activeTime.history', 'Earlier measurements ({{n}})', { n: records.length })}
              <HiOutlineChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="flex-shrink-0 px-4 pt-2 pb-4">
          <button type="button" onClick={startClock} className={`${primaryButtonStyle} min-h-14 w-full text-[22px]`} data-testid="active-clock-start">
            <HiPlay className="h-7 w-7" aria-hidden="true" />
            {t('training.activeTime.start', 'Start the clock')}
          </button>
        </div>
      </RunShell>
    );
  }

  // --- Running / paused / waiting for the first harjoite (pictures 16-18).
  const stats = activeStats(live, now);
  const paused = isPaused(live);
  const waiting = paused && live.pauses.length === 1 && live.pauses[0].from === live.startedAt;
  const planned = (live.plannedMinutes ?? length) * 60_000;
  const endAt = live.startedAt + planned;
  const left = Math.max(0, endAt - now);
  const pct = waiting ? null : stats.pct;
  return (
    <>
      <RunShell label={title} testId="active-clock" covered={stopAsk} fixed>
        <div className="flex flex-shrink-0 flex-col gap-1.5 px-4 pt-3">
          <div className="relative h-1.5 overflow-hidden rounded-full bg-white/10" role="presentation">
            <span
              className="absolute inset-y-0 left-0 rounded-full bg-action"
              style={{
                width: `${Math.min(100, Math.max(2, ((now - live.startedAt) / planned) * 100))}%`,
              }}
            />
          </div>
          <div className="flex items-baseline justify-between gap-3 text-[12px] font-bold uppercase tracking-[0.14em]">
            <span className="text-ink">{t('training.activeTime.title', 'Active time')}</span>
            <span className="text-right text-ink-3">
              {t('training.activeTime.span', 'Practice {{from}}–{{to}}', {
                from: clockOf(live.startedAt),
                to: clockOf(endAt),
              })}
            </span>
          </div>
        </div>
        <div
          // Safe centring: on a very short screen (big text, zoom) the figures scroll instead of being cut at the top.
          className="flex min-h-0 flex-1 flex-col items-center justify-center-safe gap-2 overflow-y-auto px-4"
          data-testid="active-clock-live"
          data-state={waiting ? 'waiting' : paused ? 'paused' : 'running'}
        >
          <span className="text-center text-[13px] font-bold uppercase tracking-[0.14em] text-ink-3">
            {t('training.activeTime.ofTime', 'of the time drills running')}
          </span>
          <span
            className={`font-display font-extrabold leading-none tabular-nums ${waiting ? 'text-ink-3' : pctColor(pct, target)}`}
            style={{ fontSize: 'min(150px, 38vw, 15dvh)' }}
            data-testid="active-clock-pct"
          >
            {pct === null ? '– %' : `${pct} %`}
          </span>
          <div className="w-full px-2">
            <TargetBar pct={pct} h="h-3.5" target={target} />
            {target && (
              <div className="relative mt-2 h-4 text-[13px] font-semibold text-ink-3">
                <span className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${ACTIVE_TARGET_PCT}%` }}>
                  {t('training.activeTime.targetLower', 'target {{pct}} %', {
                    pct: ACTIVE_TARGET_PCT,
                  })}
                </span>
              </div>
            )}
          </div>
          <div className="mt-3 grid w-full grid-cols-3 gap-2">
            {[
              [mmss(stats.totalMs), t('training.activeTime.elapsed', 'Elapsed')],
              [mmss(stats.activeMs), t('training.activeTime.running', 'Running')],
              [mmss(stats.pausedMs), t('training.activeTime.breaks', 'Breaks')],
            ].map(([v, l]) => (
              <div key={l} className="flex min-w-0 flex-col items-center rounded-[14px] border border-white/10 bg-surface/80 px-1 py-2.5">
                <span className="font-display text-[26px] font-extrabold tabular-nums text-ink">{v}</span>
                <span className="text-center text-[13px] leading-tight text-ink-2">{l}</span>
              </div>
            ))}
          </div>
          <span className="mt-1 text-center text-[13px] text-ink-3" data-testid="active-clock-left">
            {waiting
              ? t('training.activeTime.waiting', 'The clock is running. Press when the practice begins.')
              : t('training.activeTime.left', '{{left}} left · ends {{end}}', {
                  left: mmss(left),
                  end: clockOf(endAt),
                })}
          </span>
        </div>
        <div className="flex flex-shrink-0 flex-col gap-2 px-4 pt-2 pb-4">
          {paused && !waiting && since !== null && (
            <span className="flex items-center justify-center gap-2 text-[15px] font-bold text-sky-300" data-testid="active-clock-paused">
              <span className="h-2 w-2 rounded-full bg-sky-400" aria-hidden="true" />
              {t('training.activeTime.pillPaused', 'Paused {{time}}', {
                time: mmss(now - since),
              })}
            </span>
          )}
          <button
            type="button"
            onClick={() => setLive(paused ? resumeActive(live, Date.now()) : pauseActive(live, Date.now()))}
            aria-pressed={paused}
            className={`${primaryButtonStyle} min-h-[96px] w-full flex-col gap-1.5 rounded-[28px] px-4 py-3`}
            data-testid="active-clock-toggle"
          >
            <span className={`flex items-center gap-3 font-display font-extrabold leading-none ${waiting ? 'text-[28px]' : 'text-[38px]'}`}>
              {paused ? (
                <HiPlay className={`${waiting ? 'h-8 w-8' : 'h-10 w-10'} flex-shrink-0`} aria-hidden="true" />
              ) : (
                <HiPause className="h-10 w-10 flex-shrink-0" aria-hidden="true" />
              )}
              <span className="min-w-0 break-words text-center">
                {waiting
                  ? t('training.activeTime.begin', 'Start the practice')
                  : paused
                    ? t('training.activeTime.resume', 'Continue')
                    : t('training.activeTime.pause', 'Pause')}
              </span>
            </span>
            <span className="text-center text-[14px] font-semibold opacity-80">
              {waiting
                ? t('training.activeTime.beginHint', 'Press when the first real drill starts')
                : paused
                  ? t('training.activeTime.resumeHint', 'Press when the drill goes on')
                  : t('training.activeTime.pauseHint', 'Press when the practice stops')}
            </span>
          </button>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setStopAsk(true)}
              aria-label={t('training.activeTime.stop', 'Stop')}
              className={`${ROUND} border-2 border-loss/70 bg-loss/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action`}
              data-testid="active-clock-stop"
            >
              <span className="block h-3.5 w-3.5 rounded-[3px] bg-loss" aria-hidden="true" />
            </button>
            <span className="flex-1 text-[13px] leading-snug text-ink-3">
              {t('training.activeTime.stopHint', 'The Stop button ends the measurement and shows the summary.')}
            </span>
          </div>
        </div>
      </RunShell>
      <ConfirmationModal
        isOpen={stopAsk}
        title={t('training.activeTime.stopTitle', 'Stop the measurement?')}
        message={t('training.activeTime.stopBody', 'The clock stops and you see the summary.')}
        confirmLabel={t('training.activeTime.stop', 'Stop')}
        cancelLabel={t('training.activeTime.resume', 'Continue')}
        variant="danger"
        onConfirm={() => void finish()}
        onCancel={() => setStopAsk(false)}
        hardwareBack
      />
    </>
  );
}
