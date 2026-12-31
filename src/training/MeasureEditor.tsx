'use client';

import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { HiArrowUturnLeft, HiLockClosed, HiMinus, HiPlus } from 'react-icons/hi2';
import TrainingModal from './TrainingModal';
import BodyLayer from './BodyLayer';
import ConfirmationModal from '@/components/ConfirmationModal';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useHardwareBackSubLevel, useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { useToast } from '@/contexts/ToastProvider';
import {
  Z_LAYER,
  modalStickyBarStyle,
  primaryButtonStyle,
  secondaryButtonStyle,
  linkStyle,
  segmentFixedStyle,
  segmentFixedSelectedStyle,
  segmentTrackStyle,
  stepperWellStyle,
  stepperButtonStyle,
} from '@/styles/modalStyles';
import { ACTIVE_TARGET_PCT, activeStats, showsActiveTarget, type ActiveTimeRecord } from './activeTime';
import {
  MINUTE_MS,
  addPauseAt,
  addPauseFrom,
  canStep,
  clockText,
  changeText,
  clockToMs,
  draftChanged,
  draftFromOriginal,
  draftFromRecord,
  draftStats,
  durationText,
  endEditable,
  isLockedPause,
  lengthBounds,
  livePauses,
  moveSeam,
  timelineScale,
  originalPct,
  parseClock,
  parseDuration,
  pauseLabel,
  recordFromDraft,
  restorePause,
  seamLength,
  seamValue,
  setSeam,
  setSeamLength,
  snapStep,
  stepSeam,
  typedBounds,
  type EditPause,
  type MeasureDraft,
  type Seam,
  type TimelineGap,
} from './measureEdit';

/**
 * "Muokkaa mittausta" (owner 2026-12-18, mock D): the measurement as a
 * vertical timeline (top = the start) that fills the free height whatever
 * the session's length (T38: timelineScale - each seam's handle and each
 * label kept clear of the next, time even in between). Green = running, blue
 * = a pause. Every pause has two seams - its start (handle on the left of the
 * bar) and its end (on the right) - so even a short pause has two separate
 * 44 px targets on a 360 px phone. A selected seam moves with −/+ (30 s), a
 * typed hh.mm(.ss), or a drag (snaps to 30 s); the live % stays in the bottom
 * bar. Clock times read plainly as hh.mm.ss, full size (verifier r35: smaller
 * seconds looked like a stopwatch's hundredths); the bar leads with amounts of
 * time. Logic in measureEdit.ts.
 */

type T = TFunction;
type Sel = { kind: 'seam'; seam: Seam } | { kind: 'removed'; key: string } | { kind: 'active'; at: number } | null;

/** The scale before the free height is measured (and the old fixed scale). */
const PX_PER_MIN = 13;
const BAR_L = 58;
const BAR_W = 56;
const HANDLE = 44;
const LABEL_L = BAR_L + BAR_W + 40;
const TOP = 10;
/** Room under the end for its labels ("Treenin loppu", "Ei mukana mittauksessa"). */
const BOTTOM = 40;
/** A side label's line (12 px text, tight leading) plus 2 px. */
const LABEL_GAP = 17;
/** The 5-minute marks' steps (min): the first at least TICK_MIN_PX apart. */
const TICK_STEPS = [1, 2, 5, 10, 15, 30, 60];
const TICK_MIN_PX = 28;

const sameSeam = (a: Seam, b: Seam) => a.edge === b.edge && (a.edge === 'end' || (b.edge !== 'end' && a.key === b.key));

/** A clock time as plain hh.mm.ss (18.33.40): full size, one colour - not a stopwatch's hundredths. */
export function ClockTime({ ms }: { ms: number }) {
  return <span className="tabular-nums">{clockText(ms)}</span>;
}

/** A pause's name in the bar ("Rastit, vaihto 2") and its short form on the timeline ("vaihto 2"). */
function pauseNames(t: T, record: ActiveTimeRecord, p: EditPause): { title: string; short: string } {
  const l = pauseLabel(record, p);
  // A planned break is a plan block: its own name ("Juomatauko"), locked.
  if (l.kind === 'break') {
    const name = l.blockName ?? t('training.run.break', 'Break');
    return { title: name, short: name };
  }
  // Owner 2026-12-19: there are only pauses - every other one is "Tauko", with the drill it fell in
  // for orientation ("Tauko · Rastit 1": a rasti set by its name alone, not its rounds).
  const name = l.rasti ? (l.blockName ?? '').split(' · ')[0] : l.blockName;
  return {
    title: name ? t('training.measureEdit.pauseIn', 'Break · {{name}}', { name }) : t('training.measureEdit.pause', 'Break'),
    short: t('training.measureEdit.shortPause', 'break'),
  };
}

