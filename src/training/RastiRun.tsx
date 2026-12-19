'use client';

import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiOutlineArrowsPointingOut, HiOutlineUser, HiPlay } from 'react-icons/hi2';
import { MdSkipNext, MdSkipPrevious } from 'react-icons/md';
import { useHardwareBackSubLevel } from '@/hooks/useModalHardwareBack';
import { HyphenatedText } from '@/components/HyphenatedText';
import { DisplayBoard, TrainingGrassBacking } from './DrillDiagramBoard';
import { DiagramFullscreenViewer, PointListsViewer, fitBoard, useElementSize } from './DiagramFullscreen';
import { BREAK_BLUE, ROUND_BTN, RunShell, runBlockName } from './PracticeRun';
import { formatSeconds, type PracticeTimer, type TimerStatus } from './practiceCard';
import { blockEndsAt, clockOf, isBreakBlock, sessionEndsAt } from './practiceRun';
import { activeStats, isPaused, pausedSince, showsActiveTarget, type LiveActiveTime } from './activeTime';
import { ActiveChip, RunToggle } from './ActiveTimeViews';
import { rastiSections, roundsText, setName, setNumber, setTitle, type RastiSection } from './rasti';
import { blockMinutes, courtOf, pointListsOf, type ActivityBlock, type DrillDiagram, type TrainingSession } from './types';

/**
 * The run view of a rasti section (owner-approved mock 2026-12-17/18, pictures
 * 05-10): the groups do the rastit at the same time; one countdown per round
 * ("Kierros 2 / 3 · vaihtoon"), amber in the last minute, "VAIHTO!" on the
 * whole screen when a round ends, then the change ("Vaihto"): the active-time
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
/** How long "VAIHTO!" / the new-set cue covers the screen unless closed (it also closes on a tap). */
export const RASTI_FLASH_MS = 8000;

const MINE_KEY = 'matchops.training.rastiMine.';

