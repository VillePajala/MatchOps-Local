'use client';

import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiOutlineArrowsPointingOut, HiOutlineUser, HiPlay } from 'react-icons/hi2';
import { MdSkipNext, MdSkipPrevious } from 'react-icons/md';
import { useHardwareBackSubLevel } from '@/hooks/useModalHardwareBack';
import { DiagramFullscreenViewer, FitPic, PointListsViewer, StationRow } from './DiagramFullscreen';
import { BREAK_BLUE, ROUND_BTN, ROUND_SHAPE, RUN_CLOCK_FONT, RunShell, runBlockName } from './PracticeRun';
import { formatSeconds, type PracticeTimer, type TimerStatus } from './practiceCardLogic';
import { blockEndsAt, clockOf, isBreakBlock, sessionEndsAt } from './practiceRun';
import { isPaused, openPauseKind, showsActiveTarget, type LiveActiveTime } from './activeTime';
import { MeasureButton, MeasureLine } from './ActiveTimeViews';
import { rastiSections, roundsText, setName, setNumber, setTitle, type RastiSection } from './rasti';
import { blockMinutes, pointListsOf, type ActivityBlock, type TrainingSession } from './types';

/**
 * The run view of a rasti section (owner-approved mock 2026-12-17/18, pictures
 * 05-10): the groups do the rastit at the same time; one countdown per round
 * ("Kierros 2 / 3 · vaihtoon"), amber in the last minute, "VAIHTO!" on the
 * whole screen when a round ends (with "Aloita kierros N" on it too), then the change ("Vaihto"): the active-time
 * clock pauses until the coach presses "Aloita kierros N" (Q5, owner
 * 2026-12-18: never by itself; after 3 min "Mittaus on yhä tauolla"). Round 1
 * of a set is announced by the new-set cue and pauses the same way (groups are
 * formed). The round's countdown never waits (Q2): the change shortens the
 * round and the set ends on time. ⏮ / ⏭ move a round (r35 rule 13). "Oma"
 * shows the rasti the coach leads, big.
 *
 * Each rasti is one block of the run timer (PracticeCard owns the timer and the
 * live measurement; this view shows them).
 */

/** The last minute of a round: the countdown turns amber (picture 06). */
export const RASTI_WARNING_SECONDS = 60;
/** How long "VAIHTO!" / the new-set cue covers the screen unless closed or the round is started from it. */
export const RASTI_FLASH_MS = 8000;

const MINE_KEY = 'matchops.training.rastiMine.';

export interface RastiRunProps {
  session: TrainingSession;
  section: RastiSection;
  timer: PracticeTimer;
  status: TimerStatus;
  live: LiveActiveTime | null;
  now: number;
  ageGroup?: string;
  covered: boolean;
  /** The cue on the whole screen: "VAIHTO!" at a round change, the new-set cue at round 1 (rules 14-15). */
  cue: 'change' | 'setStart' | null;
  onCueClose: () => void;
  /** The open pause has waited for the coach 3 min: the status line turns orange (r36: one reminder rule). */
  pauseOverdue: boolean;
  onToggleActive: () => void;
  /** "Aloita kierros N": the change is over, the clock runs again. */
  onStartRound: () => void;
  /** ⏭: this round ends now (the next one follows with its change); on the last round, the block after the set. */
  onNext: () => void;
  /** ⏮: the previous round from its start (no cue, no change pause); from round 1, the block before the set. */
  onPrevious: () => void;
  onStop: () => void;
}

/**
 * The cue on the whole screen ("VAIHTO!", the new-set cue). Owner 2026-12-30: "Aloita kierros N" is
 * here too - a coach tapped the orange screen, believed the round had begun, and the measurement
 * stood still. Only the two buttons do anything; a tap elsewhere does nothing. `onStart` is absent
 * when no measurement waits for the round (an old timer): then only "Sulje".
 */
