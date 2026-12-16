'use client';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiOutlineArrowsPointingOut, HiPause, HiPlay } from 'react-icons/hi2';
import { MdSkipNext, MdSkipPrevious } from 'react-icons/md';
import { MODAL_BACKDROP, modalContainerStyle, Z_LAYER } from '@/styles/modalStyles';
import { focusTrapManager } from '@/hooks/useFocusTrap';
import { useTrainingSentryArea } from './TrainingModal';
import { DisplayBoard, DrillDiagramThumb, NoDiagramThumb, TrainingGrassBacking, usePhasePlayback } from './DrillDiagramBoard';
import { isDiagramEmpty } from './diagram';
import { DiagramFullscreenViewer, fitBoard, useElementSize } from './DiagramFullscreen';
import { blockName, partDrillName } from './SessionBlocks';
import { pointsHeadingLabel } from './DrillEditor';
import { formatSeconds, type PracticeTimer, type TimerStatus } from './practiceCard';
import { blockEndsAt, clockOf, drillOrdinal, isBreakBlock, sessionEndsAt } from './practiceRun';
import { blockMinutes, courtOf, type DrillCopy, type DrillDiagram, type TrainingBlock, type TrainingSession } from './types';

/**
 * Run mode of the Practice Card (r5, owner-approved design 2026-12-11): what
 * is on now, big enough to read from across the pitch. On top the progress (a
 * segment per block, a break blue), "HARJOITE 2 / 5" and when the practice
 * ends; the drill's picture as the hero (a phased drill plays, "Vaihe 2/3"),
 * its name and up to three Painopisteet; a giant countdown (amber in the last
 * 30 s); what comes next; and the controls: stop (asks first), previous,
 * "+1 min" and Seuraava. No pause (owner): the practice runs on the clock and
 * moves on by itself (PracticeCard owns the timer; this view only shows it).
 */

type T = ReturnType<typeof useTranslation>['t'];

/** The last seconds of a block: the countdown turns amber. */
export const RUN_WARNING_SECONDS = 30;

/** The blue of a break (owner: orange = action, blue = break, green = done). */
export const BREAK_BLUE = '#38bdf8';

/** A water drop: the break's glyph on the run screen, the summary and the held practice. */
export function BreakDropIcon({ className = 'h-6 w-6' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round">
      <path d="M12 3.2C10.3 5.6 6.5 10.6 6.5 14.6a5.5 5.5 0 0 0 11 0c0-4-3.8-9-5.5-11.4Z" />
    </svg>
  );
}

/**
 * The run screen's and the summary's frame (r5 mockups): the full screen with
 * no title bar - the content starts at the top. A dialog like TrainingModal
 * (the app behind inert while open), with a pinned footer.
 */
export function RunShell({
  label,
  testId,
  bodyTestId,
  covered,
  footer,
  children,
}: {
  label: string;
  testId: string;
  bodyTestId?: string;
  covered?: boolean;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  useTrainingSentryArea();
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const modal = ref.current;
    const appRoot = focusTrapManager.getAppRoot();
    if (!modal || !appRoot || appRoot === modal || appRoot.contains(modal) || modal.contains(appRoot)) return;
    focusTrapManager.increment();
    return () => focusTrapManager.decrement();
  }, []);
  return (
    <div
      ref={ref}
      className={`${MODAL_BACKDROP} ${Z_LAYER.modal} font-ui text-ink antialiased`}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      aria-hidden={covered ? true : undefined}
      data-testid={testId}
    >
      <div className={`${modalContainerStyle} relative h-full w-full`}>
        <div className="min-h-0 flex-1 overflow-y-auto" data-testid={bodyTestId}>
          <div className="mx-auto flex w-full max-w-[640px] flex-col">{children}</div>
        </div>
        {footer && <div className="mx-auto w-full max-w-[640px] px-4 pt-2 pb-3">{footer}</div>}
      </div>
    </div>
  );
}

