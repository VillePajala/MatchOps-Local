'use client';

import React from 'react';
import type { TFunction } from 'i18next';
import { HiOutlinePencilSquare, HiPause, HiPlay } from 'react-icons/hi2';
import { MdSkipNext } from 'react-icons/md';
import { secondaryButtonStyle } from '@/styles/modalStyles';
import { formatSeconds } from './practiceCard';
import {
  ACTIVE_TARGET_PCT,
  activeBlockRows,
  activeStats,
  openPauseKind,
  pauseSplit,
  showsActiveTarget,
  waitingSince,
  type ActiveTimeRecord,
  type LiveActiveTime,
} from './activeTime';
import { originalPct, pauseKindOf } from './measureEdit';

/**
 * The shared pieces of Aktiivinen aika (owner-approved mock 2026-12-17/18,
 * pictures 04-21): the target bar, the chip and the pause toggle of the run
 * views, and the result card of a practice's summary and of a held practice.
 * Green = at or over the target, orange = under it; without a target (U13+)
 * the bar is neutral.
 */

type T = TFunction;

const mmss = (ms: number) => formatSeconds(Math.round(ms / 1000));
const wholeMinutes = (ms: number) => Math.round(ms / 60_000);

export const pctColor = (pct: number | null, target: boolean) => (!target || pct === null ? 'text-ink' : pct >= ACTIVE_TARGET_PCT ? 'text-win' : 'text-action');

/** The Palloliitto sentence (U12 and younger, and no age group). */
export const palloliittoLine = (t: T) =>
  t(
    'training.activeTime.palloliitto',
    'Finnish FA recommendation: players active at least 80 % of the practice time (Coaching guidelines 2023)',
  );

export function TargetBar({ pct, h = 'h-3', target = true, testId }: { pct: number | null; h?: string; target?: boolean; testId?: string }) {
  const p = Math.max(0, Math.min(100, pct ?? 0));
  return (
    <div className={`relative ${h} w-full rounded-full bg-white/10`} data-testid={testId} role="presentation">
      <span
        className={`absolute inset-y-0 left-0 rounded-full ${!target ? 'bg-ink-2' : p >= ACTIVE_TARGET_PCT ? 'bg-win' : 'bg-action'}`}
        style={{ width: `${p}%` }}
      />
      {target && <span className="absolute -top-1.5 -bottom-1.5 w-[2px] bg-ink" style={{ left: `${ACTIVE_TARGET_PCT}%` }} />}
    </div>
  );
}

/**
 * The status line ("mittausrivi", r36 T32 variant A): ONE line in the same place in every run view,
 * right above the bottom controls. Left: the state of the open pause and how long it has waited
 * ("● Tauolla 0:42", "● Vaihto 0:40", "● Juomatauko · loppuu itsestään"); right: "Aktiivinen aika
 * 89 %". It follows the open PAUSE, not the block (Jatka inside a break: "Käynnissä"). A pause that
 * waits for the coach turns orange at 3 min and keeps its word ("● Vaihto · yhä tauolla 3:30").
 */
