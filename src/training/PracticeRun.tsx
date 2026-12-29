'use client';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiOutlineArrowsPointingOut, HiPause, HiPlay } from 'react-icons/hi2';
import { MdSkipNext, MdSkipPrevious } from 'react-icons/md';
import { MODAL_BACKDROP, modalContainerStyle, Z_LAYER } from '@/styles/modalStyles';
import { focusTrapManager } from '@/hooks/useFocusTrap';
import { useTrainingSentryArea } from './TrainingModal';
import { DisplayBoard, TrainingGrassBacking, usePhasePlayback } from './DrillDiagramBoard';
import { DiagramFullscreenViewer, FitPic, PointListsViewer, StationRow, fitBoard, useElementSize } from './DiagramFullscreen';
import { blockName, partDrillName } from './SessionBlocks';
import { formatSeconds, type PracticeTimer, type TimerStatus } from './practiceCardLogic';
import { blockEndsAt, clockOf, drillOrdinal, isBreakBlock, sessionEndsAt } from './practiceRun';
import { blockMinutes, courtOf, pointListsOf, type ActivityBlock, type DrillCopy, type DrillDiagram, type PointList, type TrainingBlock, type TrainingSession } from './types';
import { isPaused, openPauseKind, type LiveActiveTime } from './activeTime';
import { MeasureButton, MeasureLine, type MeasureAction } from './ActiveTimeViews';