/** What a block shows as its picture and points: a groups part shows the harjoite of the turn on. */
export function runItem(t: T, block: TrainingBlock, round: number | null): { name: string; item: DrillCopy | null } {
  if (block.type === 'groups') {
    const i = Math.max(0, Math.min(block.drills.length - 1, round ?? 0));
    const d = block.drills[i];
    return d ? { name: partDrillName(t, d, i, block.model), item: d } : { name: blockName(t, block), item: null };
  }
  return { name: runBlockName(t, block), item: block };
}

/** A block's name on the run screen: a break with no title is "Tauko". */
export function runBlockName(t: T, block: TrainingBlock): string {
  if (isBreakBlock(block) && !(block.type === 'activity' && block.title?.trim())) return t('training.run.break', 'Break');
  return blockName(t, block);
}

/** The width (px) the phase chip needs beside the picture before it sits over the grass there. */
const RUN_PHASE_CHIP_ROOM = 104;

/** The drill picture edge to edge: a phased drill plays by itself on a loop, ⛶ opens it on the full screen. */
export function RunHero({
  t,
  title,
  diagram,
  points,
  pointsHeading,
}: {
  t: T;
  title: string;
  diagram: DrillDiagram;
  /** Painopisteet shown under the enlarged picture (polish #4). */
  points?: string[];
  pointsHeading?: string;
}) {
  const [slotRef, slot] = useElementSize<HTMLDivElement>();
  const playback = usePhasePlayback(diagram);
  const [paused, setPaused] = useState(false);
  const [big, setBig] = useState(false);
  const { count, playing, reduced, toggle, frame } = playback;
  useEffect(() => {
    if (count < 2 || reduced || playing || paused || big) return;
    const id = window.setTimeout(toggle, 1400);
    return () => window.clearTimeout(id);
  }, [count, reduced, playing, paused, big, toggle]);
  const fit = fitBoard({ w: Math.max(200, slot.w || 412), h: Math.max(230, slot.w ? slot.w * 0.62 : 260) }, diagram, 340);
  /** No room beside the picture for the phase chip (about 100 px): it goes under the picture instead. */
  const chipBelow = count > 1 && (Math.max(200, slot.w || 412) - fit.boxW) / 2 < RUN_PHASE_CHIP_ROOM;
  return (
    // The grass runs on edge to edge behind the picture (match view style); the picture draws its lines on it.
    <div ref={slotRef} className={`relative flex w-full justify-center overflow-hidden bg-carbon ${chipBelow ? 'pb-10' : ''}`} data-testid="run-hero">
      {slot.w > 0 && <TrainingGrassBacking width={slot.w} height={(slot.h || fit.boxH) + 2} court={courtOf(diagram)} />}
      <DisplayBoard diagram={playback.diagram} boxWidth={fit.boxW} still runoff grass={slot.w > 0 ? 'lines' : true} ariaLabel={title} arrowOpacity={playback.arrowOpacity} />
      {count > 1 && (
        // Owner r24: a small chip in the bottom-left corner (it was a big pill over the moving items).
        // Where the picture leaves no room beside it, the hero grows a strip under it for the chip.
        <button
          type="button"
          onClick={() => {
            setPaused(playing);
            toggle();
          }}
          aria-label={playing ? t('training.phases.pause', 'Pause') : t('training.phases.play', 'Play')}
          className="absolute bottom-1 left-2 flex min-h-11 items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action rounded-full"
          data-testid="run-phase-pill"
          data-frame={frame + 1}
          data-below={chipBelow ? 'true' : undefined}
        >
          <span className="flex items-center gap-1.5 rounded-full border border-white/10 bg-carbon/80 px-2.5 py-1 text-[12px] font-bold leading-none text-white">
            {playing ? <HiPause className="h-3 w-3 text-action" aria-hidden="true" /> : <HiPlay className="h-3 w-3 text-action" aria-hidden="true" />}
            <span>{t('training.run.phase', 'Phase {{n}}/{{total}}', { n: frame + 1, total: count })}</span>
          </span>
        </button>
      )}
      <button
        type="button"
        onClick={() => setBig(true)}
        aria-label={t('training.card.openDiagram', 'Show the picture on the full screen: {{name}}', { name: title })}
        className="absolute right-3 top-3 flex h-12 w-12 items-center justify-center rounded-full border border-white/10 bg-carbon/85 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
        data-testid="run-expand"
      >
        <HiOutlineArrowsPointingOut className="h-5 w-5" aria-hidden="true" />
      </button>
      {big && (
        <DiagramFullscreenViewer
          diagram={diagram}
          title={title}
          points={points}
          pointsHeading={pointsHeading}
          onClose={() => setBig(false)}
        />
      )}
    </div>
  );
}