export function MeasureLine({
  t,
  live,
  now,
  target,
  overdue,
  breakName,
  showPct = true,
}: {
  t: T;
  live: LiveActiveTime;
  now: number;
  target: boolean;
  overdue: boolean;
  /** The plan break's own name ("Juomatauko"). */
  breakName?: string;
  /** The stand-alone clock shows its % big already: the line leaves it out. */
  showPct?: boolean;
}) {
  const kind = openPauseKind(live);
  const since = waitingSince(live);
  const time = formatSeconds(since === null ? 0 : Math.max(0, Math.floor((now - since) / 1000)));
  const pct = activeStats(live, now).pct;
  const late = overdue && kind !== null && kind !== 'break';
  let text: string;
  switch (kind) {
    case null:
      text = t('training.activeTime.running', 'Running');
      break;
    case 'break':
      text = t('training.activeTime.status.break', '{{name}} · ends by itself', { name: breakName || t('training.run.break', 'Break') });
      break;
    case 'rastiStart':
      text = late ? t('training.activeTime.status.rastiStartLate', 'Forming groups · still paused {{time}}', { time }) : t('training.activeTime.status.rastiStart', 'Forming groups {{time}}', { time });
      break;
    case 'rastiChange':
      text = late ? t('training.activeTime.status.changeLate', 'Change · still paused {{time}}', { time }) : t('training.activeTime.status.change', 'Change {{time}}', { time });
      break;
    case 'wait':
      text = late ? t('training.activeTime.status.waitLate', 'Still waiting to start {{time}}', { time }) : t('training.activeTime.status.wait', 'Waiting to start {{time}}', { time });
      break;
    default:
      text = late ? t('training.activeTime.status.coachLate', 'Still paused {{time}}', { time }) : t('training.activeTime.pillPaused', 'Paused {{time}}', { time });
  }
  const dot = kind === null ? (!target || pct === null ? 'bg-ink-2' : pct >= ACTIVE_TARGET_PCT ? 'bg-win' : 'bg-action') : late ? 'bg-action' : 'bg-sky-400';
  const tone = kind === null ? 'border-white/10 bg-surface/80 text-ink' : late ? 'border-action/70 bg-action/10 text-action' : 'border-sky-400/50 bg-[#0c2a3d] text-sky-300';
  return (
    <div
      className={`flex min-h-11 flex-shrink-0 items-center gap-2.5 rounded-[22px] border px-3.5 py-1.5 text-[15px] font-bold leading-tight ${tone}`}
      data-testid="measure-line"
      data-state={kind ?? 'running'}
      data-overdue={late ? 'true' : undefined}
      aria-live="off"
    >
      <span className={`h-2.5 w-2.5 flex-shrink-0 rounded-full ${dot}`} aria-hidden="true" />
      {/* One row where it fits (the state left, the % right); otherwise a clean stack, both lines
          left-aligned beside the dot. The state keeps its time on its line ("Yhä tauolla 3:12"). */}
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <span className="min-w-0 tabular-nums" data-testid="measure-line-text">
          {text.replace(/ (\d+:\d\d)$/, '\u00a0$1')}
        </span>
        {showPct && (
          <span className="whitespace-nowrap text-ink-2" data-testid="measure-line-pct">
            {t('training.activeTime.chip', 'Active time {{pct}} %', { pct: pct ?? 0 })}
          </span>
        )}
      </span>
    </div>
  );
}

/** What the big bottom button does now (r36 T32 variant A): its label ends the current state. */
export type MeasureAction =
  | { kind: 'pause' }
  | { kind: 'resume' }
  | { kind: 'startRound'; round: number }
  /** A plan break: "Seuraava: <next drill>" ends the break early and starts the next drill (= ⏭). */
  | { kind: 'next'; name: string };

/**
 * The icons' empty side room in their 24-unit box (left, right): cut off with negative margins, so
 * the gap between the glyph and the label is the gap set (8 px), whatever the icon.
 */
const ICON_INSET: Record<'pause' | 'play' | 'next', [number, number]> = { pause: [6.75, 6.75], play: [4.5, 4.2], next: [6, 6] };
/** The icon box (28 px; the bottom row has fixed px sizes, like its round buttons, at every text size). */
const MEASURE_ICON_PX = 28;

/**
 * The measurement button: the big bottom button of every run view (r36 T32 variant A). The same
 * shape and type as the run views' other big buttons (s1-primary, 56 px, the display face); the
 * icon and the label are one centred group with an 8 px gap. The label is never cut and never
 * wraps (the row keeps one height): the first that fits on one line wins - the label with the
 * icon, the label alone, the short label with the icon ("Kierros 3", "Seuraava"), the short label
 * alone. The fit is measured on a hidden copy, so the choice never feeds back into its width.
 */