function CueScreen({ round, onStart, onClose, testId, set, children }: { round: number; onStart?: () => void; onClose: () => void; testId: string; set?: number; children: React.ReactNode }) {
  const { t } = useTranslation();
  const focus = 'focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white';
  return (
    <div className="absolute inset-0 z-10 flex flex-col overflow-y-auto bg-action px-5 pb-[max(20px,env(safe-area-inset-bottom))] text-center text-on-action" data-testid={testId} data-set={set}>
      <div className="flex flex-1 flex-col items-center justify-center gap-3 py-6" role="status">
        {children}
      </div>
      <div className="flex flex-shrink-0 flex-col items-center gap-1.5">
        {onStart && (
          <button
            type="button"
            onClick={onStart}
            className={`flex min-h-[72px] w-full items-center justify-center gap-2.5 rounded-full bg-carbon px-4 font-display text-[26px] font-extrabold leading-tight text-white shadow-[0_12px_24px_-10px_rgb(60_25_0/0.7)] ${focus}`}
            data-testid="rasti-cue-start"
          >
            <HiPlay className="h-6 w-6 flex-shrink-0 text-action" aria-hidden="true" />
            {t('training.rasti.startRound', 'Start round {{n}}', { n: round })}
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          className={`min-h-11 rounded-full px-6 text-[16px] font-bold underline underline-offset-4 ${focus}`}
          data-testid="rasti-cue-close"
        >
          {t('common.close', 'Close')}
        </button>
      </div>
    </div>
  );
}

export default function RastiRun({
  session,
  section,
  timer,
  status,
  live,
  now,
  ageGroup,
  covered,
  cue,
  onCueClose,
  pauseOverdue,
  onToggleActive,
  onStartRound,
  onNext,
  onPrevious,
  onStop,
}: RastiRunProps) {
  const { t } = useTranslation();
  const { blocks } = session;
  const rastit = blocks.slice(section.first, section.last + 1) as ActivityBlock[];
  const rounds = rastit.length;
  const round = status.blockIndex - section.first + 1;
  // r35 rule 21: each round's own minutes (old data may be uneven).
  const minutes = blockMinutes(rastit[Math.min(rastit.length - 1, Math.max(0, round - 1))]);
  const laterMinutes = rastit.slice(round).reduce((sum, b) => sum + blockMinutes(b), 0);
  const name = setName(t, blocks, section.id);
  // The set's place among several (null with one set): the new-set cue's kicker.
  const setK = setNumber(blocks, section.id);
  const setCount = rastiSections(blocks).length;
  const remaining = Math.max(0, status.remainingSeconds);
  const warn = remaining <= RASTI_WARNING_SECONDS;
  const endMs = blockEndsAt(timer, blocks);
  const changeAt = clockOf(endMs);
  const after = blocks[section.last + 1];
  // The section's end: this round's end and the rounds left (fixed, never moved by a pause).
  const afterAt = clockOf(endMs + laterMinutes * 60_000);
  const target = showsActiveTarget(ageGroup);
  const paused = !!live && isPaused(live);
  const openKind = live ? openPauseKind(live) : null;
  // A set start or a change waits for "Aloita kierros N" (Q5). The round's countdown stays on screen
  // all the while (r36 T32: it is never replaced); how long the change has lasted is in the status line.
  const changing = openKind === 'rastiStart' || openKind === 'rastiChange';

  const [mineId, setMineIdState] = useState<string | null>(() => {
    try {
      return typeof window === 'undefined' ? null : window.localStorage.getItem(MINE_KEY + session.id);
    } catch {
      return null;
    }
  });
  const setMineId = (id: string | null) => {
    setMineIdState(id);
    try {
      if (id) window.localStorage.setItem(MINE_KEY + session.id, id);
      else window.localStorage.removeItem(MINE_KEY + session.id);
    } catch {
      // Storage unavailable: the choice holds for this view.
    }
  };
  const mine = rastit.find((s) => s.id === mineId);
  // r38 A21: Oma rasti's coaching points show two lines each; a tap opens them whole.
  const [minePointsOpen, setMinePointsOpen] = useState(false);
  const [bigId, setBigId] = useState<string | null>(null);
  const big = rastit.find((s) => s.id === bigId);

  // The cue closes by itself after a while; device back closes it first (rule 18).
  useEffect(() => {
    if (!cue) return;
    const id = window.setTimeout(onCueClose, RASTI_FLASH_MS);
    return () => window.clearTimeout(id);
  }, [cue, onCueClose]);
  useHardwareBackSubLevel(!!cue, onCueClose);
  /** "Aloita kierros N" on the cue: the round starts and the cue goes, in one tap. */
  const startFromCue = () => {
    onStartRound();
    onCueClose();
  };

  const rastiName = (s: ActivityBlock) => runBlockName(t, s);
  const rastiNo = (s: ActivityBlock) => rastit.indexOf(s) + 1;

  const top = (
    <div className="flex flex-shrink-0 flex-col gap-1.5 px-4 pt-2 pb-1" data-testid="run-top">
      <div className="flex gap-1.5" role="presentation" data-testid="run-progress">
        {blocks.map((b, i) => {
          if (i > section.first && i <= section.last) return null;
          const inSection = i === section.first;
          const brk = isBreakBlock(b);
          const state = i < section.first ? 'done' : inSection ? 'on' : 'todo';
          const min = inSection ? rastit.reduce((sum, r) => sum + blockMinutes(r), 0) : blockMinutes(b);
          return (
            <span
              key={b.id}
              className="relative flex h-1.5 gap-[3px] overflow-hidden rounded-full"
              style={{
                flexGrow: Math.max(1, min),
                flexBasis: 0,
                background: state === 'on' ? 'transparent' : state === 'done' ? 'var(--color-action)' : brk ? BREAK_BLUE : 'rgb(255 255 255 / 0.12)',
                opacity: state === 'done' ? 0.55 : brk ? 0.45 : 1,
              }}
              data-testid="run-segment"
              data-state={state}
            >
              {inSection &&
                rastit.map((s, r) => (
                  <span
                    key={s.id}
                    className="relative h-full flex-1 overflow-hidden rounded-full"
                    style={{ background: r + 1 < round ? 'var(--color-action)' : 'rgb(255 255 255 / 0.12)', opacity: r + 1 < round ? 0.55 : 1 }}
                  >
                    {r + 1 === round && (
                      <span
                        className="absolute inset-y-0 left-0 rounded-full bg-action"
                        style={{ width: `${Math.min(100, Math.max(8, (status.elapsedSeconds / Math.max(1, status.elapsedSeconds + remaining)) * 100))}%` }}
                      />
                    )}
                  </span>
                ))}
            </span>
          );
        })}
      </div>
      <div className="flex items-baseline justify-between gap-3 text-[12px] font-bold uppercase tracking-[0.14em]">
        <span className="whitespace-nowrap text-ink" data-testid="rasti-title">
          {name} <span className="text-ink-3">· {roundsText(t, blocks, section)}</span>
        </span>
        <span className="text-right text-ink-3" data-testid="run-ends">
          {t('training.rasti.ends', 'Ends {{time}}', { time: clockOf(sessionEndsAt(timer, blocks)) })}
        </span>
      </div>
    </div>
  );

  const roundDots = (
    <span className="flex items-center gap-1.5" aria-hidden="true">
      {rastit.map((s, r) => (
        <span key={s.id} className={`h-2.5 w-2.5 rounded-full ${r + 1 < round ? 'bg-action/55' : r + 1 === round ? 'bg-action' : 'bg-white/15'}`} />
      ))}
    </span>
  );

  const roundLabel = warn
      ? t('training.rasti.roundWarn', 'Round {{n}} / {{total}}', { n: round, total: rounds })
      : t('training.rasti.round', 'Round {{n}} / {{total}} · to the change', { n: round, total: rounds });

  const bigClock = (
    <div className="flex flex-shrink-0 flex-col items-center px-4" data-testid="rasti-clock">
      <span
        className={`text-center text-[13px] font-bold uppercase tracking-[0.14em] ${warn ? 'text-action' : 'text-ink-2'}`}
        data-testid="rasti-round"
      >
        {roundLabel}
      </span>
      <span
        className={`whitespace-nowrap font-display font-extrabold leading-[0.95] tabular-nums tracking-tight ${warn ? 'text-action' : 'text-ink'}`}
        style={{ fontSize: RUN_CLOCK_FONT }}
        data-testid="timer-remaining"
        data-warning={warn ? 'true' : undefined}
      >
        {formatSeconds(remaining)}
      </span>
      <span className="mt-1.5 flex items-center gap-3 text-[16px] font-medium leading-none text-ink-3">
        {roundDots}
        <span aria-label={t('training.run.drillEndsAt', 'Drill ends {{time}}', { time: changeAt })}>
          <span aria-hidden="true">→ </span>
          <span className="font-display text-[20px] font-extrabold text-ink" aria-hidden="true">
            {changeAt}
          </span>
        </span>
      </span>
    </div>
  );

  // A rasti row (StationRow, shared with the break's preview). The coach's own rasti (r36 owner):
  // picking one is a small outlined person button on each row - no claim on every row; the one picked
  // is shown big with the "Oma rasti" chip. One at a time; "Näytä kaikki" clears it.
  const rastiRow = (s: ActivityBlock, small = false) => (
    <StationRow
      key={s.id}
      kicker={t('training.rasti.rastiN', 'Station {{n}}', { n: rastiNo(s) })}
      name={rastiName(s)}
      diagram={s.diagram}
      onOpen={() => setBigId(s.id)}
      openLabel={t('training.rasti.bigTitle', 'Station {{n}} · {{name}}', { n: rastiNo(s), name: rastiName(s) })}
      size={small ? 'small' : 'list'}
      control={
        !small && (
          <button
            type="button"
            onClick={() => setMineId(s.id)}
            aria-label={t('training.rasti.mineLabel', 'Mark as my station: {{name}}', { name: rastiName(s) })}
            aria-pressed={false}
            className="relative flex h-[28px] w-[28px] flex-shrink-0 items-center justify-center rounded-full border border-white/20 text-ink-3 before:absolute before:-inset-2 before:content-[''] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
            data-testid="rasti-mine"
          >
            <HiOutlineUser className="h-[15px] w-[15px]" aria-hidden="true" />
          </button>
        )
      }
    />
  );

  // Straight into another set: "Rastit 2 · 4 × 8 min" (rule 16).
  const afterSection = rastiSections(blocks).find((s) => s.first === section.last + 1) ?? null;
  const nextLine = after && (
    // r38 A18: the same readable next line as the drill view (20 px name, 13 px label).
    <div className="mx-4 flex flex-shrink-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-[12px] border border-white/10 bg-surface/80 px-3 py-2" data-testid="run-next">
      <span className={`whitespace-nowrap text-[13px] font-bold uppercase tracking-[0.06em] ${isBreakBlock(after) ? 'text-sky-400' : 'text-action'}`}>
        {t('training.rasti.after', 'After the stations {{time}}', { time: afterAt })}
      </span>
      {/* The name keeps a readable width: it moves under the label rather than shrink to "Juomat…". */}
      <span className="line-clamp-2 min-w-0 flex-[1_1_7rem] break-words font-display text-[20px] font-extrabold leading-[1.1] text-ink" data-testid="run-next-text">
        {afterSection ? setTitle(t, blocks, afterSection) : runBlockName(t, after)}
      </span>
    </div>
  );


  const controls = (
    <div className="flex flex-shrink-0 items-center gap-2 px-4 pt-2 pb-3" data-testid="card-timer">
      <button
        type="button"
        onClick={onStop}
        aria-label={t('training.card.stop', 'End the practice')}
        className={`${ROUND_SHAPE} border-2 border-loss/70 bg-loss/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action`}
        data-testid="timer-stop"
      >
        <span className="block h-3.5 w-3.5 rounded-[3px] bg-loss" aria-hidden="true" />
      </button>
      {/* r35 rule 13: ⏮ / ⏭ as in the ordinary run view (a coach who is behind can cut the rastit short). */}
      <button
        type="button"
        onClick={onPrevious}
        disabled={status.blockIndex === 0}
        aria-label={t('training.rasti.previousRound', 'Previous round')}
        className={ROUND_BTN}
        data-testid="timer-previous"
      >
        <MdSkipPrevious className="h-[28px] w-[28px]" aria-hidden="true" />
      </button>
      {live ? (
        <>
          {/* r36 T32 variant A: the measurement button - "Aloita kierros N" for a set start / change, else Tauko / Jatka. */}
          <MeasureButton
            t={t}
            action={changing ? { kind: 'startRound', round } : paused ? { kind: 'resume' } : { kind: 'pause' }}
            onClick={changing ? onStartRound : onToggleActive}
          />
          <button
            type="button"
            onClick={onNext}
            aria-label={round < rounds ? t('training.rasti.nextRound', 'Next round') : t('training.card.next', 'Next drill')}
            className={ROUND_BTN}
            data-testid="timer-next"
          >
            <MdSkipNext className="h-[28px] w-[28px]" aria-hidden="true" />
          </button>
        </>
      ) : (
        // No live measurement (an old timer): the ordinary run's big Seuraava (logic review #11), never a dead Tauko.
        <button
          type="button"
          onClick={onNext}
          aria-label={round < rounds ? t('training.rasti.nextRound', 'Next round') : t('training.card.next', 'Next drill')}
          className="s1-primary flex h-[56px] min-w-0 flex-1 items-center justify-center gap-[8px] rounded-full px-[12px] font-display font-extrabold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          style={{ fontSize: 'clamp(18px, 6vw, 22px)' }}
          data-testid="timer-next"
        >
          <span className="whitespace-nowrap text-center">{t('training.card.nextShort', 'Next')}</span>
          <MdSkipNext className="-mx-[7px] h-[28px] w-[28px] flex-shrink-0" aria-hidden="true" />
        </button>
      )}
    </div>
  );

  return (
    <RunShell label={session.theme || t('training.sessions.untitled', 'Practice session')} testId="practice-card" bodyTestId="practice-run" covered={covered} fixed>
      <div className="contents" data-testid="rasti-run" data-round={round} data-changing={changing ? 'true' : undefined}>
        {warn && !changing && <div className="pointer-events-none absolute inset-0 z-[1] border-[5px] border-action/80" aria-hidden="true" />}
        {top}
        {mine ? (
          <div className="flex min-h-0 flex-1 flex-col gap-2" data-testid="rasti-mine-view">
            {/* Final review B2: the content scrolls with large text; the clock stays in view below it. */}
            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overflow-x-hidden overscroll-contain" data-testid="rasti-mine-scroll">
            <div className="flex items-center justify-between gap-2 px-4 pt-1">
              <span className="flex min-w-0 items-center gap-2">
                <span className="flex h-[26px] flex-shrink-0 items-center gap-[5px] rounded-full bg-action px-[10px] text-[12px] font-bold leading-none text-on-action" data-testid="rasti-mine-marked">
                  <HiOutlineUser className="h-[13px] w-[13px]" aria-hidden="true" />
                  <span className="whitespace-nowrap">{t('training.rasti.mineShort', 'My station')}</span>
                </span>
                <span className="min-w-0 truncate text-[12px] font-bold uppercase tracking-[0.14em] text-action">{t('training.rasti.rastiN', 'Station {{n}}', { n: rastiNo(mine) })}</span>
              </span>
            </div>
            {/* Final review B2: the wrapper keeps the picture's 96 px floor (it shrank below it and the picture covered the
                name); the view scrolls instead when the text is large. */}
            <div className="relative flex min-h-[96px] flex-1 flex-col">
              {mine.diagram ? <FitPic diagram={mine.diagram} label={rastiName(mine)} minH={96} /> : <div className="min-h-[96px] flex-1 bg-carbon" />}
              <button
                type="button"
                onClick={() => setBigId(mine.id)}
                aria-label={t('training.card.openDiagram', 'Show the picture on the full screen: {{name}}', { name: rastiName(mine) })}
                className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-carbon/85 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
              >
                <HiOutlineArrowsPointingOut className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="flex flex-shrink-0 flex-col gap-1 px-4">
              <h3 className="line-clamp-2 break-words font-display text-[24px] font-extrabold leading-[1.08] text-ink">{rastiName(mine)}</h3>
              <button
                type="button"
                onClick={() => setMinePointsOpen((o) => !o)}
                aria-expanded={minePointsOpen}
                className="rounded-[8px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                data-testid="rasti-mine-points"
              >
                <ol className="flex flex-col gap-1">
                  {(pointListsOf(mine).find((l) => l.kind === 'goals')?.points ?? []).slice(0, 2).map((p, i) => (
                    <li key={i} className="flex items-start gap-2 text-[15px] font-medium leading-[1.3] text-ink">
                      <span aria-hidden="true" className="mt-px flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-action font-display text-[12px] font-extrabold text-on-action">
                        {i + 1}
                      </span>
                      <span className={`${minePointsOpen ? '' : 'line-clamp-2'} min-w-0 flex-1 break-words`}>{p}</span>
                    </li>
                  ))}
                </ol>
              </button>
            </div>
            <div className="flex flex-shrink-0 items-center justify-between px-4">
              <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-3">{t('training.rasti.others', 'Other stations')}</span>
              <button
                type="button"
                onClick={() => setMineId(null)}
                className="min-h-11 text-[13px] font-bold text-action focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                data-testid="rasti-show-all"
              >
                {t('training.rasti.showAll', 'Show all')}
              </button>
            </div>
            {/* T37: two boxes a row at most (the strip wraps), so each name has room to read whole. */}
            <ul className="flex flex-shrink-0 flex-wrap gap-2 px-4" data-testid="rasti-others">{rastit.map((s) => (s.id === mine.id ? null : rastiRow(s, true)))}</ul>
            </div>
            {/* r38 A21: the same centred clock as every other run view (it sat on the left here). */}
            <div className="flex flex-shrink-0 flex-col justify-center">{bigClock}</div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
            <div className="flex flex-shrink-0 flex-col justify-center py-1">{bigClock}</div>
            <div className="flex flex-shrink-0 items-center justify-between gap-2 px-4">
              <span className="min-w-0 truncate text-[11px] font-bold uppercase tracking-[0.14em] text-ink-3">{t('training.rasti.all', 'All stations')}</span>
            </div>
            <ul className="flex min-h-0 flex-1 flex-col gap-2 px-4">{rastit.map((s) => rastiRow(s))}</ul>
            {nextLine}
          </div>
        )}
        {live && (
          <div className="flex-shrink-0 px-4 pt-2">
            <MeasureLine t={t} live={live} now={now} target={target} overdue={pauseOverdue} />
          </div>
        )}
        {controls}
        {cue === 'change' && (
          <CueScreen round={round} onStart={changing ? startFromCue : undefined} onClose={onCueClose} testId="rasti-flash">
            <span className="text-[14px] font-bold uppercase tracking-[0.18em] opacity-80">
              {t('training.rasti.flashEnded', 'Round {{n}} / {{total}} over', { n: Math.max(1, round - 1), total: rounds })}
            </span>
            <span className="font-display font-extrabold leading-none tracking-tight" style={{ fontSize: 'min(112px, 28vw)' }}>
              {t('training.rasti.flashChange', 'CHANGE!')}
            </span>
            <span className="font-display text-[28px] font-extrabold leading-tight">{t('training.rasti.flashMove', 'Groups to the next station')}</span>
            <span className="mt-2 text-[17px] font-semibold opacity-85">
              {t('training.rasti.flashNext', 'Next round {{n}} / {{total}} · {{min}} min', { n: round, total: rounds, min: minutes })}
            </span>
          </CueScreen>
        )}
        {cue === 'setStart' && (
          // r35 rule 15: round 1 of any set - the groups (= the rastit) are formed; a later set means new groups.
          <CueScreen round={round} onStart={changing ? startFromCue : undefined} onClose={onCueClose} testId="rasti-set-cue" set={setK ?? 1}>
            <span className="text-[14px] font-bold uppercase tracking-[0.18em] opacity-80">
              {/* The first set (or the only one) announces the start; a later one says which of them it is. */}
              {setK === null || setK === 1
                ? t('training.rasti.cueStart', 'STATIONS START')
                : t('training.rasti.cueSetN', 'STATIONS {{k}} / {{total}}', { k: setK, total: setCount })}
            </span>
            <span className="font-display font-extrabold leading-[0.95] tracking-tight" style={{ fontSize: setK !== null && setK > 1 ? 'min(64px, 15vw)' : 'min(96px, 24vw)' }}>
              {setK !== null && setK > 1
                ? t('training.rasti.cueNewGroups', 'New groups: {{n}} groups', { n: rounds })
                : t('training.rasti.cueGroups', '{{n}} groups', { n: rounds })}
            </span>
            <span className="mt-2 text-[17px] font-semibold opacity-85">
              {t('training.rasti.cueLine', '{{n}} stations · {{min}} min a round · groups rotate', { n: rounds, min: minutes })}
            </span>
          </CueScreen>
        )}
        {big &&
          (big.diagram ? (
            <DiagramFullscreenViewer
              diagram={big.diagram}
              title={t('training.rasti.bigTitle', 'Station {{n}} · {{name}}', { n: rastiNo(big), name: rastiName(big) })}
              lists={pointListsOf(big)}
              onClose={() => setBigId(null)}
            />
          ) : (
            <PointListsViewer title={t('training.rasti.bigTitle', 'Station {{n}} · {{name}}', { n: rastiNo(big), name: rastiName(big) })} lists={pointListsOf(big)} onClose={() => setBigId(null)} />
          ))}
      </div>
    </RunShell>
  );
}