/** Up to three Painopisteet with orange number discs. */
function RunPoints({ points }: { points?: string[] }) {
  const shown = (points ?? []).filter((p) => p.trim()).slice(0, 3);
  if (shown.length === 0) return null;
  return (
    <ol className="flex flex-col gap-1.5" data-testid="run-points">
      {shown.map((p, i) => (
        <li key={i} className="flex items-start gap-3 text-[16px] font-medium leading-snug text-ink">
          <span
            aria-hidden="true"
            className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-action font-display text-[15px] font-extrabold text-on-action"
          >
            {i + 1}
          </span>
          <span className="min-w-0 flex-1">{p}</span>
        </li>
      ))}
    </ol>
  );
}

const minutesChip = (t: T, minutes: number) => (
  <span className="mt-1 flex-shrink-0 whitespace-nowrap rounded-full border border-white/10 bg-white/[0.05] px-3 py-1 text-[15px] font-semibold tabular-nums text-ink-2" data-testid="run-minutes">
    {t('training.drills.minutesShort', '{{n}} min', { n: minutes }).replace(/ /g, ' ')}
  </span>
);

const ROUND_BTN =
  'flex h-14 w-14 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';

export interface PracticeRunProps {
  session: TrainingSession;
  timer: PracticeTimer;
  status: TimerStatus;
  /** Another surface (the stop question, the editor) is on top. */
  covered: boolean;
  onNext: () => void;
  onPrevious: () => void;
  onAddMinute: () => void;
  onStop: () => void;
}