export function MeasureButton({ t, action, onClick, disabled }: { t: T; action: MeasureAction; onClick: () => void; disabled?: boolean }) {
  const label =
    action.kind === 'pause'
      ? t('training.activeTime.pause', 'Pause')
      : action.kind === 'resume'
        ? t('training.activeTime.resume', 'Continue')
        : action.kind === 'startRound'
          ? t('training.rasti.startRound', 'Start round {{n}}', { n: action.round })
          : t('training.activeTime.nextDrill', 'Next: {{name}}', { name: action.name });
  const shortLabel =
    action.kind === 'startRound'
      ? t('training.rasti.startRoundShort', 'Round {{n}}', { n: action.round })
      : action.kind === 'next'
        ? t('training.card.nextShort', 'Next')
        : label;
  const hint =
    action.kind === 'pause'
      ? t('training.activeTime.pauseHint', 'Press when the practice stops')
      : action.kind === 'resume'
        ? t('training.activeTime.resumeHint', 'Press when the drill goes on')
        : null;
  const iconKind = action.kind === 'pause' ? 'pause' : action.kind === 'next' ? 'next' : 'play';
  const Icon = iconKind === 'pause' ? HiPause : iconKind === 'next' ? MdSkipNext : HiPlay;
  const [insetL, insetR] = ICON_INSET[iconKind];
  const rowRef = React.useRef<HTMLSpanElement>(null);
  const probeRef = React.useRef<HTMLSpanElement>(null);
  const [fit, setFit] = React.useState<{ icon: boolean; short: boolean }>({ icon: true, short: false });
  React.useLayoutEffect(() => {
    const row = rowRef.current;
    const probe = probeRef.current;
    if (!row || !probe) return;
    let live = true;
    const check = () => {
      if (!live) return;
      const cs = getComputedStyle(row);
      const avail = row.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
      if (avail <= 0) return; // not laid out (a test DOM): keep the full label and the icon
      const iconRoom = (MEASURE_ICON_PX * (24 - insetL - insetR)) / 24 + (parseFloat(cs.columnGap) || 0);
      const widthOf = (text: string) => {
        probe.textContent = text;
        return probe.getBoundingClientRect().width;
      };
      // A few px of slack: a label that only just fits reads cramped.
      const full = widthOf(label);
      const short = widthOf(shortLabel);
      const next =
        full + iconRoom <= avail - 4
          ? { icon: true, short: false }
          : full <= avail - 4
            ? { icon: false, short: false }
            : short + iconRoom <= avail - 4
              ? { icon: true, short: true }
              : { icon: false, short: true };
      setFit((prev) => (prev.icon === next.icon && prev.short === next.short ? prev : next));
    };
    check();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(check) : null;
    ro?.observe(row);
    void document.fonts?.ready.then(check);
    return () => {
      live = false;
      ro?.disconnect();
    };
  }, [label, shortLabel, insetL, insetR]);
  const shown = fit.short ? shortLabel : label;
  const cut = (units: number) => `${(-MEASURE_ICON_PX * units) / 24}px`;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={hint ? `${label}: ${hint}` : fit.short ? label : undefined}
      aria-pressed={action.kind === 'pause' || action.kind === 'resume' ? action.kind === 'resume' : undefined}
      className="s1-primary relative flex h-[56px] min-w-0 flex-1 overflow-hidden rounded-full font-display font-extrabold disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
      style={{ fontSize: 'clamp(18px, 6vw, 22px)' }}
      data-testid={action.kind === 'startRound' ? 'rasti-start-round' : action.kind === 'next' ? 'measure-next' : 'active-toggle'}
      data-action={action.kind}
      data-paused={action.kind === 'resume' ? 'true' : undefined}
      data-icon={fit.icon ? 'true' : undefined}
      data-short={fit.short ? 'true' : undefined}
    >
      <span ref={rowRef} className="flex w-full items-center justify-center gap-[8px] px-[12px]">
        {fit.icon && (
          <Icon
            className="h-[28px] w-[28px] flex-shrink-0"
            style={{ marginLeft: cut(insetL), marginRight: cut(insetR) }}
            aria-hidden="true"
            data-testid="measure-button-icon"
          />
        )}
        <span className="min-w-0 whitespace-nowrap leading-[1.2]" data-testid="measure-button-label">
          {shown}
        </span>
      </span>
      {/* The hidden copy the labels are measured on. */}
      <span ref={probeRef} aria-hidden="true" className="pointer-events-none invisible absolute left-0 top-0 whitespace-nowrap leading-[1.2]" />
    </button>
  );
}

