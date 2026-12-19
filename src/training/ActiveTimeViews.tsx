'use client';

import React from 'react';
import type { TFunction } from 'i18next';
import { HiOutlinePencilSquare, HiPause, HiPlay } from 'react-icons/hi2';
import { primaryButtonStyle, secondaryButtonStyle } from '@/styles/modalStyles';
import { formatSeconds } from './practiceCard';
import {
  ACTIVE_TARGET_PCT,
  activeBlockRows,
  activeStats,
  showsActiveTarget,
  type ActiveTimeRecord,
} from './activeTime';
import { originalPct } from './measureEdit';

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

/** "● Aktiivinen aika 86 %" (the rasti view): green running, blue paused. */
export function ActiveChip({ t, pct, paused, target }: { t: T; pct: number | null; paused: boolean; target: boolean }) {
  const dot = paused ? 'bg-sky-400' : !target || pct === null ? 'bg-ink-2' : pct >= ACTIVE_TARGET_PCT ? 'bg-win' : 'bg-action';
  return (
    <span
      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-white/10 bg-carbon/85 px-2.5 py-1 text-[13px] font-bold leading-none text-ink"
      data-testid="active-chip"
      data-paused={paused ? 'true' : undefined}
    >
      <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden="true" />
      {t('training.activeTime.chip', 'Active time {{pct}} %', { pct: pct ?? 0 })}
    </span>
  );
}

/**
 * The pause toggle. `pill` (the run view, over the picture): "|| Käynnissä · 92 %"
 * / "▶ Tauolla 0:42 · 80 %". `big` (the rasti view's main button): "Tauko" /
 * "Jatka" with its small line.
 */
export function RunToggle({
  t,
  paused,
  pausedSeconds,
  pct,
  size,
  onToggle,
  disabled,
}: {
  t: T;
  paused: boolean;
  pausedSeconds: number;
  pct: number | null;
  size: 'pill' | 'big';
  onToggle: () => void;
  disabled?: boolean;
}) {
  const label = paused ? t('training.activeTime.resume', 'Continue') : t('training.activeTime.pause', 'Pause');
  const hint = paused ? t('training.activeTime.resumeHint', 'Press when the drill goes on') : t('training.activeTime.pauseHint', 'Press when the practice stops');
  if (size === 'pill') {
    return (
      <button
        type="button"
        onClick={onToggle}
        disabled={disabled}
        aria-label={`${label}: ${hint}`}
        aria-pressed={paused}
        className={`flex min-h-11 items-center gap-2 rounded-full border-2 px-3 text-[14px] font-bold leading-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
          paused ? 'border-sky-400 bg-[#0c2a3d] text-sky-300' : 'border-win/70 bg-carbon/90 text-ink'
        }`}
        data-testid="active-toggle"
        data-paused={paused ? 'true' : undefined}
      >
        {paused ? <HiPlay className="h-4 w-4 flex-shrink-0" aria-hidden="true" /> : <HiPause className="h-4 w-4 flex-shrink-0 text-win" aria-hidden="true" />}
        <span className="whitespace-nowrap">
          {paused ? t('training.activeTime.pillPaused', 'Paused {{time}}', { time: formatSeconds(pausedSeconds) }) : t('training.activeTime.running', 'Running')}
        </span>
        <span className="text-ink-3" aria-hidden="true">
          ·
        </span>
        <span className="whitespace-nowrap tabular-nums text-ink-2">{pct ?? 0} %</span>
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled}
      aria-pressed={paused}
      className={`${primaryButtonStyle} min-h-14 min-w-0 flex-1 gap-3 px-4`}
      data-testid="active-toggle"
      data-paused={paused ? 'true' : undefined}
    >
      {paused ? <HiPlay className="h-7 w-7 flex-shrink-0" aria-hidden="true" /> : <HiPause className="h-7 w-7 flex-shrink-0" aria-hidden="true" />}
      <span className="flex min-w-0 flex-col items-start leading-tight">
        <span className="font-display text-[22px] font-extrabold">{label}</span>
        <span className="text-left text-[12px] font-semibold opacity-80">{hint}</span>
      </span>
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
        <StatTile value={String(stats.pauseCount)} label={t('training.activeTime.pauseCount', 'Number of breaks')} dot="bg-white/30" />
        <StatTile value={mmss(stats.longestPauseMs)} label={t('training.activeTime.longest', 'Longest break')} dot="bg-white/30" />
      </div>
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
