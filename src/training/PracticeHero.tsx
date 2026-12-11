'use client';

import React, { useEffect, useState } from 'react';
import type { TFunction } from 'i18next';
import { HiOutlineCalendarDays, HiOutlineChevronRight, HiOutlinePencil, HiOutlineUsers } from 'react-icons/hi2';
import { HOME_FOCUS, formatDayMonth } from '@/components/HomeDashboard';
import { DrillDiagramThumb } from './DrillDiagramBoard';
import { daysAway, heroMinutes, heroWhen, sessionTiles, type HeroItem, type SessionTile } from './practiceHub';
import { localDate } from './sessionBuilder';
import { RUN_CHANGED_EVENT, findLiveRun, type LiveRun } from './practiceRun';
import type { DrillDiagram, TrainingSession } from './types';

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

/** The empty pitch a harjoite without a picture shows: never a grey box. */
export function EmptyPitch() {
  return (
    <span className="relative block h-full w-full bg-[#1f5c3a]" aria-hidden="true">
      <span className="absolute inset-[3px] rounded-[3px] border border-white/35" />
      <span className="absolute inset-y-[3px] left-1/2 w-px -translate-x-1/2 bg-white/35" />
      <span className="absolute left-1/2 top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/35" />
    </span>
  );
}

/** A drill's small picture in a fixed box (the strip and the agenda rows). */
export function TileThumb({ diagram, className = 'h-[54px] w-[72px]' }: { diagram: DrillDiagram | null; className?: string }) {
  return (
    <span className={`flex flex-shrink-0 items-center justify-center overflow-hidden rounded-[10px] bg-[#1f5c3a] ring-1 ring-inset ring-white/10 ${className}`}>
      {diagram ? (
        // The phase badge does not fit a tile this small: the picture says enough.
        <span className="block w-full [&_[data-testid=diagram-phases-badge]]:hidden">
          <DrillDiagramThumb diagram={diagram} fallbackWidth={72} />
        </span>
      ) : (
        <EmptyPitch />
      )}
    </span>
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
          (prev.kind !== 'running' || (next.kind === 'running' && prev.remainingSeconds === next.remainingSeconds));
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
  const text = running
    ? t('training.run.chipRunning', 'Practice running · {{time}}', { time: countdown(live.remainingSeconds) })
    : t('training.run.chipFinished', 'Practice over · save it');
  return (
    <button
      type="button"
      onClick={() => onOpen(live.session.id)}
      className={`flex min-h-12 w-full min-w-0 items-center gap-3 rounded-full px-4 py-2 text-left ring-1 ring-inset ${
        running ? 'bg-action/15 ring-action/50' : 'bg-win/15 ring-win/50'
      } ${HOME_FOCUS}`}
      data-testid={testId}
      data-kind={live.kind}
    >
      <span className="relative flex h-3 w-3 flex-shrink-0" aria-hidden="true">
        {running && <span className="absolute inset-0 animate-ping rounded-full bg-action opacity-60 motion-reduce:animate-none" />}
        <span className={`relative h-3 w-3 rounded-full ${running ? 'bg-action' : 'bg-win'}`} />
      </span>
      <span className="min-w-0 flex-1 truncate">
        <span className="font-display text-[19px] font-bold tabular-nums text-ink">{text}</span>
        {theme && <span className="ml-2 text-[14px] text-ink-2">{theme}</span>}
      </span>
      <HiOutlineChevronRight className="h-5 w-5 flex-shrink-0 text-ink-2" aria-hidden="true" />
    </button>
  );
}

/** The harjoitteet as tiles with their minutes; a break is a blue drop tile. */
export function TileStrip({ t, tiles }: { t: TFunction; tiles: SessionTile[] }) {
  if (tiles.length === 0) return null;
  return (
    <ul
      className="-mx-5 mt-4 flex gap-2 overflow-x-auto px-5 pb-1 [scrollbar-width:none]"
      aria-label={t('training.hub.drillsLabel', 'Drills')}
      data-testid="hero-tiles"
    >
      {tiles.map((tile) => (
        <li key={tile.id} className="flex flex-shrink-0 flex-col items-center gap-1" data-testid={`hero-tile-${tile.kind}`}>
          {tile.kind === 'break' ? (
            <span className="flex h-[54px] w-[36px] items-center justify-center rounded-[10px] bg-sky-400/15 text-sky-300 ring-1 ring-inset ring-sky-300/30">
              <BreakDrop />
              <span className="sr-only">{t('training.hub.break', 'Break')}</span>
            </span>
          ) : (
            <>
              <TileThumb diagram={tile.diagram} />
              {tile.title && <span className="sr-only">{tile.title}</span>}
            </>
          )}
          <span className={`text-[13px] font-semibold tabular-nums ${tile.kind === 'break' ? 'text-sky-300' : 'text-ink-3'}`}>
            {tile.kind === 'break' ? tile.minutes : t('training.drills.minutesShort', '{{n}} min', { n: tile.minutes })}
          </span>
        </li>
      ))}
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
      <div className="flex min-h-7 items-center justify-between gap-3">
        <span className="inline-flex items-center gap-2.5 pl-[3px] text-xs font-bold uppercase tracking-[0.16em] text-ink-2">
          <i className="s1-live-dot" aria-hidden="true" />
          <span id={`${testId}-title`}>{t('training.hub.nextPractice', 'Next practice')}</span>
        </span>
        <span
          className={`inline-flex h-7 shrink-0 items-center rounded-full px-3 text-xs font-bold uppercase tracking-[0.12em] ${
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
            {item.kind === 'slot'
              ? t('training.hub.notPlanned', 'Not planned yet')
              : theme || t('training.sessions.noTheme', 'No theme')}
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