/** One figure tile: the value over a dot and its label. */
export function StatTile({ value, label, dot, big }: { value: string; label: string; dot: string; big?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-[12px] bg-carbon/60 px-3 py-2">
      <span className={`font-display ${big ? 'text-[24px]' : 'text-[20px]'} font-extrabold tabular-nums text-ink`}>{value}</span>
      <span className="flex items-center gap-1.5 text-[13px] leading-tight text-ink-2">
        <span className={`h-2 w-2 flex-shrink-0 rounded-full ${dot}`} aria-hidden="true" />
        <span className="min-w-0 break-words">{label}</span>
      </span>
    </div>
  );
}

/** "muokattu": the measurement was edited afterwards (owner 2026-12-18, always shown: honesty). */
export function EditedMark({ t }: { t: T }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/15 px-2 py-0.5 text-[12px] font-bold text-amber-300" data-testid="active-edited">
      <HiOutlinePencilSquare className="h-3.5 w-3.5" aria-hidden="true" />
      {t('training.measureEdit.edited', 'edited')}
    </span>
  );
}

/** "Alkuperäinen mittaus 77 %" under an edited measurement's percentage. */
export function OriginalLine({ t, record }: { t: T; record: ActiveTimeRecord }) {
  const pct = originalPct(record);
  if (pct === null) return null;
  return (
    <p className="-mt-1 text-[13px] text-ink-3" data-testid="active-original">
      {t('training.measureEdit.originalPct', 'Original measurement {{pct}} %', { pct })}
    </p>
  );
}

/** "Muokkaa mittausta": opens the seam editor (MeasureEditor). */
export function EditMeasureButton({ t, onClick }: { t: T; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={`${secondaryButtonStyle} min-h-11 w-full`} data-testid="active-edit">
      <HiOutlinePencilSquare className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
      {t('training.measureEdit.edit', 'Edit the measurement')}
    </button>
  );
}

/**
 * "Taukojen määrä" split by kind (r36 T32): "2 omaa · 4 rastien vaihtoa · 1 suunniteltu", only the
 * kinds that occurred; the clock's wait before the start on its own ("Odotus alkuun 2:10").
 */
export function PauseSplitLine({ t, split }: { t: T; split: ReturnType<typeof pauseSplit> }) {
  const parts = [
    split.own > 0 ? t('training.activeTime.splitOwn', '{{count}} your own', { count: split.own }) : null,
    split.changes > 0 ? t('training.activeTime.splitChanges', '{{count}} station changes', { count: split.changes }) : null,
    split.planned > 0 ? t('training.activeTime.splitPlanned', '{{count}} planned', { count: split.planned }) : null,
  ].filter((x): x is string => !!x);
  const wait = split.waitMs >= 1000 ? t('training.activeTime.waitBefore', 'Wait before the start {{time}}', { time: mmss(split.waitMs) }) : null;
  if (parts.length === 0 && !wait) return null;
  return (
    <p className="-mt-1 text-[13px] leading-snug text-ink-2" data-testid="active-split">
      {parts.length > 0 && <span data-testid="active-split-kinds">{t('training.activeTime.splitLead', 'Breaks: ')}{parts.join(' · ')}</span>}
      {parts.length > 0 && wait && <br />}
      {wait && <span data-testid="active-split-wait">{wait}</span>}
    </p>
  );
}

/**
 * The practice's Aktiivinen aika card: the end-of-run summary (per-block rows)
 * and the held practice (`history`: the trend of the last practices instead).
 */