export default function PracticeRun({ session, timer, status, covered, onNext, onPrevious, onAddMinute, onStop }: PracticeRunProps) {
  const { t } = useTranslation();
  const { blocks } = session;
  const index = status.blockIndex;
  const block = blocks[index];
  const isBreak = isBreakBlock(block);
  const ordinal = drillOrdinal(blocks, index);
  const { name, item } = runItem(t, block, status.round);
  const nextIndex = index + 1 < blocks.length ? index + 1 : null;
  const next = nextIndex === null ? null : blocks[nextIndex];
  const nextBreak = isBreakBlock(next ?? undefined);
  const blockEnd = clockOf(blockEndsAt(timer, blocks));
  const remaining = Math.max(0, status.remainingSeconds);
  const warning = remaining <= RUN_WARNING_SECONDS;
  const nextRun = next ? runItem(t, next, 0) : null;
  const last = nextIndex === null;
  const minutes =
    block.type === 'groups' && block.model === 'same' ? (block.drills[status.round ?? 0]?.minutes ?? blockMinutes(block)) : blockMinutes(block);

  // Owner r24: two rows - stop, previous and "+1 min" over a full-width "Seuraava" - so the next
  // button's text never runs out of room (it overflowed next to "+1 min" at 320-360 px and with a
  // large font).
  //
  // r25: the clock sits in the fixed footer, over the controls, so it is always on screen
  // (it scrolled out under the two-row controls on a short phone, 320-360 px). Its size
  // follows the screen's width AND height: large, but never more than ~14 % of the height.
  const controls = (
    <div className="flex flex-col gap-2" aria-hidden={covered ? true : undefined} data-testid="card-timer">
      <div className="flex flex-col items-center" aria-live="off" data-testid="run-clock">
        <p
          className={`font-display font-extrabold leading-[0.95] tabular-nums tracking-tight transition-colors ${warning ? 'text-action' : 'text-ink'}`}
          style={{ fontSize: 'min(120px, 30vw, 14dvh)' }}
          data-testid="timer-remaining"
          data-warning={warning ? 'true' : undefined}
        >
          {formatSeconds(remaining)}
        </p>
        <p className="text-[16px] font-medium text-ink-3" data-testid="run-caption">
          {t('training.run.remainingLeft', 'left')} · {t('training.run.drillEnds', 'drill ends')}{' '}
          <span className="font-display text-[18px] font-extrabold text-ink">{blockEnd}</span>
        </p>
        {status.secondsToRotation !== null && (
          <p className="mt-1 whitespace-nowrap text-[15px] font-bold text-action" data-testid="timer-rotation">
            {t('training.card.nextRotation', 'Next change {{time}}', { time: formatSeconds(status.secondsToRotation) })}
          </p>
        )}
      </div>
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={onStop}
          aria-label={t('training.card.stop', 'Stop the timer')}
          className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full border-2 border-loss/70 bg-loss/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
          data-testid="timer-stop"
        >
          <span className="block h-3.5 w-3.5 rounded-[3px] bg-loss" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onPrevious}
          disabled={index === 0}
          aria-label={t('training.run.previous', 'Previous drill')}
          className={`${ROUND_BTN} h-12! w-12!`}
          data-testid="timer-previous"
        >
          <MdSkipPrevious className="h-7 w-7" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onAddMinute}
          aria-label={t('training.run.addMinuteLabel', 'One more minute for this drill')}
          className="ml-auto flex h-12 min-w-0 flex-shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border border-white/10 bg-surface-2 px-4 text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
          data-testid="timer-add-minute"
        >
          <span className="font-display text-[20px] font-extrabold">+1</span>
          <span className="text-[15px] font-semibold text-ink-2">min</span>
        </button>
      </div>
      <button
        type="button"
        onClick={onNext}
        aria-label={last ? undefined : t('training.card.next', 'Next drill')}
        className="s1-primary flex min-h-14 w-full items-center justify-center gap-2.5 rounded-full px-5 py-2 font-display text-[22px] font-extrabold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        data-testid="timer-next"
      >
        <span className="min-w-0 text-center">{last ? t('training.card.finish', 'Finish') : t('training.card.nextShort', 'Next')}</span>
        <MdSkipNext className="h-7 w-7 flex-shrink-0" aria-hidden="true" />
      </button>
    </div>
  );

  return (
    <RunShell label={session.theme || t('training.sessions.untitled', 'Practice session')} testId="practice-card" bodyTestId="practice-run" covered={covered} footer={controls}>
      <div className="flex flex-col gap-2.5 px-4 pt-3 pb-3" data-testid="run-top">
        <div className="flex gap-1.5" role="presentation" data-testid="run-progress">
          {blocks.map((b, i) => {
            const brk = isBreakBlock(b);
            const state = i < index ? 'done' : i === index ? 'on' : 'todo';
            const bg = state === 'todo' ? 'rgb(255 255 255 / 0.12)' : brk ? BREAK_BLUE : 'var(--color-action)';
            return (
              <span
                key={b.id}
                className="relative h-2 overflow-hidden rounded-full"
                style={{ flexGrow: Math.max(1, blockMinutes(b)), flexBasis: 0, background: state === 'on' ? 'rgb(255 255 255 / 0.12)' : bg, opacity: state === 'done' ? 0.55 : brk && state === 'todo' ? 0.6 : 1 }}
                data-testid="run-segment"
                data-state={state}
                data-break={brk ? 'true' : undefined}
              >
                {state === 'on' && (
                  <span
                    className="absolute inset-y-0 left-0 rounded-full"
                    style={{ width: `${Math.min(100, Math.max(8, (status.elapsedSeconds / Math.max(1, status.elapsedSeconds + remaining)) * 100))}%`, background: brk ? BREAK_BLUE : 'var(--color-action)' }}
                  />
                )}
                {brk && state === 'todo' && <span className="absolute inset-0 rounded-full" style={{ background: BREAK_BLUE, opacity: 0.35 }} />}
              </span>
            );
          })}
        </div>
        <div className="flex items-baseline justify-between gap-3 text-[13px] font-bold uppercase tracking-[0.16em]">
          <span className={isBreak ? 'text-sky-400' : 'text-ink'} data-testid="run-ordinal">
            {ordinal ? (
              <>
                {t('training.run.drillWord', 'Drill')} {ordinal.n} <span className="text-ink-3">/ {ordinal.total}</span>
              </>
            ) : (
              t('training.run.break', 'Break')
            )}
          </span>
          <span className="text-ink-3" data-testid="run-ends">
            {t('training.run.practiceEnds', 'Practice ends {{time}}', { time: clockOf(sessionEndsAt(timer, blocks)) })}
          </span>
        </div>
      </div>

      <div data-testid="run-now" data-break={isBreak ? 'true' : undefined} data-index={index}>
        {isBreak ? (
          <div className="mx-4 flex flex-col items-center gap-3 rounded-[20px] border border-sky-400/30 bg-sky-400/10 px-4 py-6 text-center" data-testid="run-break">
            <span className="flex h-16 w-16 items-center justify-center rounded-[18px] border border-sky-400/40 bg-sky-400/15 text-sky-400">
              <BreakDropIcon className="h-8 w-8" />
            </span>
            <h3 className="font-display text-[34px] font-extrabold leading-tight text-ink" data-testid="run-name">
              {name}
            </h3>
            {minutesChip(t, blockMinutes(block))}
          </div>
        ) : (
          item?.diagram && (
            <RunHero
              key={`${index}-${status.round ?? 0}`}
              t={t}
              title={name}
              diagram={item.diagram}
              points={item.coachingPoints}
              pointsHeading={pointsHeadingLabel(t, item.pointsHeading)}
            />
          )
        )}

        <div className="flex flex-col gap-3 px-4 pt-4">
          {!isBreak && (
            <>
              <div className="flex items-start gap-3">
                <h3 className="min-w-0 flex-1 break-words font-display text-[34px] font-extrabold leading-[1.02] text-ink" data-testid="run-name">
                  {name}
                </h3>
                {minutesChip(t, minutes)}
              </div>
              <RunPoints points={item?.coachingPoints} />
            </>
          )}

          <div className="flex items-center gap-3.5 rounded-[18px] border border-white/10 bg-surface/80 p-3" data-testid="run-next">
            <span
              className={`relative flex h-14 w-[72px] flex-shrink-0 items-center justify-center overflow-hidden rounded-[12px] ${nextBreak ? 'border border-sky-400/40 bg-sky-400/15 text-sky-400' : 'bg-white/[0.05] text-ink-3'}`}
            >
              {nextBreak ? (
                <BreakDropIcon className="h-7 w-7" />
              ) : next && !isDiagramEmpty(nextRun?.item?.diagram) ? (
                <DrillDiagramThumb diagram={nextRun?.item?.diagram} fallbackWidth={72} />
              ) : next ? (
                <NoDiagramThumb kind={next.phase} width={72} />
              ) : null}
            </span>
            <span className="min-w-0 flex-1">
              <span className={`block text-[13px] font-bold uppercase tracking-[0.16em] ${nextBreak ? 'text-sky-400' : 'text-action'}`}>
                {next ? t('training.run.nextAt', 'Next {{time}}', { time: blockEnd }) : t('training.run.endsAt', 'Practice ends {{time}}', { time: blockEnd })}
              </span>
              <span className="block truncate text-[20px] font-bold text-ink" data-testid="run-next-text">
                {next && nextRun ? `${nextRun.name} · ${t('training.drills.minutesShort', '{{n}} min', { n: blockMinutes(next) })}` : t('training.run.lastDrill', 'Last drill')}
              </span>
            </span>
          </div>

          {/* A break shows what comes next: its picture and points, so the coach can set it up. */}
          {isBreak && nextRun?.item?.diagram && (
            <div className="-mx-4 flex flex-col gap-3" data-testid="run-break-next">
              <RunHero
                key={`next-${nextIndex}`}
                t={t}
                title={nextRun.name}
                diagram={nextRun.item.diagram}
                points={nextRun.item.coachingPoints}
                pointsHeading={pointsHeadingLabel(t, nextRun.item.pointsHeading)}
              />
              <div className="px-4">
                <RunPoints points={nextRun.item.coachingPoints} />
              </div>
            </div>
          )}
        </div>
      </div>
    </RunShell>
  );
}
