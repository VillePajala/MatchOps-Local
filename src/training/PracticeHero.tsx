'use client';

import React, { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { TFunction } from 'i18next';
import { HiOutlineCalendarDays, HiOutlineChevronRight, HiOutlinePencil, HiOutlineUsers } from 'react-icons/hi2';
import { HOME_FOCUS, formatDayMonth } from '@/components/HomeDashboard';
import DrillPicture from './DrillPicture';
import { daysAway, drillCount, heroMinutes, heroWhen, sessionTiles, type HeroItem, type SessionTile } from './practiceHub';
import { localDate } from './sessionBuilder';
import { RUN_CHANGED_EVENT, findLiveRun, requestRunReopen, runRootCovered, subscribeRunCover, type LiveRun } from './practiceRun';
import { ACTIVE_CLOCK_SLOT, useLiveActiveTime } from './liveActiveTime';
import { useTrainingSessions } from './useTrainingSessions';
import { useHardwareBackReserve, useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import type { TrainingSession } from './types';

/**
 * The practice hero card (r5 design 4, owner 2026-12-11): the Tapahtumat
 * page's "Seuraava harjoitus" and, on a practice day, Home's practice card in
 * both layouts. The same surface as Home's next-match card (`s1-hero`): the
 * day badge, the start time as the one huge number, the weekday and date on
 * its baseline, the theme, the place and length, a strip of the harjoitteet
 * (a break as a blue drop tile), the expected player count (never sign-ups),
 * then ONE primary ("Avaa treenikortti", or "Suunnittele" for an unplanned
 * slot) and an optional pencil.
 */

const PRIMARY_BTN = `s1-primary flex h-14 min-w-0 flex-1 items-center justify-center gap-2 rounded-full px-5 font-display text-[21px] font-bold tracking-[0.02em] transition-[filter] ${HOME_FOCUS}`;

/** A blue water drop: a break (juomatauko) wherever the practice's harjoitteet are listed. */
export function BreakDrop({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M12 2.6c-.3 0-.6.15-.8.4C9.4 5.3 5.5 10.6 5.5 14.4A6.5 6.5 0 0 0 12 21a6.5 6.5 0 0 0 6.5-6.6c0-3.8-3.9-9.1-5.7-11.4a1 1 0 0 0-.8-.4Z" />
    </svg>
  );
}

/**
 * The practice running on this device (owner 2026-12-11), read from the stored
 * run: re-read every second while one runs (the countdown), every 30 s
 * otherwise, and at once when this tab or another one changes a run.
 */
export function useLiveRun(sessions: readonly TrainingSession[]): LiveRun | null {
  // Read in the effect (not during render: storage is client-only); a tick that
  // changes nothing keeps the same object, so the host does not re-render.
  const [live, setLive] = useState<LiveRun | null>(null);
  const running = live?.kind === 'running';
  useEffect(() => {
    const read = () =>
      setLive((prev) => {
        const next = findLiveRun(sessions);
        if (!prev || !next) return prev === next ? prev : next;
        const same =
          prev.kind === next.kind &&
          prev.session === next.session &&
          (prev.kind !== 'running' ||
            (next.kind === 'running' && prev.remainingSeconds === next.remainingSeconds && prev.paused?.seconds === next.paused?.seconds && prev.paused?.overdue === next.paused?.overdue));
        return same ? prev : next;
      });
    read();
    const id = window.setInterval(read, running ? 1000 : 30_000);
    window.addEventListener(RUN_CHANGED_EVENT, read);
    window.addEventListener('storage', read);
    return () => {
      window.clearInterval(id);
      window.removeEventListener(RUN_CHANGED_EVENT, read);
      window.removeEventListener('storage', read);
    };
  }, [sessions, running]);
  return live;
}

/**
 * Final review S3, owner decision D2 (2026-12-23): while a practice or the active-time clock runs, the
 * phone's back at a tab root (Treenit, Home) reopens the run view instead of leaving the app - with the
 * app closed there are no change or pause buzzes. Render it for as long as something runs; `active`
 * while its run view is closed (the root is shown). The back stack's spare entries (the reserve) are kept
 * for the whole run, across the run view opening and closing, so the back that closed the run view
 * always leaves an entry for this registration.
 */
let runGuardSeq = 0;
let runGuardOwners: number[] = [];
const runGuardListeners = new Set<() => void>();
const runGuardOwner = () => runGuardOwners[runGuardOwners.length - 1] ?? 0;
const subscribeRunGuard = (listener: () => void) => {
  runGuardListeners.add(listener);
  return () => {
    runGuardListeners.delete(listener);
  };
};
const setRunGuardOwners = (next: number[]) => {
  runGuardOwners = next;
  runGuardListeners.forEach((l) => l());
};

/**
 * Several roots can be mounted at once (basic layout: Home's next-practice card under the Treenit
 * panel). Only the latest mounted guard acts, so one back never opens a second run view of the
 * same practice.
 */
export function RunRootBackGuard({ active, onReopen }: { active: boolean; onReopen: () => void }) {
  const [id] = useState(() => ++runGuardSeq);
  useEffect(() => {
    setRunGuardOwners([...runGuardOwners, id]);
    return () => setRunGuardOwners(runGuardOwners.filter((x) => x !== id));
  }, [id]);
  const owner = useSyncExternalStore(subscribeRunGuard, runGuardOwner, runGuardOwner);
  useHardwareBackReserve();
  // Stays registered after the back (true): the run view may mount a moment later (a lazy chunk),
  // and with nothing registered in between the back stack would give up its spare entries. The run
  // view covering the root then switches this off (see coverRunRoot).
  const reopen = useCallback(() => {
    onReopen();
    return true;
  }, [onReopen]);
  useModalHardwareBack(active && owner === id, reopen);
  return null;
}

/**
 * Owner D2 (final review S3): the ONE app-wide back guard for a running practice or Aktiivinen aika
 * clock, rendered by the start screen. With the run view closed, the phone's back at any root (Pelit,
 * Treenit, Seura, Kilpailut, Tilastot; Home in the basic layout) asks the Treenit panel to reopen the
 * run view - `onReopen` brings the panel into view (the Treenit tab, or the basic layout's panel).
 * `suspended`: the basic layout's panel is open, whose own back closes it first.
 */
export function AppRunBackGuard({ suspended = false, onReopen }: { suspended?: boolean; onReopen: () => void }) {
  const { sessions } = useTrainingSessions();
  const live = useLiveRun(sessions);
  const [clockLive] = useLiveActiveTime(ACTIVE_CLOCK_SLOT);
  const practiceId = live?.kind === 'running' ? live.session.id : null;
  const covered = useSyncExternalStore(subscribeRunCover, runRootCovered, () => false);
  const reopen = useCallback(() => {
    requestRunReopen(practiceId !== null ? { kind: 'practice', id: practiceId } : { kind: 'clock' });
    onReopen();
  }, [practiceId, onReopen]);
  if (practiceId === null && clockLive === null) return null;
  return <RunRootBackGuard active={!covered && !suspended} onReopen={reopen} />;
}

const countdown = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/**
 * "Treeni käynnissä · 14:32" (owner 2026-12-11): a practice left running with
 * back (the card closed, the clock did not) - the current drill's time left; a
 * tap opens the card in run mode. A run that ended without Ohita / Tallenna
 * shows "Treeni päättynyt · tallenna" until it is saved. On the Treenit tab and
 * on Home in both layouts.
 */
export function RunningPracticeChip({ t, live, onOpen, testId = 'running-practice-chip' }: { t: TFunction; live: LiveRun | null; onOpen: (sessionId: string) => void; testId?: string }) {
  if (!live) return null;
  const running = live.kind === 'running';
  const theme = live.session.theme?.trim();
  // r36 T32: a measurement waiting for the coach shows here (blue; orange past 3 min) - the buzz needs the card open.
  const paused = running ? live.paused : undefined;
  // Overdue (past 3 min, r36 verifier): the status line's overdue look (amber text, a solid amber
  // ring), clearly not the ordinary running row. Owner 2026-12-19: no "still" wording - paused or not.
  const text = paused
    ? t('training.run.chipPaused', 'Practice paused {{time}}', { time: countdown(paused.seconds) })
    : running
      ? t('training.run.chipRunning', 'Practice running · {{time}}', { time: countdown(live.remainingSeconds) })
      : t('training.run.chipFinished', 'Practice over · save it');
  const ring = paused ? (paused.overdue ? 'bg-action/10 ring-2 ring-action' : 'bg-sky-400/15 ring-1 ring-sky-400/60') : running ? 'bg-action/15 ring-1 ring-action/50' : 'bg-win/15 ring-1 ring-win/50';
  const dotColor = paused ? (paused.overdue ? 'bg-action' : 'bg-sky-400') : running ? 'bg-action' : 'bg-win';
  return (
    <button
      type="button"
      onClick={() => onOpen(live.session.id)}
      className={`flex min-h-12 w-full min-w-0 items-center gap-3 rounded-full px-4 py-2 text-left ring-inset ${ring} ${HOME_FOCUS}`}
      data-testid={testId}
      data-kind={live.kind}
      data-paused={paused ? (paused.overdue ? 'overdue' : 'true') : undefined}
    >
      <span className="relative flex h-3 w-3 flex-shrink-0" aria-hidden="true">
        {running && !paused && <span className="absolute inset-0 animate-ping rounded-full bg-action opacity-60 motion-reduce:animate-none" />}
        <span className={`relative h-3 w-3 rounded-full ${dotColor}`} />
      </span>
      {/* The paused state wraps rather than cut its time ("· tauolla 3:12" is the point); the theme may be cut. */}
      <span className={`min-w-0 flex-1 ${paused ? 'line-clamp-2 leading-tight' : 'truncate'}`}>
        <span className={`font-display text-[19px] font-bold tabular-nums ${paused?.overdue ? 'text-action' : 'text-ink'}`}>{paused ? text.replace(/ (\d+:\d\d)$/, '\u00a0$1') : text}</span>
        {theme && <span className="ml-2 text-[14px] text-ink-2">{theme}</span>}
      </span>
      <HiOutlineChevronRight className="h-5 w-5 flex-shrink-0 text-ink-2" aria-hidden="true" />
    </button>
  );
}

/** The harjoitteet as tiles with their minutes; a break is a blue drop tile. */
/**
 * One tile of the strip: a picture (or the break's drop), its minutes under it unless `bare`. A
 * rasti's picture is 72 x 54 inside its set's orange frame; every other tile is as tall as that whole
 * frame (54 + 2 x (4 padding + 2 edge) = 66 px), so all edges and labels line up (owner 2026-12-30).
 */
function Tile({ t, tile, bare = false }: { t: TFunction; tile: SessionTile; bare?: boolean }) {
  return (
    <span className="flex flex-shrink-0 flex-col items-center gap-1" data-testid={`hero-tile-${tile.kind}`}>
      {tile.kind === 'break' ? (
        <span className="drill-pic flex h-[66px] w-[44px] items-center justify-center bg-sky-400/15 text-sky-300 ring-1 ring-inset ring-sky-300/30">
          <BreakDrop />
          <span className="sr-only">{t('training.hub.break', 'Break')}</span>
        </span>
      ) : (
        <>
          {/* r38 A15: the library cards' contain framing (the whole drawing, even inset), never cropped at the tile edge. */}
          <DrillPicture diagram={tile.diagram} shape="frame" aspect={72 / 54} fallbackWidth={bare ? 72 : 88} label={tile.title} kind={tile.phase} className={bare ? 'h-[54px] w-[72px]' : 'h-[66px] w-[88px]'} phaseBadge={false} />
          {tile.title && <span className="sr-only">{tile.title}</span>}
        </>
      )}
      {/* r35 rule 10: a stored 0-minute row shows no minutes. */}
      {!bare && tile.minutes > 0 && (
        <span className={`text-[13px] font-semibold tabular-nums ${tile.kind === 'break' ? 'text-sky-300' : 'text-ink-3'}`}>
          {t('training.drills.minutesShort', '{{n}} min', { n: tile.minutes })}
        </span>
      )}
    </span>
  );
}

/**
 * The practice's harjoitteet as a strip of tiles. A rasti set (r35 rule 19) sits in one orange-edged
 * bracket labelled "3 × 10 min" instead of a minutes label per tile.
 */
export function TileStrip({ t, tiles }: { t: TFunction; tiles: SessionTile[] }) {
  if (tiles.length === 0) return null;
  const items: React.ReactNode[] = [];
  for (let i = 0; i < tiles.length; i++) {
    const tile = tiles[i];
    const set = tile.kind === 'drill' ? tile.rasti : undefined;
    if (!set) {
      items.push(
        <li key={tile.id} className="flex flex-shrink-0">
          <Tile t={t} tile={tile} />
        </li>,
      );
      continue;
    }
    let end = i;
    while (end + 1 < tiles.length) {
      const next = tiles[end + 1];
      if (next.kind !== 'drill' || next.rasti !== set) break;
      end += 1;
    }
    const group = tiles.slice(i, end + 1);
    const even = group.every((g) => g.minutes === group[0].minutes);
    items.push(
      <li key={`rasti-${set}`} className="flex flex-shrink-0 flex-col items-center gap-1" data-testid="hero-rasti-set">
        <span className="flex gap-1.5 border-2 border-action p-[4px]">
          {group.map((g) => (
            <Tile key={g.id} t={t} tile={g} bare />
          ))}
        </span>
        <span className="text-[13px] font-semibold tabular-nums text-action">
          {even
            ? t('training.rasti.tilesLabel', '{{n}} × {{min}} min', { n: group.length, min: group[0].minutes })
            : t('training.drills.minutesShort', '{{n}} min', { n: group.reduce((sum, g) => sum + g.minutes, 0) })}
        </span>
      </li>,
    );
    i = end;
  }
  return (
    <ul
      className="no-scrollbar scroll-fade-x -mx-5 mt-4 flex gap-2 overflow-x-auto px-5 pb-1"
      aria-label={t('training.hub.drillsLabel', 'Drills')}
      data-testid="hero-tiles"
    >
      {items}
    </ul>
  );
}

const capitalized = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

/** "TÄNÄÄN" / "HUOMENNA" / "KE" (within six days) / "9 PV". */
export function heroBadge(t: TFunction, date: string, today: string, locale?: string): string {
  const days = daysAway(date, today);
  if (days <= 0) return t('training.week.today', 'Today');
  if (days === 1) return t('training.week.tomorrow', 'Tomorrow');
  if (days <= 6) return new Intl.DateTimeFormat(locale || undefined, { weekday: 'short' }).format(new Date(`${date}T12:00:00`)).replace(/\.$/, '');
  return t('startScreen.dashInDays', '{{count}} d', { count: days });
}

export default function PracticeHero({
  t,
  locale,
  item,
  onOpen,
  onEdit,
  onPlan,
  testId = 'practice-hero',
}: {
  t: TFunction;
  locale?: string;
  item: HeroItem;
  /** A planned practice: opens its Practice Card. */
  onOpen: () => void;
  /** The pencil (the session editor); absent in the basic layout. */
  onEdit?: () => void;
  /** An unplanned slot: "Suunnittele" (a choice sheet, never straight into the editor). */
  onPlan?: () => void;
  testId?: string;
}) {
  const today = localDate();
  const { date, time } = heroWhen(item);
  const weekday = capitalized(new Intl.DateTimeFormat(locale || undefined, { weekday: 'long' }).format(new Date(`${date}T12:00:00`)));
  const dayMonth = formatDayMonth(date);
  const session = item.kind === 'session' ? item.session : item.draft;
  const theme = item.kind === 'session' ? session.theme?.trim() : '';
  const minutes = heroMinutes(item);
  const place = item.kind === 'slot' ? (item.occurrence.slot.location ?? session.location) : session.location;
  const sub = [place?.trim(), minutes > 0 ? t('training.drills.minutesShort', '{{n}} min', { n: minutes }) : null].filter(Boolean).join(' · ');
  const tiles = item.kind === 'session' ? sessionTiles(session.blocks) : [];
  const expected = session.expectedCount;
  const primary = item.kind === 'session' ? onOpen : onPlan;

  return (
    <section className="s1-hero p-5 text-ink" data-testid={testId} data-kind={item.kind} aria-labelledby={`${testId}-title`}>
      {/* One line beside the day badge, also at 360 px (owner r3: "SEURAAVA HARJOITUS" wrapped next to "HUOMENNA").
          r38 A13: with a large system text the badge moves under the label rather than cut it to "SEURAAVA…". */}
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <span className="inline-flex min-w-0 items-center gap-2 whitespace-nowrap pl-[3px] text-[11px] font-bold uppercase tracking-[0.1em] text-ink-2 min-[400px]:text-xs min-[400px]:tracking-[0.16em]">
          <i className="s1-live-dot flex-shrink-0" aria-hidden="true" />
          <span id={`${testId}-title`} className="min-w-0 truncate" data-testid="practice-hero-label">
            {t('training.hub.nextPractice', 'Next practice')}
          </span>
        </span>
        <span
          className={`inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-full px-2.5 text-[11px] font-bold uppercase tracking-[0.08em] min-[400px]:px-3 min-[400px]:text-xs min-[400px]:tracking-[0.12em] ${
            daysAway(date, today) <= 0 ? 'bg-action text-on-action' : 'bg-slate-950/50 text-ink ring-1 ring-inset ring-white/10'
          }`}
          data-testid="practice-hero-badge"
        >
          {heroBadge(t, date, today, locale)}
        </span>
      </div>

      <button
        type="button"
        onClick={primary}
        disabled={!primary}
        className={`mt-2 block w-full rounded-2xl text-left transition-opacity hover:opacity-90 ${HOME_FOCUS}`}
        data-testid="practice-hero-body"
      >
        <span className="-ml-1.5 block whitespace-nowrap leading-none">
          <span className="s1-numeral -ml-1 inline-block pl-1 pr-2 font-display text-[clamp(64px,22vw,88px)] font-extrabold italic leading-[0.8] tracking-[-0.015em] tabular-nums">
            {time || dayMonth}
          </span>
          <span className="ml-1.5 inline-block font-display text-[26px] font-bold leading-none tabular-nums text-ink">
            <b className="mb-2 block font-ui text-xs font-semibold uppercase leading-none tracking-[0.16em] text-ink-3">{weekday}</b>
            {time ? dayMonth : null}
          </span>
        </span>
        {/* The theme and "place · length" on one baseline; the place wraps under it when it does not fit. */}
        <span className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <span
            className={`min-w-0 break-words font-display text-[32px] font-bold leading-[1.1] tracking-[0.005em] ${theme ? 'text-ink' : 'text-ink-2'}`}
            data-testid="practice-hero-theme"
          >
            {/* r38 A14: no theme is not an error - the drill count (or "no drills yet") instead of "Ei teemaa". */}
            {item.kind === 'slot'
              ? t('training.hub.notPlanned', 'Not planned yet')
              : theme ||
                (drillCount(session.blocks) > 0
                  ? t('training.sessions.drillCount', '{{count}} drills', { count: drillCount(session.blocks) })
                  : t('training.sessions.noDrillsYet', 'No drills yet'))}
          </span>
          {sub && (
            <span className="text-[15px] font-medium text-ink-3" data-testid="practice-hero-sub">
              {sub}
            </span>
          )}
        </span>
      </button>

      <TileStrip t={t} tiles={tiles} />

      {/* The expected count only - never sign-ups ("N tulossa · N poissa"): there are none before a practice. */}
      {typeof expected === 'number' && expected > 0 && (
        <p className="mt-3 flex min-h-12 items-center gap-3 rounded-2xl bg-slate-950/40 px-4 text-[16px] text-ink-2" data-testid="practice-hero-expected">
          <HiOutlineUsers className="h-5 w-5 text-win" aria-hidden="true" />
          <span>
            <b className="font-display text-[20px] font-bold text-ink">{expected}</b>{' '}
            {t('training.hub.playersWord', 'players', { count: expected })}
          </span>
        </p>
      )}

      <div className="mt-4 flex items-center gap-2.5">
        <button type="button" onClick={primary} disabled={!primary} className={PRIMARY_BTN} data-testid="practice-hero-primary">
          {item.kind === 'session' ? (
            <>
              {t('training.hub.openCard', 'Open the practice card')}
              <HiOutlineChevronRight className="h-5 w-5" aria-hidden="true" />
            </>
          ) : (
            <>
              <HiOutlineCalendarDays className="h-5 w-5" aria-hidden="true" />
              {t('training.hub.plan', 'Plan')}
            </>
          )}
        </button>
        {onEdit && item.kind === 'session' && (
          <button
            type="button"
            onClick={onEdit}
            aria-label={t('training.card.edit', 'Edit practice session')}
            className={`s1-ghost flex h-14 w-14 flex-shrink-0 items-center justify-center rounded-full text-ink-2 hover:text-ink ${HOME_FOCUS}`}
            data-testid="practice-hero-edit"
          >
            <HiOutlinePencil className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
      </div>
    </section>
  );
}