export function ActiveTimeCard({
  t,
  record,
  history,
  locale,
  onEdit,
}: {
  t: T;
  record: ActiveTimeRecord;
  /** "Muokkaa mittausta" (absent: no button). */
  onEdit?: () => void;
  /** The held practice: the newest measured practices up to this one (oldest first), for the trend. */
  history?: ActiveTimeRecord[];
  locale?: string;
}) {
  const target = showsActiveTarget(record.ageGroup);
  const stats = activeStats(record, record.endedAt);
  const pct = stats.pct ?? 0;
  const rows = history ? [] : activeBlockRows(record);
  const split = pauseSplit(record, (p) => pauseKindOf(record, p));
  const breaksPct = stats.totalMs > 0 ? 100 - pct : 0;
  return (
    <section className="flex flex-col gap-3 rounded-[22px] border border-white/10 bg-surface/80 p-4" aria-labelledby="active-card-title" data-testid="active-card">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <h3 id="active-card-title" className="font-display text-[22px] font-extrabold leading-tight text-ink">
          {t('training.activeTime.title', 'Active time')}
        </h3>
        <span className="flex flex-wrap items-center gap-2">
          {record.original && <EditedMark t={t} />}
          {target && <span className="text-[13px] font-semibold text-ink-3">{t('training.activeTime.targetLevel', 'target level {{pct}} %', { pct: ACTIVE_TARGET_PCT })}</span>}
        </span>
      </div>
      <div className="flex items-end gap-3">
        <span className={`font-display text-[52px] font-extrabold leading-none tabular-nums ${pctColor(stats.pct, target)}`} data-testid="active-card-pct">
          {pct} %
        </span>
        <span className="min-w-0 pb-1.5 text-[14px] font-medium leading-snug text-ink-2">
          {t('training.activeTime.ofTime', 'of the time drills running')}
          <br />
          {t('training.activeTime.minutesOf', '{{active}} / {{total}} min', { active: wholeMinutes(stats.activeMs), total: wholeMinutes(stats.totalMs) })}
        </span>
      </div>
      <OriginalLine t={t} record={record} />
      <TargetBar pct={stats.pct} target={target} />
      {target && <p className="text-[12px] leading-snug text-ink-3">{palloliittoLine(t)}</p>}
      <div className="grid grid-cols-2 gap-2">
        <StatTile value={mmss(stats.activeMs)} label={t('training.activeTime.running', 'Running')} dot="bg-win" />
        <StatTile
          value={t('training.activeTime.breaksValue', '{{pct}} % ({{min}} min)', { pct: breaksPct, min: wholeMinutes(stats.pausedMs) })}
          label={t('training.activeTime.breaks', 'Breaks')}
          dot="bg-sky-400"
        />
        <StatTile value={String(split.count)} label={t('training.activeTime.pauseCount', 'Number of breaks')} dot="bg-white/30" />
        <StatTile value={mmss(split.longestMs)} label={t('training.activeTime.longest', 'Longest break')} dot="bg-white/30" />
      </div>
      <PauseSplitLine t={t} split={split} />
      {rows.length > 0 && (
        <ol className="flex flex-col" data-testid="active-rows">
          {rows.map((r) => {
            const sum = r.activeMs + r.pausedMs;
            const isBreak = r.kind === 'break';
            return (
              <li key={`${r.kind}-${r.blockIndex}`} className="flex flex-col gap-1 border-t border-hairline py-2 first:border-t-0" data-testid="active-row">
                <div className="flex items-baseline justify-between gap-2">
                  <span className={`min-w-0 truncate text-[15px] font-semibold ${isBreak ? 'text-sky-300' : 'text-ink'}`}>{r.name}</span>
                  <span className="flex-shrink-0 text-[14px] tabular-nums text-ink-2">{isBreak ? mmss(sum) : `${mmss(r.activeMs)} / ${mmss(sum)}`}</span>
                </div>
                <div className="flex h-1.5 overflow-hidden rounded-full bg-white/10" role="presentation">
                  <span className="h-full bg-win" style={{ width: `${sum > 0 ? (r.activeMs / sum) * 100 : 0}%` }} />
                  <span className="h-full bg-sky-400/70" style={{ width: `${sum > 0 ? (r.pausedMs / sum) * 100 : 0}%` }} />
                </div>
                {!isBreak && r.pausedMs >= 1000 && (
                  <span className="text-[12px] text-ink-3">{t('training.activeTime.rowPaused', 'breaks {{time}}', { time: mmss(r.pausedMs) })}</span>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {history && history.length > 1 && <ActiveTrend t={t} records={history} currentId={record.id} target={target} locale={locale} />}
      {onEdit && <EditMeasureButton t={t} onClick={onEdit} />}
      <p className="text-[12px] leading-snug text-ink-3">
        {t('training.activeTime.disclaimerRun', "An estimate from the breaks you recorded and the drill changes. Players' movement is not measured.")}
      </p>
    </section>
  );
}

/** The held practice's trend: the last practices' active %, the target as a dashed line. */
function ActiveTrend({ t, records, currentId, target, locale }: { t: T; records: ActiveTimeRecord[]; currentId: string; target: boolean; locale?: string }) {
  const BAR_H = 60;
  const LOW = 50; // the bars start at 50 %: the differences that matter stay visible
  const h = (v: number) => Math.max(4, ((Math.max(LOW, v) - LOW) / (100 - LOW)) * BAR_H);
  const fmt = new Intl.DateTimeFormat(locale || undefined, { day: 'numeric', month: 'numeric' });
  // An edited measurement shows its edited value with a star (the 80 % line never moves).
  const items = records.map((r) => ({ id: r.id, pct: activeStats(r, r.endedAt).pct ?? 0, edited: !!r.original, date: fmt.format(new Date(r.startedAt)) }));
  return (
    <div className="flex flex-col gap-2 border-t border-hairline pt-3" data-testid="active-trend">
      <span className="flex justify-between gap-2 text-[12px] font-bold uppercase tracking-[0.14em] text-ink-3">
        <span>{t('training.activeTime.trendTitle', 'Last {{n}} practices', { n: items.length })}</span>
        {target && <span className="normal-case tracking-normal">{t('training.activeTime.target', 'Target {{pct}} %', { pct: ACTIVE_TARGET_PCT })}</span>}
      </span>
      <div className="relative flex h-[86px] items-end gap-2">
        {target && <span className="absolute inset-x-0 border-t border-dashed border-ink/60" style={{ bottom: `${h(ACTIVE_TARGET_PCT)}px` }} aria-hidden="true" />}
        {items.map((v) => (
          <span key={v.id} className="flex flex-1 flex-col items-center justify-end gap-1">
            <span className={`text-[11px] font-bold tabular-nums ${v.edited ? 'text-amber-300' : 'text-ink-2'}`} data-testid={v.edited ? 'active-trend-edited' : undefined}>
              {v.pct}
              {v.edited ? '*' : ''}
            </span>
            <span
              className={`w-full rounded-t-[4px] ${!target ? 'bg-ink-2/60' : v.pct >= ACTIVE_TARGET_PCT ? 'bg-win/80' : 'bg-action/80'} ${v.id === currentId ? 'ring-2 ring-ink' : ''}`}
              style={{ height: `${h(v.pct)}px` }}
            />
          </span>
        ))}
      </div>
      <div className="flex justify-between gap-2 text-[11px] text-ink-3">
        {items.map((v) => (
          <span key={v.id} className="flex-1 text-center">
            {v.date}
          </span>
        ))}
      </div>
      {items.some((v) => v.edited) && (
        <span className="text-[12px] text-amber-300" data-testid="active-trend-legend">
          {t('training.measureEdit.trendLegend', '* edited measurement')}
        </span>
      )}
    </div>
  );
}