/**
 * Run mode of the Practice Card (r5, owner-approved design 2026-12-11; one screen r29 O9 = V3):
 * what is on now, big enough to read from across the pitch, on ONE screen that never scrolls.
 * On top the progress (a segment per block, a break blue), "HARJOITE 2 / 5" and when the
 * practice ends; the drill's picture fills the free room (never cut); the name (two lines at
 * most) with its minutes; up to three Painopisteet (two lines each) and "+N lisää" for the
 * rest and the Tekninen / Taktinen sisältö (the full-screen picture shows them all); one slim
 * "Seuraavaksi 19:02 · <name>" line; the big countdown (amber in the last 30 s) with
 * "→ 19:02" and "+1 min"; and one row of controls: stop (asks first), previous and Seuraava.
 * No pause (owner): the practice runs on the clock and moves on by itself (PracticeCard owns
 * the timer; this view only shows it).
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
  fixed = false,
}: {
  label: string;
  testId: string;
  bodyTestId?: string;
  covered?: boolean;
  footer?: React.ReactNode;
  children: React.ReactNode;
  /**
   * One screen, nothing scrolls (r29 O9, the run view): the body is exactly the screen's
   * height (100dvh, 100vh where dvh is not known) and its children share it; the summary
   * keeps the scrolling body.
   */
  fixed?: boolean;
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
      className={`${MODAL_BACKDROP} ${Z_LAYER.modal} font-ui text-ink antialiased ${fixed ? 'run-one-screen' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      aria-hidden={covered ? true : undefined}
      data-testid={testId}
    >
      <div className={`${modalContainerStyle} relative h-full w-full`}>
        {fixed ? (
          <div className="mx-auto flex min-h-0 w-full max-w-[640px] flex-1 flex-col overflow-hidden" data-testid={bodyTestId}>
            {children}
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto" data-testid={bodyTestId}>
            <div className="mx-auto flex w-full max-w-[640px] flex-col">{children}</div>
          </div>
        )}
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

/** The picture's least height on a very short screen (the rest of the run view keeps its room). */
export const RUN_HERO_MIN_H = 96;

/**
 * The drill picture filling the room the run view leaves it (r29 O9): measured width AND
 * height, fitted whole (fitBoard: never cropped), the grass edge to edge behind it. A phased
 * drill plays by itself on a loop; ⛶ opens it on the full screen with all its lists.
 */
export function RunHero({
  t,
  title,
  diagram,
  lists,
  big,
  onBig,
}: {
  t: T;
  title: string;
  diagram: DrillDiagram;
  /** The harjoite's lists, shown under the picture on the full screen. */
  lists: PointList[];
  /** The full screen is open (the run view's "+N lisää" opens it too). */
  big: boolean;
  onBig: (big: boolean) => void;
}) {
  const [slotRef, slot] = useElementSize<HTMLDivElement>();
  const playback = usePhasePlayback(diagram);
  const [paused, setPaused] = useState(false);
  const { count, playing, reduced, toggle, frame } = playback;
  useEffect(() => {
    if (count < 2 || reduced || playing || paused || big) return;
    const id = window.setTimeout(toggle, 1400);
    return () => window.clearTimeout(id);
  }, [count, reduced, playing, paused, big, toggle]);
  // Fitted whole even in the least slot (RUN_HERO_MIN_H): a smaller least board than elsewhere (r30).
  const fit = fitBoard({ w: slot.w, h: slot.h }, diagram, 200, 40);
  /** No room beside the picture for the phase chip: it sits over the grass in the corner. */
  const chipOver = count > 1 && (slot.w - fit.boxW) / 2 < RUN_PHASE_CHIP_ROOM;
  return (
    // The grass runs on edge to edge behind the picture (match view style); the picture draws its lines on it.
    <div
      ref={slotRef}
      className="relative flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden bg-carbon"
      style={{ minHeight: RUN_HERO_MIN_H }}
      data-testid="run-hero"
      data-fit={`${fit.boxW}x${fit.boxH}`}
    >
      {slot.w > 0 && <TrainingGrassBacking width={slot.w} height={(slot.h || fit.boxH) + 2} court={courtOf(diagram)} />}
      {/* Drawn once the slot is measured: a first frame at a guessed size would jump. */}
      {slot.h > 0 && (
        <DisplayBoard diagram={playback.diagram} boxWidth={fit.boxW} still runoff grass="lines" ariaLabel={title} arrowOpacity={playback.arrowOpacity} centreLines />
      )}
      {count > 1 && (
        // Owner r24: a small chip in the bottom-left corner (it was a big pill over the moving items).
        <button
          type="button"
          onClick={() => {
            setPaused(playing);
            toggle();
          }}
          aria-label={playing ? t('training.phases.pause', 'Pause') : t('training.phases.play', 'Play')}
          className="absolute bottom-1 left-2 flex min-h-11 items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
          data-testid="run-phase-pill"
          data-frame={frame + 1}
          data-over={chipOver ? 'true' : undefined}
        >
          <span className="flex items-center gap-1.5 rounded-full border border-white/10 bg-carbon/80 px-2.5 py-1 text-[12px] font-bold leading-none text-white">
            {playing ? <HiPause className="h-3 w-3 text-action" aria-hidden="true" /> : <HiPlay className="h-3 w-3 text-action" aria-hidden="true" />}
            <span>{t('training.run.phase', 'Phase {{n}}/{{total}}', { n: frame + 1, total: count })}</span>
          </span>
        </button>
      )}
      <button
        type="button"
        onClick={() => onBig(true)}
        aria-label={t('training.card.openDiagram', 'Show the picture on the full screen: {{name}}', { name: title })}
        className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-carbon/85 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
        data-testid="run-expand"
      >
        <HiOutlineArrowsPointingOut className="h-5 w-5" aria-hidden="true" />
      </button>
      {big && <DiagramFullscreenViewer diagram={diagram} title={title} lists={lists} onClose={() => onBig(false)} />}
    </div>
  );
}

/** Painopisteet shown on the run view at most; the rest (and the other lists) behind "+N lisää". */
export const RUN_POINTS_MAX = 3;

/** What the run view shows of a harjoite's lists: up to `max` (three) Painopisteet, and how many more there are. */
export function runPoints(lists: readonly PointList[], max = RUN_POINTS_MAX): { shown: string[]; more: number } {
  const goals = lists.find((l) => l.kind === 'goals')?.points ?? [];
  const shown = goals.slice(0, Math.max(0, max));
  const more = lists.reduce((n, l) => n + l.points.length, 0) - shown.length;
  return { shown, more };
}

/** Up to three Painopisteet with orange number discs, two lines each; "+N lisää" opens them all. */
function RunPoints({ t, lists, max, lines, onMore }: { t: T; lists: PointList[]; max: number; lines: 1 | 2; onMore: () => void }) {
  const { shown, more } = runPoints(lists, max);
  if (shown.length === 0 && more === 0) return null;
  return (
    <div className="flex flex-shrink-0 flex-col gap-1" data-testid="run-points">
      {shown.length > 0 && (
        <ol className="flex flex-col gap-1">
          {shown.map((p, i) => (
            <li key={i} className="flex items-start gap-2 text-[15px] font-medium leading-[1.3] text-ink">
              <span
                aria-hidden="true"
                className="mt-px flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-action font-display text-[12px] font-extrabold text-on-action"
              >
                {i + 1}
              </span>
              <span className={`${lines === 1 ? 'line-clamp-1' : 'line-clamp-2'} min-w-0 flex-1 break-words`}>{p}</span>
            </li>
          ))}
        </ol>
      )}
      {more > 0 && (
        <button
          type="button"
          onClick={onMore}
          className="-my-1.5 flex min-h-9 items-center self-start rounded-full pl-7 pr-2 text-[14px] font-bold text-action focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
          data-testid="run-points-more"
        >
          {t('training.run.morePoints', '+{{count}} more', { count: more })}
        </button>
      )}
    </div>
  );
}

/**
 * How the run view's text gives way on a short screen or with a larger text size (r30, the
 * verifier's FAIL 1): the picture shrinks first, down to RUN_HERO_MIN_H; then step by step the
 * Painopisteet take one line each, fewer of them, none ("+N lisää" counts the rest), and the
 * name one line. The text never runs under the clock row.
 */
export const RUN_FIT_STEPS: readonly { points: number; lines: 1 | 2; nameLines: 1 | 2 }[] = [
  { points: RUN_POINTS_MAX, lines: 2, nameLines: 2 },
  { points: RUN_POINTS_MAX, lines: 1, nameLines: 2 },
  { points: 2, lines: 1, nameLines: 2 },
  { points: 1, lines: 1, nameLines: 2 },
  { points: 0, lines: 1, nameLines: 2 },
  { points: 0, lines: 1, nameLines: 1 },
];

/**
 * The countdown's size, the same in every run view (r36: one clock layout - the ordinary, the
 * break and the rasti view): centred, as large as 120 px, 32 % of the width, 13 % of the height.
 * "→ 19:02" (and "+1 min") sit centred under it, so nothing beside it limits its width.
 */
export const RUN_CLOCK_FONT = 'min(120px, 32vw, 13dvh)';

const minutesChip = (t: T, minutes: number) => (
  <span
    className="mt-0.5 flex-shrink-0 whitespace-nowrap rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-0.5 text-[14px] font-semibold tabular-nums text-ink-2"
    data-testid="run-minutes"
  >
    {t('training.drills.minutesShort', '{{n}} min', { n: minutes }).replace(/ /g, ' ')}
  </span>
);

/** A round control of the bottom row: 48 px, giving way down to 44 px before Seuraava does (r30). */
/** The run views' round buttons (⏮, ⏹, ⏭): shared with the rasti view (r35 rule 13). */
export const ROUND_SHAPE = 'flex aspect-square w-[48px] min-w-[44px] shrink items-center justify-center rounded-full';
export const ROUND_BTN = `${ROUND_SHAPE} border border-white/10 bg-surface-2 text-ink disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action`;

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
  /**
   * Aktiivinen aika (owner 2026-12-18; r36 T32 variant A): the live measurement. The big bottom
   * button is the measurement button (Tauko / Jatka; in a plan break "Seuraava: <next>"), Seuraava
   * is the small ⏭, and the status line sits right above the row. Tauko stops only this clock; the
   * countdown runs on (Q2). Without it (an old timer) the row is stop, previous and a big Seuraava.
   */
  active?: { live: LiveActiveTime; now: number; onToggle: () => void; overdue: boolean; target: boolean };
  /** The next line's name when it is not the next block's own (a rasti section: "Rastit · 3 × 8 min"). */
  nextName?: string;
  /** The same, short, for a break's big button ("Seuraava: Rastit 2"). */
  nextShortName?: string;
  /**
   * The next block opens a rasti set: a break previews the whole set (its title and its rastit),
   * not the set's first rasti as if it were a drill of its own (r36 owner review).
   */
  nextSet?: { title: string; rounds: string; stations: ActivityBlock[] };
}

export default function PracticeRun({ session, timer, status, covered, onNext, onPrevious, onAddMinute, onStop, active, nextName, nextShortName, nextSet }: PracticeRunProps) {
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

  // What the middle shows: the harjoite on now, or on a break the next one (set it up meanwhile);
  // a rasti set next shows as the set (its rastit), never as its first rasti alone.
  const setNext = isBreak && nextSet ? nextSet : null;
  const shownName = isBreak ? (setNext ? setNext.title : (nextRun?.name ?? name)) : name;
  const shownItem: DrillCopy | null = isBreak ? (setNext ? null : (nextRun?.item ?? null)) : item;
  const lists = pointListsOf(shownItem);
  const shownKey = isBreak ? `next-${nextIndex}` : `${index}-${status.round ?? 0}`;
  // The full screen (the picture's ⛶ and "+N lisää"): closed when the harjoite changes.
  const [bigKey, setBigKey] = useState<string | null>(null);
  const big = bigKey === shownKey;
  const setBig = (open: boolean) => setBigKey(open ? shownKey : null);

  const clockText = formatSeconds(remaining);
  const rotationText =
    status.secondsToRotation !== null ? t('training.card.nextRotation', 'Next change {{time}}', { time: formatSeconds(status.secondsToRotation) }) : null;

  // The text gives way when the screen is short (RUN_FIT_STEPS): measured after each render,
  // one step at a time until nothing runs under the clock row; from the top again for the
  // next harjoite or a new screen size.
  const nowRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState('');
  useEffect(() => {
    const onResize = () => setView(`${window.innerWidth}x${window.innerHeight}`);
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const fitKey = `${shownKey}|${view}|${rotationText !== null ? 'r' : ''}`;
  const [fitState, setFitState] = useState({ key: '', step: 0 });
  const fitStep = fitState.key === fitKey ? fitState.step : 0;
  const fit = RUN_FIT_STEPS[fitStep];

  useLayoutEffect(() => {
    const el = nowRef.current;
    if (!el) return;
    // Measured from the DOM (what the browser laid out), so it runs after the render.
    const check = () => {
      if (fitStep < RUN_FIT_STEPS.length - 1 && el.scrollHeight > el.clientHeight + 1) setFitState({ key: fitKey, step: fitStep + 1 });
    };
    check();
  }, [fitKey, fitStep, lists, name, isBreak, index]);

  const progress = (
    <div className="flex flex-shrink-0 flex-col gap-1.5 px-4 pt-2 pb-2" data-testid="run-top">
      <div className="flex gap-1.5" role="presentation" data-testid="run-progress">
        {blocks.map((b, i) => {
          const brk = isBreakBlock(b);
          const state = i < index ? 'done' : i === index ? 'on' : 'todo';
          const bg = state === 'todo' ? 'rgb(255 255 255 / 0.12)' : brk ? BREAK_BLUE : 'var(--color-action)';
          return (
            <span
              key={b.id}
              className="relative h-1.5 overflow-hidden rounded-full"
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
      <div className="flex items-baseline justify-between gap-3 text-[12px] font-bold uppercase tracking-[0.14em]">
        <span className={`whitespace-nowrap ${isBreak ? 'text-sky-400' : 'text-ink'}`} data-testid="run-ordinal">
          {ordinal ? (
            <>
              {t('training.run.drillWord', 'Drill')} {ordinal.n} <span className="text-ink-3">/ {ordinal.total}</span>
            </>
          ) : (
            t('training.run.break', 'Break')
          )}
        </span>
        <span className="text-right text-ink-3" data-testid="run-ends">
          {t('training.run.practiceEnds', 'Practice ends {{time}}', { time: clockOf(sessionEndsAt(timer, blocks)) })}
        </span>
      </div>
    </div>
  );

  const hero = shownItem?.diagram ? (
    <RunHero key={shownKey} t={t} title={shownName} diagram={shownItem.diagram} lists={lists} big={big} onBig={setBig} />
  ) : (
    // No picture: the free room stays empty (a break shows its drop there), the rest keeps its place.
    <div className="flex min-h-0 flex-1 items-center justify-center" data-testid="run-hero-empty">
      {isBreak && (
        <span className="flex h-20 w-20 items-center justify-center rounded-[22px] border border-sky-400/40 bg-sky-400/15 text-sky-400">
          <BreakDropIcon className="h-10 w-10" />
        </span>
      )}
      {big && <PointListsViewer title={shownName} lists={lists} onClose={() => setBig(false)} />}
    </div>
  );

  const nextLine = (
    // r38 A18: read at arm's length on the pitch - the next name 20 px bold, its label 13 px (were 15 / 12).
    <div className="flex flex-shrink-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-[12px] border border-white/10 bg-surface/80 px-3 py-2" data-testid="run-next">
      <span className={`whitespace-nowrap text-[13px] font-bold uppercase tracking-[0.06em] ${nextBreak ? 'text-sky-400' : 'text-action'}`}>
        {next ? t('training.run.nextAt', 'Next {{time}}', { time: blockEnd }) : t('training.run.endsAt', 'Practice ends {{time}}', { time: blockEnd })}
      </span>
      {/* The name keeps a readable width: it moves under the label (2 lines) rather than shrink to "Juomat…". */}
      <span className="line-clamp-2 min-w-0 flex-[1_1_7rem] break-words font-display text-[20px] font-extrabold leading-[1.1] text-ink" data-testid="run-next-text">
        {next && nextRun ? (nextName ?? nextRun.name) : t('training.run.lastDrill', 'Last drill')}
      </span>
    </div>
  );

  // Aktiivinen aika (r36 T32 variant A): what the big button does now. In the plan's own break it is
  // "Seuraava: <next>" (= ⏭: the break ends early, the next drill and the measurement start).
  const measureAction: MeasureAction | null = !active
    ? null
    : openPauseKind(active.live) === 'break' && !last && nextRun
      ? { kind: 'next', name: nextShortName ?? nextName ?? nextRun.name }
      : isPaused(active.live)
        ? { kind: 'resume' }
        : { kind: 'pause' };

  // "→ 19:02": the drill's end, centred under the clock (the same place as in the rasti view).
  const arrowLine = (
    <p
      className="whitespace-nowrap text-[16px] font-medium leading-none text-ink-3"
      aria-label={t('training.run.drillEndsAt', 'Drill ends {{time}}', { time: blockEnd })}
      data-testid="run-caption"
    >
      <span aria-hidden="true">→ </span>
      <span className="font-display text-[20px] font-extrabold text-ink" aria-hidden="true">
        {blockEnd}
      </span>
    </p>
  );

  return (
    <RunShell label={session.theme || t('training.sessions.untitled', 'Practice session')} testId="practice-card" bodyTestId="practice-run" covered={covered} fixed>
      {progress}

      {/* overflow-hidden: the last guard - whatever still does not fit is cut, never drawn over the clock. */}
      <div
        ref={nowRef}
        // A break before a rasti set: the preview still gives way (its rows scroll) when the room is short.
        // r38 A20: before a rasti set the break row and the preview sit together at the top (16 px
        // apart), and the clock is centred in the room left under them (card-timer grows).
        className={`flex min-h-0 flex-col overflow-hidden ${setNext ? 'flex-[0_1_auto]' : 'flex-1'}`}
        data-testid="run-now"
        data-break={isBreak ? 'true' : undefined}
        data-index={index}
        data-fit={fitStep}
      >
        {isBreak && (
          // The break itself: one slim row (its name and minutes); the room below shows what comes next.
          <div className="mx-4 mb-2 flex flex-shrink-0 items-center gap-2.5 rounded-[14px] border border-sky-400/30 bg-sky-400/10 px-3 py-2" data-testid="run-break">
            <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-[10px] border border-sky-400/40 bg-sky-400/15 text-sky-400">
              <BreakDropIcon className="h-5 w-5" />
            </span>
            <h3 className={`${fit.nameLines === 1 ? 'line-clamp-1' : 'line-clamp-2'} min-w-0 flex-1 break-words font-display text-[22px] font-extrabold leading-[1.08] text-ink`} data-testid="run-name">
              {name}
            </h3>
            {minutesChip(t, blockMinutes(block))}
          </div>
        )}
        {isBreak && next && (
          // What comes after the break, with its start time: the set-up while the players drink.
          <p className={`mx-4 mb-1.5 flex-shrink-0 text-[12px] font-bold uppercase tracking-[0.14em] text-action ${setNext ? 'mt-2' : ''}`} data-testid="run-break-next-label">
            {t('training.run.nextAt', 'Next {{time}}', { time: blockEnd })}
          </p>
        )}
        {setNext ? (
          <div className="flex min-h-0 flex-[0_1_auto] flex-col gap-2 px-4" data-testid="run-break-next-set">
            <div className="flex flex-shrink-0 items-baseline gap-2">
              <h4 className="min-w-0 flex-1 break-words font-display text-[20px] font-extrabold leading-[1.1] text-ink" data-testid="run-break-next-name">
                {setNext.title}
              </h4>
              <span className="flex-shrink-0 whitespace-nowrap text-[15px] font-bold text-ink-2">{setNext.rounds}</span>
            </div>
            <ul className="flex min-h-0 flex-col gap-2 overflow-y-auto">
              {setNext.stations.map((st, n) => (
                // The same row as the rasti run's list, compact (r36 owner review: was ~440 px each).
                <StationRow
                  key={st.id}
                  kicker={t('training.rasti.rastiN', 'Station {{n}}', { n: n + 1 })}
                  name={runBlockName(t, st)}
                  diagram={st.diagram}
                  size="preview"
                  testId="run-break-next-station"
                />
              ))}
            </ul>
          </div>
        ) : (
          <>
            {isBreak && shownItem?.diagram ? (
              <div className="relative flex min-h-0 flex-1 flex-col" data-testid="run-break-next">
                {hero}
              </div>
            ) : (
              // r38 A2: the slot never shrinks under the picture's own least height, so the name below
              // can never slide over it (at 360 px with 150 % text it did by 16 px).
              <div className="relative flex min-h-0 flex-1 flex-col" style={{ minHeight: shownItem?.diagram ? RUN_HERO_MIN_H : undefined }}>
                {hero}
              </div>
            )}

            <div className="flex flex-shrink-0 flex-col gap-2 px-4 pt-2.5">
              {isBreak ? (
                nextRun && (
                  <div className="flex items-start gap-2.5">
                    <h4 className={`${fit.nameLines === 1 ? 'line-clamp-1' : 'line-clamp-2'} min-w-0 flex-1 break-words font-display text-[20px] font-extrabold leading-[1.1] text-ink`} data-testid="run-break-next-name">
                      {nextRun.name}
                    </h4>
                    {next && minutesChip(t, blockMinutes(next))}
                  </div>
                )
              ) : (
                <div className="flex items-start gap-2.5">
                  <h3 className={`${fit.nameLines === 1 ? 'line-clamp-1' : 'line-clamp-2'} min-w-0 flex-1 break-words font-display text-[24px] font-extrabold leading-[1.08] text-ink`} data-testid="run-name">
                    {name}
                  </h3>
                  {minutesChip(t, minutes)}
                </div>
              )}
              <RunPoints t={t} lists={lists} max={fit.points} lines={fit.lines} onMore={() => setBig(true)} />
              {/* A break says "Seuraavaksi" above its preview already; the line is for the drills. */}
              {!(isBreak && next) && nextLine}
            </div>
          </>
        )}
      </div>

      <div className={`flex flex-col gap-2 px-4 pt-1.5 pb-3 ${setNext ? 'flex-1' : 'flex-shrink-0'}`} aria-hidden={covered ? true : undefined} data-testid="card-timer">
        {/* The clock (r36: one layout in every run view): the big countdown centred, "→ 19:02" and a
            small "+1 min" centred under it; a groups part's "Vaihtoon 2:10" under those. */}
        <div className={`flex flex-col items-center ${setNext ? 'my-auto' : ''}`} aria-live="off" data-testid="run-clock">
          <p
            className={`whitespace-nowrap text-center font-display font-extrabold leading-[0.95] tabular-nums tracking-tight transition-colors ${warning ? 'text-action' : 'text-ink'}`}
            style={{ fontSize: RUN_CLOCK_FONT }}
            data-testid="timer-remaining"
            data-warning={warning ? 'true' : undefined}
          >
            {clockText}
          </p>
          <div className="mt-1.5 flex items-center justify-center gap-3" data-testid="run-clock-under">
            {arrowLine}
            <button
              type="button"
              onClick={onAddMinute}
              aria-label={t('training.run.addMinuteLabel', 'One more minute for this drill')}
              className="flex h-10 flex-shrink-0 items-center justify-center whitespace-nowrap rounded-full border border-white/10 bg-surface-2 px-3.5 font-display text-[18px] font-extrabold leading-none text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
              data-testid="timer-add-minute"
            >
              {t('training.run.addMinute', '+1 min')}
            </button>
          </div>
          {rotationText !== null && (
            <p className="mt-1 whitespace-nowrap text-[14px] font-bold leading-tight text-action" data-testid="timer-rotation">
              {rotationText}
            </p>
          )}
        </div>
        {active && <MeasureLine t={t} live={active.live} now={active.now} target={active.target} overdue={active.overdue} breakName={isBreak ? name : undefined} />}
        {/* One row: stop, previous, the big button and (with a measurement) the small ⏭. The big label is
            never cut (r30): the round buttons give way first (to 44 px), then its padding and size. */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onStop}
            aria-label={t('training.card.stop', 'End the practice')}
            className={`${ROUND_SHAPE} border-2 border-loss/70 bg-loss/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action`}
            data-testid="timer-stop"
          >
            <span className="block h-3.5 w-3.5 rounded-[3px] bg-loss" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onPrevious}
            disabled={index === 0}
            aria-label={t('training.run.previous', 'Previous drill')}
            className={ROUND_BTN}
            data-testid="timer-previous"
          >
            <MdSkipPrevious className="h-[28px] w-[28px]" aria-hidden="true" />
          </button>
          {active && measureAction ? (
            <>
              <MeasureButton t={t} action={measureAction} onClick={measureAction.kind === 'next' ? onNext : active.onToggle} />
              {/* In a planned break the big "⏭ Seuraava: X" already moves on - the same as the small ⏭ -
                  so the small one is left out (r36 owner review); the big button takes its room. */}
              {measureAction.kind !== 'next' && <button
                type="button"
                onClick={onNext}
                aria-label={last ? t('training.card.finish', 'Finish') : t('training.card.next', 'Next drill')}
                className={ROUND_BTN}
                data-testid="timer-next"
              >
                <MdSkipNext className="h-[28px] w-[28px]" aria-hidden="true" />
              </button>}
            </>
          ) : (
            <button
              type="button"
              onClick={onNext}
              aria-label={last ? undefined : t('training.card.next', 'Next drill')}
              className="s1-primary flex h-[56px] min-w-0 flex-1 items-center justify-center gap-[8px] rounded-full px-[12px] font-display font-extrabold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              style={{ fontSize: 'clamp(18px, 6vw, 22px)' }}
              data-testid="timer-next"
            >
              <span className="whitespace-nowrap text-center">{last ? t('training.card.finish', 'Finish') : t('training.card.nextShort', 'Next')}</span>
              <MdSkipNext className="-mx-[7px] h-[28px] w-[28px] flex-shrink-0" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </RunShell>
  );
}