function FitPic({ diagram, label, minH }: { diagram: DrillDiagram; label: string; minH: number }) {
  const [ref, slot] = useElementSize<HTMLDivElement>();
  const fit = fitBoard({ w: slot.w, h: slot.h }, diagram, 120, 40);
  return (
    <div ref={ref} className="relative flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden bg-carbon" style={{ minHeight: minH }}>
      {slot.w > 0 && <TrainingGrassBacking width={slot.w} height={slot.h + 2} court={courtOf(diagram)} />}
      {slot.h > 0 && <DisplayBoard diagram={diagram} boxWidth={fit.boxW} still runoff grass="lines" ariaLabel={label} />}
    </div>
  );
}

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
  /** The rasti pause has lasted 3 min: "Mittaus on yhä tauolla" (Q5). */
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
  const stats = live ? activeStats(live, now) : null;
  const paused = !!live && isPaused(live);
  const since = live ? pausedSince(live) : null;
  const changing = !!live && live.autoPause === 'rastiChange' && since !== null;
  const changeElapsed = changing ? Math.max(0, Math.floor((now - since!) / 1000)) : 0;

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
  const [bigId, setBigId] = useState<string | null>(null);
  const big = rastit.find((s) => s.id === bigId);

  // The cue closes by itself after a while; device back closes it first (rule 18).
  useEffect(() => {
    if (!cue) return;
    const id = window.setTimeout(onCueClose, RASTI_FLASH_MS);
    return () => window.clearTimeout(id);
  }, [cue, onCueClose]);
  useHardwareBackSubLevel(!!cue, onCueClose);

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

  const roundLabel = changing
    ? round === 1
      ? t('training.rasti.groupsTitle', 'Groups to the stations · round 1 / {{total}}', { total: rounds })
      : t('training.rasti.changeTitle', 'Change · next round {{n}} / {{total}}', { n: round, total: rounds })
    : warn
      ? t('training.rasti.roundWarn', 'Round {{n}} / {{total}}', { n: round, total: rounds })
      : t('training.rasti.round', 'Round {{n}} / {{total}} · to the change', { n: round, total: rounds });

  const bigClock = (compact: boolean) => (
    <div className={`flex flex-shrink-0 flex-col ${compact ? 'items-start' : 'items-center'} px-4`} data-testid="rasti-clock">
      <span
        className={`text-[13px] font-bold uppercase tracking-[0.14em] ${compact ? '' : 'text-center'} ${changing ? 'text-sky-300' : warn ? 'text-action' : 'text-ink-2'}`}
        data-testid="rasti-round"
      >
        {roundLabel}
      </span>
      <span
        className={`whitespace-nowrap font-display font-extrabold leading-[0.95] tabular-nums tracking-tight ${changing ? 'text-sky-300' : warn ? 'text-action' : 'text-ink'}`}
        style={{ fontSize: compact ? 'min(76px, 20vw, 9dvh)' : 'min(132px, 34vw, 15dvh)' }}
        data-testid="timer-remaining"
        data-warning={warn ? 'true' : undefined}
      >
        {changing ? formatSeconds(changeElapsed) : formatSeconds(remaining)}
      </span>
      {!compact && (
        <span className="mt-1 flex items-center gap-3 text-[16px] font-medium text-ink-3">
          {changing ? (
            <span
              className={`text-center text-[14px] font-semibold ${pauseOverdue ? 'text-action' : 'text-sky-300/90'}`}
              role={pauseOverdue ? 'status' : undefined}
              data-testid="rasti-paused-note"
              data-overdue={pauseOverdue ? 'true' : undefined}
            >
              {pauseOverdue
                ? t('training.rasti.stillPaused', 'Measuring is still paused')
                : t('training.rasti.pausedNote', 'Measuring is paused. Press Start round {{n}} when the groups are ready.', { n: round })}
            </span>
          ) : (
            <>
              {roundDots}
              <span aria-label={t('training.run.drillEndsAt', 'Drill ends {{time}}', { time: changeAt })}>
                <span aria-hidden="true">→ </span>
                <span className="font-display text-[20px] font-extrabold text-ink" aria-hidden="true">
                  {changeAt}
                </span>
              </span>
            </>
          )}
        </span>
      )}
    </div>
  );

  const rastiRow = (s: ActivityBlock, small = false) => (
    <li key={s.id} className={`drill-card flex min-h-0 overflow-hidden border border-white/10 bg-surface/80 ${small ? 'h-[64px] min-w-0 flex-1' : 'flex-1'}`} data-testid="rasti-row">
      <button
        type="button"
        onClick={() => setBigId(s.id)}
        aria-label={t('training.rasti.bigTitle', 'Station {{n}} · {{name}}', { n: rastiNo(s), name: rastiName(s) })}
        className="flex min-h-0 min-w-0 flex-1 items-stretch text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action"
      >
        <span className={`flex min-h-0 flex-shrink-0 ${small ? 'w-[56px]' : 'w-[44%]'}`}>
          {s.diagram ? <FitPic diagram={s.diagram} label={rastiName(s)} minH={small ? 40 : 56} /> : <span className="flex-1 bg-carbon" />}
        </span>
        <span className={`flex min-w-0 flex-1 flex-col justify-center gap-0.5 py-1.5 ${small ? 'px-2' : 'px-3'}`}>
          <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-action">{t('training.rasti.rastiN', 'Station {{n}}', { n: rastiNo(s) })}</span>
          <span className={`line-clamp-2 hyphens-auto break-words font-display font-extrabold leading-[1.08] text-ink ${small ? 'text-[13px]' : 'text-[19px]'}`}>
            <HyphenatedText text={rastiName(s)} />
          </span>
        </span>
      </button>
      {!small && (
        <span className="flex flex-shrink-0 flex-col items-center justify-center pr-2">
          <button
            type="button"
            onClick={() => setMineId(s.id)}
            aria-label={t('training.rasti.mineLabel', 'You lead: {{name}}', { name: rastiName(s) })}
            className="flex h-11 w-11 flex-col items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
            data-testid="rasti-mine"
          >
            <HiOutlineUser className="h-[18px] w-[18px]" aria-hidden="true" />
            <span className="text-[9px] font-bold uppercase leading-none">{t('training.rasti.mine', 'Mine')}</span>
          </button>
        </span>
      )}
    </li>
  );

  // Straight into another set: "Rastit 2 · 4 × 8 min" (rule 16).
  const afterSection = rastiSections(blocks).find((s) => s.first === section.last + 1) ?? null;
  const nextLine = after && (
    <div className="mx-4 flex flex-shrink-0 items-center gap-2 rounded-[12px] border border-white/10 bg-surface/80 px-3 py-2 text-[15px]" data-testid="run-next">
      <span className={`flex-shrink-0 text-[12px] font-bold uppercase tracking-[0.06em] ${isBreakBlock(after) ? 'text-sky-400' : 'text-action'}`}>
        {t('training.rasti.after', 'After the stations {{time}}', { time: afterAt })}
      </span>
      <span className="text-ink-3" aria-hidden="true">
        ·
      </span>
      <span className="min-w-0 flex-1 truncate font-bold text-ink">{afterSection ? setTitle(t, blocks, afterSection) : runBlockName(t, after)}</span>
    </div>
  );

  const chip = <ActiveChip t={t} pct={stats?.pct ?? null} paused={paused} target={target} />;

  const controls = (
    <div className="flex flex-shrink-0 items-center gap-2 px-4 pt-2 pb-3" data-testid="card-timer">
      <button
        type="button"
        onClick={onStop}
        aria-label={t('training.card.stop', 'Stop the timer')}
        className="flex aspect-square w-12 min-w-[44px] shrink-0 items-center justify-center rounded-full border-2 border-loss/70 bg-loss/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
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
        <MdSkipPrevious className="h-7 w-7" aria-hidden="true" />
      </button>
      {changing ? (
        <button
          type="button"
          onClick={onStartRound}
          className="s1-primary flex min-h-14 flex-1 items-center justify-center gap-2 rounded-full px-4 font-display font-extrabold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          style={{ fontSize: 'clamp(18px, 6vw, 22px)' }}
          data-testid="rasti-start-round"
        >
          {/* A narrow phone with large text: no icon, two lines at most, the round's number never alone on a line. */}
          <HiPlay className="hidden h-7 w-7 flex-shrink-0 min-[400px]:block" aria-hidden="true" />
          <span className="text-center leading-[1.05]">{t('training.rasti.startRound', 'Start round {{n}}', { n: round }).replace(/ (\S+)$/, '\u00a0$1')}</span>
        </button>
      ) : (
        <RunToggle t={t} size="big" paused={paused} pausedSeconds={since ? Math.floor((now - since) / 1000) : 0} pct={stats?.pct ?? null} onToggle={onToggleActive} disabled={!live} />
      )}
      <button
        type="button"
        onClick={onNext}
        aria-label={round < rounds ? t('training.rasti.nextRound', 'Next round') : t('training.card.next', 'Next drill')}
        className={ROUND_BTN}
        data-testid="timer-next"
      >
        <MdSkipNext className="h-7 w-7" aria-hidden="true" />
      </button>
    </div>
  );

  return (
    <RunShell label={session.theme || t('training.sessions.untitled', 'Practice session')} testId="practice-card" bodyTestId="practice-run" covered={covered} fixed>
      <div className="contents" data-testid="rasti-run" data-round={round} data-changing={changing ? 'true' : undefined}>
        {warn && !changing && <div className="pointer-events-none absolute inset-0 z-[1] border-[5px] border-action/80" aria-hidden="true" />}
        {top}
        {mine ? (
          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden" data-testid="rasti-mine-view">
            <div className="flex items-center justify-between gap-2 px-4 pt-1">
              <span className="min-w-0 truncate text-[12px] font-bold uppercase tracking-[0.14em] text-action">
                {t('training.rasti.leading', 'You lead station {{n}}', { n: rastiNo(mine) })}
              </span>
              {chip}
            </div>
            <div className="relative flex min-h-0 flex-1 flex-col">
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
              <ol className="flex flex-col gap-1">
                {(pointListsOf(mine).find((l) => l.kind === 'goals')?.points ?? []).slice(0, 2).map((p, i) => (
                  <li key={i} className="flex items-start gap-2 text-[15px] font-medium leading-[1.3] text-ink">
                    <span aria-hidden="true" className="mt-px flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-action font-display text-[12px] font-extrabold text-on-action">
                      {i + 1}
                    </span>
                    <span className="line-clamp-1 min-w-0 flex-1">{p}</span>
                  </li>
                ))}
              </ol>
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
            <ul className="flex flex-shrink-0 gap-2 px-4">{rastit.map((s) => (s.id === mine.id ? null : rastiRow(s, true)))}</ul>
            <div className="flex flex-shrink-0 items-end justify-between pr-4">
              {bigClock(true)}
              {!changing && (
                <span className="flex flex-col items-end gap-1 pb-1 text-[16px] text-ink-3">
                  {roundDots}
                  <span>
                    <span aria-hidden="true">→ </span>
                    <span className="font-display text-[20px] font-extrabold text-ink">{changeAt}</span>
                  </span>
                </span>
              )}
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
            <div className="flex flex-shrink-0 flex-col justify-center py-1">{bigClock(false)}</div>
            <div className="flex flex-shrink-0 items-center justify-between gap-2 px-4">
              <span className="min-w-0 truncate text-[11px] font-bold uppercase tracking-[0.14em] text-ink-3">{t('training.rasti.all', 'All stations')}</span>
              {chip}
            </div>
            <ul className="flex min-h-0 flex-1 flex-col gap-2 px-4">{rastit.map((s) => rastiRow(s))}</ul>
            {nextLine}
          </div>
        )}
        {controls}
        {cue === 'change' && (
          <button
            type="button"
            onClick={onCueClose}
            className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-action px-6 text-center text-on-action"
            data-testid="rasti-flash"
          >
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
            <span className="mt-6 rounded-full bg-black/15 px-4 py-2 text-[14px] font-bold">{t('common.close', 'Close')}</span>
          </button>
        )}
        {cue === 'setStart' && (
          // r35 rule 15: round 1 of any set - the groups (= the rastit) are formed; a later set means new groups.
          <button
            type="button"
            onClick={onCueClose}
            className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-action px-6 text-center text-on-action"
            data-testid="rasti-set-cue"
            data-set={setK ?? 1}
          >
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
            <span className="mt-6 rounded-full bg-black/15 px-4 py-2 text-[14px] font-bold">{t('common.close', 'Close')}</span>
          </button>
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