export interface MeasureEditorProps {
  record: ActiveTimeRecord;
  /** Saves the edited record; resolves false when the save failed (the editor stays open). */
  onSave: (record: ActiveTimeRecord) => Promise<boolean>;
  onClose: () => void;
}

export default function MeasureEditor({ record, onSave, onClose }: MeasureEditorProps) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const [draft, setDraft] = useState<MeasureDraft>(() => draftFromRecord(record));
  const [sel, setSel] = useState<Sel>(null);
  const [typing, setTyping] = useState<'length' | 'clock' | null>(null);
  const [typed, setTyped] = useState('');
  const [hint, setHint] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  /** The draft a drag started from: the scale stays put under the finger while it moves (T38). */
  const [dragBase, setDragBase] = useState<MeasureDraft | null>(null);
  /** The free height the timeline fills (px; 0 before it is measured). */
  const [room, setRoom] = useState(0);
  const [cancelAsk, setCancelAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ seam: Seam; base: MeasureDraft; startY: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  /** Escape in the time field cancels: the blur that follows must not commit. */
  const skipBlur = useRef(false);

  const target = showsActiveTarget(record.ageGroup);
  const startPct = activeStats(record, record.endedAt).pct ?? 0;
  const origPct = originalPct(record);
  const stats = draftStats(draft);
  const pct = stats.pct ?? 0;
  const changed = draftChanged(record, draft);
  const canReset = changed || !!record.original;
  const byKey = useMemo(() => new Map(draft.pauses.map((p) => [p.key, p])), [draft.pauses]);

  /** Something was selected: the timeline's length is settled (see the measuring below). */
  const touchedRef = useRef(false);
  const select = (next: Sel) => {
    touchedRef.current = true;
    setSel(next);
    setTyping(null);
    setHint(null);
  };
  const requestClose = useCallback(() => {
    if (busy) return;
    if (changed) setCancelAsk(true);
    else onClose();
  }, [busy, changed, onClose]);
  useEscapeToClose(!cancelAsk && typing === null, requestClose);
  useModalHardwareBack(true, () => {
    if (changed) {
      setCancelAsk(true);
      return true;
    }
    onClose();
  });
  // Unsaved changes: back asks first (the editor's own entry only ever closes a clean editor).
  useHardwareBackSubLevel(changed && !cancelAsk, () => setCancelAsk(true));

  const save = async () => {
    if (!changed || busy) return;
    setBusy(true);
    const ok = await onSave(recordFromDraft(record, draft));
    setBusy(false);
    if (ok) onClose();
    else showToast(t('training.activeTime.saveFailed', 'Could not save the measurement. Try again.'), 'error');
  };

  // A seam of a pause just shrunk to 0 shows as "removed" (Palauta).
  const effective: Sel = sel?.kind === 'seam' && sel.seam.edge !== 'end' && byKey.get(sel.seam.key)?.removed ? { kind: 'removed', key: sel.seam.key } : sel;
  const selSeam = effective?.kind === 'seam' ? effective.seam : null;
  const selPauseKey = effective?.kind === 'seam' && effective.seam.edge !== 'end' ? effective.seam.key : effective?.kind === 'removed' ? effective.key : null;

  // --- The timeline geometry (T38): the whole time fills the free height; each seam's handle and each
  // side label stays clear of the next one (timelineScale). While a drag moves, the scale of the draft
  // it started from stays, so the seam stays under the finger.
  const marks = useMemo(
    () => (record.blocks ?? []).filter((m, i, all) => m.kind !== 'rasti' || all.findIndex((x) => x.kind === 'rasti' && (x.section ?? x.name) === (m.section ?? m.name)) === i),
    [record.blocks],
  );
  const geo = dragBase ?? draft;
  const scale = useMemo(() => {
    const gaps: TimelineGap[] = [];
    const keepApart = (times: number[], px: number) => {
      const sorted = [...times].sort((a, b) => a - b);
      for (let i = 1; i < sorted.length; i++) gaps.push({ a: sorted[i - 1], b: sorted[i], px });
    };
    const open = livePauses(geo).filter((p) => !isLockedPause(p));
    // The handles: a pause's start on the left of the bar, its end (and the measurement's end) on the right.
    keepApart(open.map((p) => p.from), HANDLE);
    keepApart([...open.map((p) => p.to), ...(endEditable(geo) ? [geo.endedAt] : [])], HANDLE);
    // The side labels: the drills' starts, the pauses (at their middle) and a locked end.
    keepApart(
      [...marks.map((m) => m.at), ...open.map((p) => (p.from + p.to) / 2), ...(endEditable(geo) ? [] : [geo.endedAt])],
      LABEL_GAP,
    );
    return timelineScale(geo.startedAt, geo.endMax, room > 0 ? Math.max(1, room - TOP - BOTTOM) : 0, gaps, 2, PX_PER_MIN);
  }, [geo, marks, room]);
  const H = scale.height;
  const y = (ms: number) => TOP + scale.y(ms);
  /** The pointer's time (epoch ms, unsnapped). */
  const msAt = (clientY: number) => {
    const top = boxRef.current?.getBoundingClientRect().top ?? 0;
    return scale.ms(clientY - top - TOP);
  };
  const tickStep = (TICK_STEPS.find((m) => m * scale.pxPerMin >= TICK_MIN_PX) ?? 60) * MINUTE_MS;
  const ticks: number[] = [];
  for (let m = Math.ceil(draft.startedAt / tickStep) * tickStep; m <= draft.endMax; m += tickStep) {
    // A mark too close to the one before (a kept gap squeezed the time) is left out.
    if (ticks.length === 0 || y(m) - y(ticks[ticks.length - 1]) >= 16) ticks.push(m);
  }

  // The side labels (drill names, pause names, the locked end) pushed apart so none overlaps.
  const live = livePauses(draft);
  const side: { key: string; y: number; node: React.ReactNode }[] = [
    ...marks.map((m) => ({
      key: `m${m.at}-${m.blockIndex}`,
      y: y(m.at),
      node: (
        <span className="flex min-w-0 items-center gap-1 font-bold text-ink-2">
          {m.kind === 'break' && <HiLockClosed className="h-[12px] w-[12px] flex-shrink-0" aria-hidden="true" />}
          <span className="truncate">{m.kind === 'rasti' ? t('training.rasti.runTitle', 'Stations') : m.name}</span>
        </span>
      ),
    })),
    ...live
      .filter((p) => !isLockedPause(p))
      .map((p) => ({
        key: `l${p.key}`,
        y: Math.max(y(p.from) + (y(p.to) - y(p.from)) / 2 - 8, y(p.from)),
        node: (
          <span className={`truncate ${selPauseKey === p.key ? 'font-bold text-amber-300' : 'text-sky-300'}`}>
            {pauseNames(t, record, p).short} · {durationText(p.to - p.from)}
          </span>
        ),
      })),
    // The run's end (locked) and the clock's cut-off: labels like the others, so they never overlap them (T38).
    ...(endEditable(draft)
      ? []
      : [
          {
            key: 'end',
            y: y(draft.endedAt) + 4,
            node: (
              <span className="flex min-w-0 items-center gap-1 text-ink-3" data-testid="seam-end-locked">
                <HiLockClosed className="h-[12px] w-[12px] flex-shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {t('training.measureEdit.runEnd', 'Practice end')} {clockText(draft.endedAt, false)}
                </span>
              </span>
            ),
          },
        ]),
    ...(draft.endedAt < draft.endMax
      ? [{ key: 'cut', y: y(draft.endedAt) + 22, node: <span className="truncate text-ink-3">{t('training.measureEdit.notCounted', 'Not in the measurement')}</span> }]
      : []),
  ].sort((a, b) => a.y - b.y);
  let lastY = -Infinity;
  for (const s of side) {
    s.y = Math.max(s.y, lastY + LABEL_GAP);
    lastY = s.y;
  }
  const boxH = Math.max(room, H + TOP + BOTTOM, lastY + LABEL_GAP + 8);

  // The free height (T38): the scroll body's height less everything in it but the timeline.
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    let scroller: HTMLElement | null = box.parentElement;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    const inner = scroller?.firstElementChild as HTMLElement | null | undefined;
    if (!scroller || !inner) return;
    const body = scroller;
    let seenView = '';
    const measure = () => {
      const other = inner.offsetHeight - box.offsetHeight;
      const view = `${window.innerWidth}x${window.innerHeight}`;
      // From the first tap the timeline keeps its length (owner's final review 2026-12-30): the bar
      // below changes height with the selection and the reset link comes and goes under the timeline -
      // the body scrolls for them, and nothing on the timeline moves under the finger. Only a new
      // screen size fits it again (not the keyboard's, while a time is typed).
      if (touchedRef.current && (view === seenView || document.activeElement instanceof HTMLInputElement)) return;
      seenView = view;
      setRoom(Math.max(0, Math.floor(body.clientHeight - other)));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(body);
    ro.observe(inner);
    return () => ro.disconnect();
  }, []);

  // B4 (verifier r35): the selected seam stays in view above the bar (large text: the bar is tall).
  const selValue = selSeam ? seamValue(draft, selSeam) : null;
  const selKey = selSeam ? (selSeam.edge === 'end' ? 'end' : `${selSeam.key}-${selSeam.edge}`) : null;
  const selY = selValue === null ? null : TOP + scale.y(selValue);
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box || selY === null || dragging) return;
    let scroller: HTMLElement | null = box.parentElement;
    while (scroller && !(scroller.scrollHeight > scroller.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
    if (!scroller) return;
    const view = scroller.getBoundingClientRect();
    const at = box.getBoundingClientRect().top + selY;
    const margin = Math.min(64, view.height / 3);
    if (at < view.top + margin) scroller.scrollBy?.({ top: -(view.top + margin - at) });
    else if (at > view.bottom - margin) scroller.scrollBy?.({ top: at - (view.bottom - margin) });
  }, [selKey, selY, dragging]);

  // --- Seams: tap selects, a drag from the handle moves (30 s snap).
  const startDrag = (seam: Seam) => (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = { seam, base: draft, startY: e.clientY, moved: false };
  };
  const onDragMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const dr = dragRef.current;
    if (!dr) return;
    if (!dr.moved && Math.abs(e.clientY - dr.startY) < 4) return;
    if (!dr.moved) {
      dr.moved = true;
      setDragging(true);
      setDragBase(dr.base);
      select({ kind: 'seam', seam: dr.seam });
    }
    setDraft(moveSeam(dr.base, dr.seam, snapStep(msAt(e.clientY))));
  };
  const endDrag = () => {
    const dr = dragRef.current;
    dragRef.current = null;
    if (dr?.moved) {
      suppressClick.current = true;
      setDragging(false);
      setDragBase(null);
    }
  };

  const seamLabel = (seam: Seam) =>
    seam.edge === 'from'
      ? t('training.measureEdit.pauseStarted', 'Break started at')
      : seam.edge === 'to'
        ? t('training.measureEdit.pauseEnded', 'Break ended at')
        : t('training.measureEdit.measureEnded', 'Measurement ended at');

  const seamNodes = (seam: Seam, ms: number, title: string) => {
    const selected = !!selSeam && sameSeam(selSeam, seam);
    const right = seam.edge !== 'from';
    const id = seam.edge === 'end' ? 'end' : `${seam.key}-${seam.edge}`;
    return (
      <React.Fragment key={id}>
        <span
          className={`pointer-events-none absolute h-[2px] ${selected ? 'bg-amber-400' : 'bg-white/70'}`}
          style={selected ? { top: y(ms) - 1, left: BAR_L - 10, right: 8 } : { top: y(ms) - 1, left: BAR_L - 6, width: BAR_W + 12 }}
        />
        <button
          type="button"
          aria-label={`${seamLabel(seam)} ${clockText(ms)}${title ? `, ${title}` : ''}`}
          aria-pressed={selected}
          onPointerDown={startDrag(seam)}
          onPointerMove={onDragMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onClick={() => {
            if (suppressClick.current) {
              suppressClick.current = false;
              return;
            }
            select({ kind: 'seam', seam });
          }}
          className="absolute flex -translate-y-1/2 touch-none items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
          style={{ top: y(ms), left: right ? BAR_L + BAR_W - 8 : BAR_L - HANDLE + 8, width: HANDLE, height: HANDLE }}
          data-testid={`seam-${seam.edge}`}
          data-seam={id}
        >
          {/* Final review S13: the handle's ring in px like the bar and the clock labels beside it; in rem it
              grew with large text over the labels ("18.1(", "18.50"). The 44 px touch target is unchanged. */}
          <span
            className={`block rounded-full border-2 ${selected ? 'h-[24px] w-[24px] border-amber-300 bg-amber-400 shadow-[0_0_0_6px_rgb(251_191_36/0.25)]' : 'h-[16px] w-[16px] border-white bg-carbon'}`}
          />
        </button>
        {selected && (
          <span
            className="pointer-events-none absolute -translate-y-1/2 rounded-[8px] bg-amber-400 px-2 py-0.5 font-display text-[16px] font-extrabold text-carbon shadow-lg"
            style={{ top: y(ms), right: 8 }}
            data-testid="seam-bubble"
          >
            <ClockTime ms={ms} />
          </span>
        )}
      </React.Fragment>
    );
  };

  // --- The control bar (pinned above Peruuta / Tallenna).
  /** A typed length (the main way: amounts of time) or clock time (secondary). */
  const commitTyped = (seam: Seam) => {
    const mode = typing;
    if (!mode) return;
    const b = typedBounds(draft, seam);
    const lb = lengthBounds(draft, seam);
    let res: { draft: MeasureDraft; clamped: boolean } | null = null;
    if (mode === 'length') {
      const len = parseDuration(typed);
      if (len !== null) res = setSeamLength(draft, seam, len);
    } else {
      const parsed = parseClock(typed);
      const v = seamValue(draft, seam);
      if (parsed && v !== null) res = setSeam(draft, seam, clockToMs(parsed.h, parsed.m, v, parsed.s));
    }
    if (!res) {
      setHint(
        mode === 'length'
          ? t('training.measureEdit.lengthFormat', 'Type the length as m:ss or minutes, e.g. 1:40 or 2')
          : t('training.measureEdit.format', 'Type the time as hh.mm or hh.mm.ss'),
      );
      return;
    }
    setDraft(res.draft);
    setTyping(null);
    if (!res.clamped) setHint(null);
    else if (mode === 'length' && lb)
      setHint(
        seam.edge === 'end'
          ? t('training.measureEdit.measureLengthLimits', 'The measurement can be {{min}}–{{max}} long', { min: durationText(lb.min), max: durationText(lb.max) })
          : t('training.measureEdit.lengthLimits', 'The break can be {{min}}–{{max}} long', { min: durationText(lb.min), max: durationText(lb.max) }),
      );
    else if (b) setHint(t('training.measureEdit.limits', 'The time can be {{min}}–{{max}}', { min: clockText(b.min), max: clockText(b.max) }));
  };
  const typeField = (seam: Seam, label: string, mode: 'length' | 'clock', big: boolean) => (
    <input
      type="text"
      inputMode="decimal"
      autoFocus
      value={typed}
      onChange={(e) => setTyped(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commitTyped(seam);
        if (e.key === 'Escape') {
          e.stopPropagation();
          skipBlur.current = true;
          setTyping(null);
          setHint(null);
        }
      }}
      onBlur={() => {
        if (skipBlur.current) skipBlur.current = false;
        else commitTyped(seam);
      }}
      maxLength={8}
      placeholder={mode === 'length' ? 'm:ss' : t('training.measureEdit.clockPlaceholder', 'hh.mm.ss')}
      aria-label={label}
      className={`rounded-[10px] border-2 border-amber-400 bg-carbon px-1 text-center font-display font-bold tabular-nums text-ink ${big ? 'h-11 w-[104px] text-[22px]' : 'h-9 w-[100px] text-[16px]'}`}
      data-testid={mode === 'length' ? 'seam-length-input' : 'seam-input'}
    />
  );
  let bar: React.ReactNode;
  if (effective?.kind === 'removed') {
    const p = byKey.get(effective.key);
    const restorable = !!restorePause(draft, effective.key);
    bar = (
      <div className="flex items-center justify-between gap-2" data-testid="seam-removed">
        <span className="min-w-0 text-[15px] leading-snug text-ink-2">
          <b className="block truncate text-ink">{p ? pauseNames(t, record, p).title : ''}</b>
          {restorable ? t('training.measureEdit.removed', 'Break removed') : t('training.measureEdit.noRoom', 'No room left for it here')}
        </span>
        <button
          type="button"
          disabled={!restorable}
          className={`${secondaryButtonStyle} min-h-11 flex-shrink-0`}
          onClick={() => {
            const next = restorePause(draft, effective.key);
            if (next) {
              setDraft(next);
              select({ kind: 'seam', seam: { key: effective.key, edge: 'to' } });
            }
          }}
          data-testid="seam-restore"
        >
          <HiArrowUturnLeft className="h-5 w-5" aria-hidden="true" />
          {t('training.measureEdit.restore', 'Restore')}
        </button>
      </div>
    );
  } else if (selSeam) {
    // Owner 2026-12-19: the bar speaks in amounts of time ("Tauko 4:10 → 1:40", "Muutos: −2:30");
    // the clock time is a small reference under it.
    const v = seamValue(draft, selSeam) ?? 0;
    const len = seamLength(draft, selSeam) ?? { now: 0, base: 0 };
    const p = selSeam.edge !== 'end' ? byKey.get(selSeam.key) : undefined;
    const isEnd = selSeam.edge === 'end';
    const label = seamLabel(selSeam);
    const what = isEnd ? t('training.measureEdit.measurement', 'Measurement') : t('training.measureEdit.pause', 'Break');
    const lengthChanged = Math.round(len.now / 1000) !== Math.round(len.base / 1000);
    const lastPauseTo = livePauses(draft).reduce((a, x) => Math.max(a, x.to), draft.startedAt);
    const endStuck = isEnd && !canStep(draft, selSeam, -1) && lastPauseTo > draft.startedAt && lastPauseTo >= draft.endedAt;
    const lengthLabel = t('training.measureEdit.lengthLabel', '{{what}} {{time}}. Type the length.', { what, time: durationText(len.now) });
    bar = (
      <div className="flex flex-col gap-1" data-testid="seam-controls">
        {p && (
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-[15px] font-bold text-ink" data-testid="seam-title">
              {pauseNames(t, record, p).title}
            </span>
            <div className={`${segmentTrackStyle} flex-shrink-0`} role="group" aria-label={t('training.measureEdit.chooseSeam', 'Choose the line')}>
              {(['from', 'to'] as const).map((edge) => (
                <button
                  key={edge}
                  type="button"
                  aria-pressed={selSeam.edge === edge}
                  onClick={() => select({ kind: 'seam', seam: { key: p.key, edge } })}
                  className={`${selSeam.edge === edge ? segmentFixedSelectedStyle : segmentFixedStyle} px-[10px]!`}
                  data-testid={`seam-pick-${edge}`}
                >
                  {edge === 'from' ? t('training.measureEdit.start', 'Start') : t('training.measureEdit.end', 'End')}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="flex items-center gap-2">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 font-display text-[22px] font-extrabold leading-tight text-ink" data-testid="seam-length-line">
              <span className="text-[17px] font-bold text-ink-2">{what}</span>{' '}
              {/* "4:10 → 1:40" stays on one line; only the label may wrap above it (130 % text, 360 px). */}
              <span className="inline-flex items-baseline gap-x-1.5 whitespace-nowrap">
                {lengthChanged && p?.kind !== 'added' && (
                  <>
                    <span className="tabular-nums text-ink-3">
                      {durationText(len.base)} <span aria-hidden="true">→</span>
                    </span>{' '}
                  </>
                )}
                {typing === 'length' ? (
                  typeField(selSeam, lengthLabel, 'length', true)
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setTyped(durationText(len.now));
                      setTyping('length');
                      setHint(null);
                    }}
                    className="rounded-[8px] px-1 tabular-nums text-amber-300 underline decoration-dotted underline-offset-4"
                    aria-label={lengthLabel}
                    data-testid="seam-length"
                  >
                    {durationText(len.now)}
                  </button>
                )}
              </span>
            </span>
            {lengthChanged && (
              <span className="text-[14px] font-semibold tabular-nums text-amber-300" data-testid="seam-change">
                {t('training.measureEdit.change', 'Change: {{change}}', { change: changeText(len.now - len.base) })}
              </span>
            )}
          </span>
          <div className={stepperWellStyle}>
            <button
              type="button"
              className={stepperButtonStyle}
              aria-label={t('training.measureEdit.earlier', '30 seconds earlier')}
              disabled={!canStep(draft, selSeam, -1)}
              onClick={() => {
                setDraft(stepSeam(draft, selSeam, -1));
                setHint(null);
              }}
              data-testid="seam-minus"
            >
              <HiMinus className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              className={stepperButtonStyle}
              aria-label={t('training.measureEdit.later', '30 seconds later')}
              disabled={!canStep(draft, selSeam, 1)}
              onClick={() => {
                setDraft(stepSeam(draft, selSeam, 1));
                setHint(null);
              }}
              data-testid="seam-plus"
            >
              <HiPlus className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>
        <span className="flex min-h-8 flex-wrap items-center gap-x-1.5 text-[13px] text-ink-3" data-testid="seam-clock">
          {label}{' '}
          {typing === 'clock' ? (
            typeField(selSeam, label, 'clock', false)
          ) : (
            <button
              type="button"
              onClick={() => {
                setTyped(clockText(v));
                setTyping('clock');
                setHint(null);
              }}
              className="min-h-8 rounded-[8px] px-1 tabular-nums underline decoration-dotted underline-offset-4"
              aria-label={t('training.measureEdit.typeTime', '{{label}} {{time}}. Type the time.', { label, time: clockText(v) })}
              data-testid="seam-time"
            >
              <ClockTime ms={v} />
            </button>
          )}
        </span>
        {(hint || endStuck) && (
          <p className="text-[13px] font-semibold leading-snug text-amber-300" role="status" data-testid="seam-hint">
            {hint ?? t('training.measureEdit.endInPause', 'The clock was stopped during a break. Shorten the last break first.')}
          </p>
        )}
      </div>
    );
  } else if (effective?.kind === 'active') {
    const from = addPauseFrom(draft, effective.at);
    bar = (
      <div className="flex items-center justify-between gap-2" data-testid="seam-active-bar">
        <span className="min-w-0 text-[14px] leading-snug text-ink-2">
          {t('training.measureEdit.runningAt', 'Running at {{time}}', { time: clockText(from ?? effective.at) })}
          <span className="block text-[12px] text-ink-3">{t('training.measureEdit.addHint', 'A 1 min break you can adjust')}</span>
        </span>
        <button
          type="button"
          className={`${secondaryButtonStyle} min-h-11 flex-shrink-0`}
          disabled={from === null}
          onClick={() => {
            const next = addPauseAt(draft, effective.at);
            if (!next) return;
            setDraft(next);
            select({ kind: 'seam', seam: { key: `a${next.added}`, edge: 'to' } });
          }}
          data-testid="seam-add"
        >
          <HiPlus className="h-5 w-5" aria-hidden="true" />
          {t('training.measureEdit.addHere', 'Add a break here')}
        </button>
      </div>
    );
  } else {
    bar = (
      <p className="text-[14px] leading-snug text-ink-3" data-testid="seam-help">
        {t('training.measureEdit.help', 'Tap a break or its line. You can also drag the line. Tap a green stretch to add a forgotten break.')}
      </p>
    );
  }

  const color = !target ? 'text-ink' : pct >= ACTIVE_TARGET_PCT ? 'text-win' : 'text-action';
  const footer = (
    <div className={modalStickyBarStyle}>
      <div className="mx-auto flex w-full max-w-[640px] flex-col gap-2">
        <div className="flex flex-col gap-1.5 rounded-[16px] border border-white/10 bg-surface px-3 py-2.5" data-testid="seam-bar">
          <div className="flex flex-wrap items-baseline gap-x-2 border-b border-hairline pb-1.5" data-testid="editor-live">
            <span className={`font-display text-[26px] font-extrabold leading-none tabular-nums ${color}`} data-testid="editor-pct">
              {pct} %
            </span>
            {pct !== startPct && (
              <span className="text-[14px] font-semibold text-amber-300" data-testid="editor-was">
                {t('training.measureEdit.wasPct', 'was {{pct}} %', { pct: startPct })}
              </span>
            )}
            <span className="ml-auto text-[13px] tabular-nums text-ink-3">
              {durationText(stats.activeMs)} / {durationText(stats.totalMs)}
            </span>
          </div>
          {bar}
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={requestClose} disabled={busy} className={`${secondaryButtonStyle} min-h-12 flex-1`} data-testid="editor-cancel">
            {t('common.cancel', 'Cancel')}
          </button>
          <button type="button" onClick={() => void save()} disabled={!changed || busy} className={`${primaryButtonStyle} min-h-12 flex-1`} data-testid="editor-save">
            {t('common.save', 'Save')}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <BodyLayer>
      <TrainingModal
        title={t('training.measureEdit.title', 'Edit the measurement')}
        onClose={requestClose}
        closeLabel={t('common.back', 'Back')}
        zClass={Z_LAYER.modalNested}
        testId="measure-editor"
        back
        covered={cancelAsk}
        footer={footer}
      >
        <div className="flex flex-col gap-3 pb-2">
          {record.source === 'clock' && (
            <p className="text-[13px] text-ink-3">
              {t('training.measureEdit.clockMeta', 'Clock without a plan · {{min}} min practice', {
                min: record.plannedMinutes ?? Math.round((draft.endMax - draft.startedAt) / MINUTE_MS),
              })}
            </p>
          )}
          {origPct !== null && (
            <p className="text-[13px] text-ink-3" data-testid="editor-original">
              {t('training.measureEdit.originalPct', 'Original measurement {{pct}} %', { pct: origPct })}
            </p>
          )}
          <div ref={boxRef} className="relative select-none" style={{ height: boxH }} data-testid="seam-timeline" data-px-per-min={Math.round(scale.pxPerMin * 10) / 10}>
            {ticks.map((tk) => (
              <span key={tk} className="absolute left-0 -translate-y-1/2 text-[12px] tabular-nums text-ink-3" style={{ top: y(tk) }} aria-hidden="true">
                {clockText(tk, false)}
              </span>
            ))}
            {/* Running: a tap offers "Lisää tauko tähän". */}
            <span
              className="absolute rounded-[6px] bg-win/70"
              style={{ top: TOP, left: BAR_L, width: BAR_W, height: Math.max(0, y(draft.endedAt) - TOP) }}
              onClick={(e) => select({ kind: 'active', at: msAt(e.clientY) })}
              data-testid="seam-running"
              aria-hidden="true"
            />
            {/* The clock's cut-off end: no longer measured. */}
            {draft.endedAt < draft.endMax && (
              <>
                <span
                  className="absolute rounded-[6px] border border-dashed border-white/20 bg-[repeating-linear-gradient(45deg,rgb(255_255_255/0.08)_0_6px,transparent_6px_12px)]"
                  style={{ top: y(draft.endedAt), left: BAR_L, width: BAR_W, height: y(draft.endMax) - y(draft.endedAt) }}
                  data-testid="seam-cut"
                  aria-hidden="true"
                />
              </>
            )}
            {draft.pauses.map((p) => {
              const names = pauseNames(t, record, p);
              if (p.removed) {
                return (
                  <button
                    key={p.key}
                    type="button"
                    aria-label={`${names.title}: ${t('training.measureEdit.removed', 'Break removed')}`}
                    className="absolute border-2 border-dashed border-sky-400/60"
                    style={{ top: y(p.base.from), left: BAR_L, width: BAR_W, height: Math.max(6, y(p.base.to) - y(p.base.from)) }}
                    onClick={() => select({ kind: 'removed', key: p.key })}
                    data-testid="seam-removed-pause"
                  />
                );
              }
              const locked = isLockedPause(p);
              const selected = selPauseKey === p.key;
              return (
                <button
                  key={p.key}
                  type="button"
                  disabled={locked}
                  aria-label={`${names.title}, ${clockText(p.from)}–${clockText(p.to)}${locked ? `. ${t('training.measureEdit.locked', 'A planned break, not editable')}` : ''}`}
                  className={`absolute ${locked ? 'bg-sky-400/40' : selected ? 'bg-sky-300' : 'bg-sky-400'} ${p.kind === 'added' ? 'outline outline-2 -outline-offset-2 outline-amber-400' : ''}`}
                  style={{ top: y(p.from), left: BAR_L, width: BAR_W, height: Math.max(4, y(Math.min(p.to, draft.endedAt)) - y(p.from)) }}
                  onClick={() => select({ kind: 'seam', seam: { key: p.key, edge: 'to' } })}
                  data-testid="seam-pause"
                  data-kind={p.kind}
                />
              );
            })}
            {side.map((s) => (
              <span
                key={s.key}
                className="pointer-events-none absolute flex min-w-0 text-[12px] leading-tight"
                // Only a label level with the selected seam's time bubble gives it room (the rest stay whole).
                style={{ top: s.y, left: LABEL_L, right: selY !== null && Math.abs(s.y + 7 - selY) < 24 ? 96 : 0 }}
                aria-hidden="true"
                data-testid="seam-label"
              >
                {s.node}
              </span>
            ))}
            {live
              .filter((p) => !isLockedPause(p))
              .flatMap((p) => {
                const title = pauseNames(t, record, p).title;
                return [seamNodes({ key: p.key, edge: 'from' }, p.from, title), seamNodes({ key: p.key, edge: 'to' }, p.to, title)];
              })}
            {endEditable(draft) && seamNodes({ edge: 'end' }, draft.endedAt, '')}
          </div>
          {canReset && (
            <button
              type="button"
              onClick={() => {
                setDraft(draftFromOriginal(record));
                select(null);
              }}
              className={`${linkStyle} inline-flex min-h-11 items-center gap-2 self-center px-3 text-[15px]`}
              data-testid="editor-reset"
            >
              <HiArrowUturnLeft className="h-4 w-4" aria-hidden="true" />
              {t('training.measureEdit.resetAll', 'Restore the original measurement')}
            </button>
          )}
        </div>
      </TrainingModal>
      <ConfirmationModal
        isOpen={cancelAsk}
        title={t('training.measureEdit.discardTitle', 'Discard the changes?')}
        message={t('training.measureEdit.discardBody', 'The measurement stays as it was.')}
        confirmLabel={t('training.measureEdit.discard', 'Discard')}
        cancelLabel={t('training.measureEdit.keepEditing', 'Keep editing')}
        variant="danger"
        onConfirm={() => {
          setCancelAsk(false);
          onClose();
        }}
        onCancel={() => setCancelAsk(false)}
        hardwareBack
      />
    </BodyLayer>
  );
}
