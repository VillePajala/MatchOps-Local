'use client';

import React, { useState } from 'react';
import type { TFunction } from 'i18next';
import type { HomeSummary, HomeResumeGame, HomeRecentGame, HomeUpcomingGame } from '@/utils/homeSummary';
import RunningPeriodClock, { periodClock } from '@/components/RunningPeriodClock';
import HomeAwayMark from '@/components/HomeAwayMark';
import { formatScore, formatTeams, RESULT_CLASSES, type GameResult, type GameSide } from '@/utils/gameResult';
import { formatDriveTime } from '@/utils/travelPlan';
import DepartureSheet from '@/components/DepartureSheet';
import { primaryButtonLargeStyle } from '@/styles/modalStyles';
import { HiOutlineShare } from 'react-icons/hi2';
import { formatClock } from '@/utils/localeFormat';

/**
 * HOME SCREEN, S1 "SYKE REFINED" (owner-approved redesign, phase 1 of 3).
 *
 * The visual system lives in two places: the role-named colour/font tokens in
 * globals.css (`bg-carbon`, `text-ink-3`, `text-action`, `font-display`, ...)
 * and the handful of multi-layer surfaces that one utility cannot express
 * (`s1-hero`, `s1-list`, `s1-primary`, ...), also in globals.css. Nothing in
 * this file hard-codes a hex value.
 *
 * Inter (`font-ui`) is the text face here; Barlow Condensed (`font-display`)
 * is for numerals and names, as in the rest of the app.
 */

/** Visible keyboard focus, the same everywhere on Home. */
export const HOME_FOCUS =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-action focus-visible:ring-offset-2 focus-visible:ring-offset-carbon';

/**
 * The Home card surface: the club tiles, the season card, the stats tiles.
 * One literal so a surface spelled out in several files cannot drift.
 */
export const HOME_CARD = 's1-list';

/* ------------------------------------------------------------------ icons */

type HomeIconName =
  | 'gear' | 'chev' | 'back' | 'arrow' | 'plus' | 'pin' | 'nav' | 'check'
  | 'pitch' | 'shield' | 'trophy' | 'bars' | 'folder';

const ICON_PATHS: Record<HomeIconName, React.ReactNode> = {
  gear: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </>
  ),
  chev: <path d="M9 6l6 6-6 6" />,
  back: <path d="M15 6l-6 6 6 6" />,
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  pin: (
    <>
      <path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0z" />
      <circle cx="12" cy="10" r="3" />
    </>
  ),
  nav: <path d="M3 11l18-8-8 18-2-8-8-2z" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  pitch: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M12 5v14" />
      <circle cx="12" cy="12" r="2.6" />
    </>
  ),
  shield: <path d="M12 3l8 3v6c0 4.6-3.2 8-8 9-4.8-1-8-4.4-8-9V6l8-3z" />,
  trophy: (
    <>
      <path d="M8 4h8v6a4 4 0 0 1-8 0V4z" />
      <path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 14v4M8.5 20h7" />
    </>
  ),
  bars: <path d="M5 20v-7M12 20V5M19 20v-10" />,
  folder: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />,
};

/** The Home icon family: 24-unit grid, round caps, one stroke weight. Decorative. */
export function HomeIcon({ name, className = 'h-[22px] w-[22px]', strokeWidth = 1.75, fill = 'none' }: {
  name: HomeIconName;
  className?: string;
  strokeWidth?: number;
  fill?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill={fill}
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`flex-none ${className}`}
      aria-hidden="true"
      focusable="false"
    >
      {ICON_PATHS[name]}
    </svg>
  );
}

/* ---------------------------------------------------------------- helpers */

/**
 * "2026-09-20" -> "20.9." - the form a Finnish coach writes on a whiteboard. A date
 * with a time part ("2026-09-20T...") uses its date part.
 */
export const formatDayMonth = (iso: string): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return '';
  return `${Number(m[3])}.${Number(m[2])}.`;
};

/** The weekday of an ISO date in the app language: 'short' -> "su"/"Sun", 'long' -> "sunnuntai". */
const formatWeekday = (iso: string, locale: string, style: 'short' | 'long'): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return '';
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    .toLocaleDateString(locale, { weekday: style })
    .replace(/\.$/, '');
};

/**
 * "2026-09-20" -> "su 20.9." in Finnish, "Sun 20.9." in English. A coach thinks
 * in weekdays: "Sunday" places a match faster than "20.9." does, and the date
 * then only says which Sunday.
 */
const formatWeekdayDate = (iso: string, locale: string): string => {
  const weekday = formatWeekday(iso, locale, 'short');
  return weekday ? `${weekday} ${formatDayMonth(iso)}` : '';
};

const resultOf = (ours: number, theirs: number): GameResult =>
  ours > theirs ? 'W' : ours < theirs ? 'L' : 'D';

/** V / T / TA in Finnish, W / L / T in English - the letters the app's exports already use. */
export const badgeLetter = (result: GameResult, t: TFunction): string =>
  result === 'W'
    ? t('export.winShort', 'W')
    : result === 'L'
      ? t('export.lossShort', 'L')
      : t('export.tieShort', 'D');

/* ------------------------------------------------------------ hero pieces */

const HERO_LABEL = 'inline-flex items-center gap-2.5 text-xs font-bold uppercase tracking-[0.16em]';
const HERO_BODY = `block w-full text-left rounded-2xl transition-opacity hover:opacity-90 ${HOME_FOCUS}`;
const PRIMARY_BTN = `${primaryButtonLargeStyle} w-full`;

/** Role and day: the top line of the hero card. */
function HeroTop({ left, right }: { left: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-3 gap-y-2">
      {left}
      {right}
    </div>
  );
}

/**
 * The label with the live dot: "Next match", "Last opened". Neutral on the full
 * layout's hero (owner, 2026-11-19: amber is the card's one primary button and
 * nothing else); the basic layout's card keeps the amber.
 */
function LiveLabel({ children, quiet = false }: { children: React.ReactNode; quiet?: boolean }) {
  return (
    <span className={`${HERO_LABEL} pl-[3px] ${quiet ? 'text-ink-2' : 'text-action'}`} data-testid="hero-live-label">
      <i className={quiet ? 's1-live-dot-quiet' : 's1-live-dot'} aria-hidden="true" />
      {children}
    </span>
  );
}

/** Quiet chip on the hero's top line (the countdown). */
function HeroChip({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex h-7 shrink-0 items-center rounded-full bg-slate-950/50 px-3 text-xs font-semibold uppercase tracking-[0.12em] text-ink ring-1 ring-inset ring-white/10">
      {children}
    </span>
  );
}

/** The day/time eyebrow on the right of the top line. */
function HeroEyebrow({ children, nowrap }: { children: React.ReactNode; nowrap?: boolean }) {
  return <span className={`min-w-0 text-right text-[13px] font-medium text-ink-2 ${nowrap ? 'whitespace-nowrap' : ''}`}>{children}</span>;
}

/**
 * "Käynnissä" with a green dot: a match under way (C6). Never a result pill -
 * the score is not final until full time.
 */
function UnderWayPill({ t }: { t: TFunction }) {
  return (
    <span
      className={`${HERO_LABEL} h-7 shrink-0 gap-2 rounded-full bg-win/15 pl-2.5 pr-3 tracking-[0.12em] text-win ring-1 ring-inset ring-win/40`}
      data-testid="hero-under-way"
    >
      <i className="h-2 w-2 rounded-full bg-win shadow-[0_0_0_3px_rgb(63_224_140/0.2)]" aria-hidden="true" />
      {t('basicHome.underWay', 'In progress')}
    </span>
  );
}

/** Win / Draw / Loss as a pill on a played match. */
function ResultPill({ result, t }: { result: GameResult; t: TFunction }) {
  const cls = result === 'W' ? 's1-pill-win' : result === 'L' ? 's1-pill-loss' : 's1-pill-draw';
  const label = result === 'W'
    ? t('recap.resultWin', 'Win')
    : result === 'L'
      ? t('recap.resultLoss', 'Loss')
      : t('recap.resultDraw', 'Draw');
  return (
    <span className={`${HERO_LABEL} ${cls} h-7 shrink-0 gap-[5px] rounded-full pl-2 pr-3 tracking-[0.12em]`}>
      {result === 'W' && <HomeIcon name="check" className="h-4 w-4" strokeWidth={3} />}
      {label}
    </span>
  );
}

/**
 * The kick-off as the one huge number, the day sitting on its baseline.
 * The negative margins pull the italic's left overhang onto the card edge.
 */
function KickOff({ big, weekday, date }: { big: string; weekday?: string; date?: string }) {
  return (
    <span className="-ml-1.5 mt-2 block leading-none">
      <span className="s1-numeral -ml-1 inline-block pl-1 pr-2 font-display text-[clamp(64px,22vw,88px)] font-extrabold italic leading-[0.8] tracking-[-0.015em] tabular-nums whitespace-nowrap">
        {big}
      </span>
      {(weekday || date) && (
        <span className="ml-1.5 tight:mt-2 inline-block whitespace-nowrap font-display text-[26px] font-bold leading-none text-ink tabular-nums">
          {weekday && (
            <b className="mb-2 block font-ui text-[12px] font-semibold uppercase leading-none tracking-[0.16em] text-ink-3">
              {weekday}
            </b>
          )}
          {date}
        </span>
      )}
    </span>
  );
}

/**
 * "vs Opponent" in the display face, the small "vs" inline before the name -
 * ONE pattern on every hero state (owner, 2026-11-19: the played card had
 * stacked it above the name). The opponent is its own element.
 */
function Opponent({ who, t, className = '' }: { who: string; t: TFunction; className?: string }) {
  return (
    <span className={`block break-words font-display text-[30px] font-bold leading-[1.1] tracking-[0.005em] text-ink ${className}`}>
      <small className="mr-2 align-[4px] font-ui text-xs font-semibold uppercase tracking-[0.14em] text-ink-3">
        {t('playerStats.vs', 'vs')}
      </small>
      <span>{who}</span>
    </span>
  );
}

/** One cell of the stat strip: caption over a display value. */
function StatCell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 border-l border-hairline px-4 first:border-l-0 first:pl-0">
      <span className="block text-xs font-semibold uppercase leading-[1.333] tracking-[0.16em] text-ink-3">{label}</span>
      {children}
    </div>
  );
}

const STAT_VALUE = 'mt-0.5 block font-display text-[28px] font-bold leading-7 tabular-nums text-ink';

/** The pitch, which never gives way. */
function PitchCell({ pitch, t }: { pitch: string; t: TFunction }) {
  return (
    <StatCell label={t('startScreen.dashPitch', 'Pitch')}>
      <b className={STAT_VALUE}>{pitch}</b>
    </StatCell>
  );
}

/** The stat strip: hairlines above and below, cells split by a hairline. */
function StatStrip({ children }: { children: React.ReactNode }) {
  return (
    <div className="mt-4 grid auto-cols-fr grid-flow-col border-y border-hairline py-2.5">
      {children}
    </div>
  );
}

/**
 * Venue name over its street address (or town), behind a pin.
 *
 * With `href` the whole row opens the venue in the maps app (owner, 2026-11-29:
 * "launching maps is gone" - a venue that was typed rather than pinned had no
 * way to a map at all). It is a SEARCH when there is no pin, which is fine for
 * "show me where": the promise here is "look". Going there is the car button,
 * which stays pinned-only (see mapsDirectionsUrl). Google's universal Maps URL
 * in a new tab: on Android (TWA included) the Maps app claims it as an App
 * Link; elsewhere it opens in the browser. A plain link - no CSP involvement,
 * nothing sent until the tap.
 */
function AddressRow({ venue, sub, href, t }: { venue?: string; sub?: string; href?: string | null; t?: TFunction }) {
  if (!venue && !sub) return null;
  const body = (
    <>
      <HomeIcon name="pin" className="h-5 w-5 flex-shrink-0 text-ink-3" />
      <div className="min-w-0 break-words">
        {venue && (
          <b className={`block text-[15px] font-semibold text-ink ${href ? 'underline decoration-ink-3 underline-offset-[3px]' : ''}`}>
            {venue}
          </b>
        )}
        {sub && <span className="block text-ink-3">{sub}</span>}
      </div>
    </>
  );
  if (href) {
    const label = t ? t('gameStatsModal.openInMaps', 'Open in Maps') : undefined;
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        title={label}
        aria-label={label ? [label, venue ?? sub].filter(Boolean).join(': ') : undefined}
        data-testid="venue-map-link"
        className={`-mx-1 mt-2 flex min-h-11 items-center gap-3 rounded-xl px-1 py-1 text-[13px] leading-[1.3] text-ink-2 transition-opacity hover:opacity-90 ${HOME_FOCUS}`}
      >
        {body}
      </a>
    );
  }
  return <div className="mt-3 flex items-center gap-3 text-[13px] leading-[1.3] text-ink-2">{body}</div>;
}

/**
 * Turn-by-turn directions: the round button beside the primary action.
 *
 * Only ever rendered for a PINNED venue - see mapsDirectionsUrl - since a
 * button that opens a search for a typed region promises navigation and
 * delivers a guess. A SIBLING of the card's buttons, never a child: a link
 * inside a button is invalid HTML.
 */
function DirectionsButton({ href, t, size = 'h-14 w-14' }: { href: string; t: TFunction; size?: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={t('startScreen.driveToVenue', 'Directions to the venue')}
      title={t('startScreen.driveToVenue', 'Directions to the venue')}
      className={`s1-glass grid ${size} flex-shrink-0 place-items-center rounded-full text-ink transition-opacity hover:opacity-90 ${HOME_FOCUS}`}
    >
      <HomeIcon name="nav" className="h-[22px] w-[22px] -translate-x-px translate-y-px" />
    </a>
  );
}

/** The action row: primary pill, and directions beside it when the venue is pinned. */
function HeroActions({ primary, mapsUrl, t }: { primary: React.ReactNode; mapsUrl: string | null; t: TFunction }) {
  return (
    // auto, not 56px: the round button is sized in rem, so at 150 % text a
    // fixed column clipped it at the card's edge.
    <div className={`mt-4 grid gap-3 ${mapsUrl ? 'grid-cols-[1fr_auto] items-center' : 'grid-cols-1'}`}>
      {primary}
      {mapsUrl && <DirectionsButton href={mapsUrl} t={t} />}
    </div>
  );
}

/** Only the first comma-separated part of a stored venue: older games kept the whole disambiguation string. */
const venueName = (venue?: string): string | undefined => venue?.split(',')[0]?.trim() || undefined;

/* -------------------------------------------------------------- the cards */

/**
 * The top slot when there is neither a fixture nor a match to resume.
 *
 * THE SLOT IS NEVER EMPTY, which the owner asked for twice: reaching this card
 * means the coach has no matches at all, and the only useful thing to offer is
 * the first one.
 */
function NoMatchCard({ onNewGame, t }: { onNewGame?: () => void; t: TFunction }) {
  return (
    <div className="s1-hero s1-hero-quiet p-5 text-ink">
      <HeroTop left={<span className={`${HERO_LABEL} text-ink-3`}>{t('startScreen.dashNextMatch', 'Next match')}</span>} />
      <p className="mt-2 text-[15px] text-ink-2">{t('startScreen.dashNoMatchesYet', 'No matches yet.')}</p>
      <div className="mt-4">
        <button type="button" onClick={onNewGame} className={PRIMARY_BTN}>
          <HomeIcon name="plus" className="h-5 w-5" strokeWidth={2.4} />
          {t('startScreen.newGame', 'New Game')}
        </button>
      </div>
    </div>
  );
}

/**
 * The match you last opened - or, when none is open, the latest one played.
 *
 * ONE SLOT, READ TOP TO BOTTOM in the order a coach asks: which match (the
 * label and its day), who and the one number, where, then the one thing to
 * do. The number is the kick-off on a match not yet started, the score on
 * anything under way or played - coloured by the result once it is played,
 * the same green / grey / red as the results list. NOTHING TRUNCATES: a long
 * name wraps and the card grows. With a score both teams are named, home team
 * first (owner, D5 2026-12-27); before kick-off only the opponent.
 */
export function ResumeCard({ resume, onResume, locale, t }: {
  resume: HomeResumeGame;
  onResume?: () => void;
  locale: string;
  t: TFunction;
}) {
  // Never a result on a match under way (C6), whatever the caller passed.
  const result = resume.isPlayed && !resume.inProgress ? resultOf(resume.ourScore, resume.theirScore) : null;
  // Not started: nothing on the clock or the scoreboard yet, and a kick-off to
  // show. Then the kick-off is the number, as on a fixture.
  const notStarted = !resume.isPlayed && !resume.timeElapsedSeconds
    && resume.ourScore === 0 && resume.theirScore === 0 && !!resume.time;
  const when = [resume.date ? formatWeekdayDate(resume.date, locale) : null, resume.time && formatClock(resume.time)]
    .filter(Boolean)
    .join(' ');
  const who = resume.opponent || t('startScreen.dashResumeGame', 'Game');
  const name = venueName(resume.venue);
  const lastOpened = t('startScreen.dashLastOpened', 'Last opened');
  const heroTint = result === 'W' ? 's1-hero-win' : result === 'L' ? 's1-hero-loss' : '';
  // A match that is over is OPENED, not continued (owner, 2026-11-19): "Jatka"
  // promised a match still running.
  const finished = resume.isPlayed && !resume.inProgress && resume.started !== false;
  const hasVenue = !!(name || resume.venueTown || resume.fieldNumber);

  return (
    <div className={`s1-hero ${heroTint} p-5 text-ink`}>
      {resume.inProgress ? (
        // Under way (C6): "Käynnissä" and where the clock stands, no result.
        <HeroTop left={<UnderWayPill t={t} />} right={<HeroEyebrow nowrap><RunningPeriodClock game={resume} t={t} /></HeroEyebrow>} />
      ) : result ? (
        <HeroTop
          left={<ResultPill result={result} t={t} />}
          // Never broken mid-text: when it does not fit beside the pill, the
          // whole line wraps under it (HeroTop wraps).
          right={<HeroEyebrow nowrap>{[lastOpened, when].filter(Boolean).join(' · ')}</HeroEyebrow>}
        />
      ) : (
        <HeroTop
          left={<LiveLabel quiet>{lastOpened}</LiveLabel>}
          right={!notStarted && when ? <HeroEyebrow>{when}</HeroEyebrow> : undefined}
        />
      )}

      {notStarted ? (
        <>
          <button type="button" onClick={onResume} className={HERO_BODY}>
            <KickOff
              big={formatClock(resume.time!)}
              weekday={resume.date ? formatWeekday(resume.date, locale, 'long') : undefined}
              date={resume.date ? formatDayMonth(resume.date) : undefined}
            />
            <Opponent who={who} t={t} className="mt-2" />
          </button>
          {resume.fieldNumber && (
            <StatStrip>
              <PitchCell pitch={resume.fieldNumber} t={t} />
            </StatStrip>
          )}
          <AddressRow venue={name} sub={resume.venueAddress ?? resume.venueTown} href={resume.venueMapUrl} t={t} />
        </>
      ) : (
        /* Both teams, home team first like the score, get the full width (a
           long club name must not wrap into the score); the score sits
           opposite the venue lines below. */
        <button type="button" onClick={onResume} className={`${HERO_BODY} mt-3`}>
          <BasicTitle game={resume} t={t} />
          {/* A grid, so the venue can move: beside the score from 360px, UNDER
              it below that - at 320px the score crowded the venue text. */}
          <span className="mt-1 grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-3">
            {hasVenue && (
              <span className="col-start-1 row-start-2 mt-1 block break-words pb-1 text-[13px] leading-[1.35] text-ink-2 max-[359px]:col-span-2 max-[359px]:row-start-3">
                {name && <span className="block">{name}</span>}
                {(resume.venueTown || resume.fieldNumber) && (
                  <span className="block text-ink-3">
                    {resume.venueTown && <span>{resume.venueTown}</span>}
                    {resume.venueTown && resume.fieldNumber && ' · '}
                    {resume.fieldNumber && <span>{resume.fieldNumber}</span>}
                  </span>
                )}
              </span>
            )}
            <span
              className={`${result ? RESULT_CLASSES[result].numeral : 's1-numeral'} col-start-2 row-start-1 row-span-2 -mr-1.5 shrink-0 self-end whitespace-nowrap pl-1 pr-2.5 font-display text-[clamp(64px,22vw,96px)] font-extrabold italic leading-[0.8] tracking-[-0.01em] tabular-nums max-[359px]:row-span-1`}
              data-testid="hero-score"
            >
              {formatScore(resume.ourScore, resume.theirScore, resume.homeOrAway)}
            </span>
          </span>
        </button>
      )}

      <HeroActions
        mapsUrl={resume.mapsUrl}
        t={t}
        primary={
          // The arrow stays TEXT: the accessible name reads "Continue →", the
          // card's action, distinct from the plain launcher's Continue button.
          <button type="button" onClick={onResume} className={PRIMARY_BTN} data-testid="hero-primary">
            {resume.inProgress
              ? t('basicHome.continueMatch', 'Continue the match')
              : <>{finished ? t('startScreen.openGame', 'Open') : t('startScreen.resumeCard', 'Continue')} →</>}
          </button>
        }
      />
    </div>
  );
}

/**
 * The fixture ahead of you, and a way to drive to it.
 *
 * TAKES THE TOP SLOT FROM THE RESUME CARD, because it is the one with a
 * deadline. The countdown chip is what a coach scans for ("3 pv", then
 * "Huomenna" and "Tänään" as it closes); the kick-off is the big number and
 * appears nowhere else on the card.
 */
/** The next-match card's plan actions; passed only when the game has a plan. */
export interface NextMatchPlanActions {
  onShowPlan?: () => void;
  onShare?: () => void;
}

/** A quiet outline pill for the next-match card's plan actions. */
const PLAN_PILL = `s1-ghost flex h-12 flex-auto items-center justify-center whitespace-nowrap rounded-full px-4 text-[15px] font-semibold text-ink-2 transition-colors hover:text-ink ${HOME_FOCUS}`;

function NextMatchCard({
  game,
  onOpen,
  onAdjustTravel,
  onSetStartingPoint,
  onMarkAbsences,
  planActions,
  locale,
  t,
}: {
  game: HomeUpcomingGame;
  onOpen?: (id: string) => void;
  /** "Näytä suunnitelma" / "Jaa" - only for a game made from a plan. */
  planActions?: NextMatchPlanActions;
  /** "Merkitse poissaolijat": the attendance sheet for this fixture (Onboarding v3). */
  onMarkAbsences?: (id: string) => void;
  /** Opens where the starting point is set; offered on a pinned fixture with no departure time. */
  onSetStartingPoint?: () => void;
  /** Sets this match's own arrival buffer and the drive time actually taken. */
  onAdjustTravel?: (id: string, next: { arrivalBufferMinutes?: number; travelMinutes?: number }) => void;
  locale: string;
  t: TFunction;
}) {
  const [adjusting, setAdjusting] = useState(false);
  // "132 min" has to be divided in the head before it means anything.
  const driveTime = game.travel
    ? formatDriveTime(game.travel.travelMinutes, t('common.hourShort', 'h'))
    : '';
  const countdown =
    game.daysAway === 0
      ? t('startScreen.dashToday', 'Today')
      : game.daysAway === 1
        ? t('startScreen.dashTomorrow', 'Tomorrow')
        : t('startScreen.dashInDays', '{{count}} d', { count: game.daysAway });
  const who = game.opponent || t('startScreen.dashResumeGame', 'Game');
  const weekday = formatWeekday(game.date, locale, 'long');
  const date = formatDayMonth(game.date);
  const showDeparture = !!game.travel || !!game.mapsUrl;

  return (
    // The wrapper keeps the card and its departure sheet together; the sheet
    // itself is portalled, so the card never moves when it opens.
    <div className="relative">
      <div className="s1-hero p-5 text-ink">
        <HeroTop
          left={<LiveLabel quiet>{t('startScreen.dashNextMatch', 'Next match')}</LiveLabel>}
          right={<HeroChip>{countdown}</HeroChip>}
        />
        <button type="button" onClick={() => onOpen?.(game.id)} className={HERO_BODY}>
          {/* No kick-off time booked: the date becomes the number. */}
          <KickOff
            big={(game.time && formatClock(game.time)) || date || '–'}
            weekday={weekday || undefined}
            date={game.time ? date : undefined}
          />
          <Opponent who={who} t={t} className="mt-2" />
        </button>

        {/* WHEN TO LEAVE, and the pitch. Departure is kick-off minus the time
            you must already BE there minus the drive. Tapping it opens both
            adjustments; a pinned venue with no departure time gets the offer
            to set a starting point instead, where the coach is looking. */}
        {(showDeparture || game.fieldNumber) && (
          <StatStrip>
            {showDeparture && (
              <StatCell label={t('startScreen.dashDeparture', 'Departure')}>
                {game.travel ? (
                  <button
                    type="button"
                    onClick={() => setAdjusting(true)}
                    aria-haspopup="dialog"
                    aria-expanded={adjusting}
                    data-testid="next-match-departure"
                    className={`-mx-1 flex min-h-11 items-baseline gap-1.5 rounded-lg px-1 text-left ${HOME_FOCUS}`}
                  >
                    <b className={STAT_VALUE}>{formatClock(game.travel.departure)}</b>
                    {/* Just the drive; the tilde is the whole hedge on a guess. */}
                    <span className="text-[13px] font-medium text-ink-3">
                      · {game.travel.isEstimate ? `~${driveTime}` : driveTime}
                    </span>
                    <span className="text-[13px] text-ink-3" aria-hidden="true">{adjusting ? '▾' : '▸'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onSetStartingPoint}
                    className={`-mx-1 mt-1 block min-h-11 rounded-lg px-1 text-left text-[13px] font-semibold leading-snug text-ink-2 ${HOME_FOCUS}`}
                  >
                    <span className="text-ink underline decoration-ink-3 underline-offset-2">
                      {t('startScreen.setStartingPoint', 'Set a starting point')}
                    </span>
                    <span className="ml-1">{t('startScreen.setStartingPointWhy', 'to see when to leave')}</span>
                  </button>
                )}
              </StatCell>
            )}
            {game.fieldNumber && <PitchCell pitch={game.fieldNumber} t={t} />}
          </StatStrip>
        )}

        <AddressRow venue={venueName(game.venue)} sub={game.venueAddress ?? game.venueTown} href={game.venueMapUrl} t={t} />

        <HeroActions
          mapsUrl={game.mapsUrl}
          t={t}
          primary={
            <button type="button" onClick={() => onOpen?.(game.id)} className={PRIMARY_BTN}>
              {t('playtimePlanner.overview.openGame', 'Open the game')}
              <HomeIcon name="arrow" className="h-5 w-5" strokeWidth={2.4} />
            </button>
          }
        />
        {onMarkAbsences && (
          <button
            type="button"
            onClick={() => onMarkAbsences(game.id)}
            data-testid="next-match-mark-absences"
            className={`mt-2.5 flex h-12 w-full items-center justify-center rounded-full border border-dashed border-white/25 px-4 text-[15px] font-semibold text-ink-2 transition-colors hover:text-ink ${HOME_FOCUS}`}
          >
            {t('basicHome.markAbsences', 'Mark who is away')}
          </button>
        )}
        {/* The game's plan, as in the basic layout: quiet pills, the amber stays
            on "Avaa ottelu". They size to their words and wrap rather than
            squeeze, so "Näytä suunnitelma" fits a 320px screen. */}
        {planActions && (planActions.onShowPlan || planActions.onShare) && (
          <div className="mt-2.5 flex flex-wrap gap-2.5">
            {planActions.onShowPlan && (
              <button type="button" onClick={planActions.onShowPlan} className={PLAN_PILL} data-testid="next-match-show-plan">
                {t('basicHome.showPlan', 'Edit the plan')}
              </button>
            )}
            {planActions.onShare && (
              <button type="button" onClick={planActions.onShare} className={PLAN_PILL} data-testid="next-match-share">
                {t('basicHome.share', 'Share')}
              </button>
            )}
          </div>
        )}
      </div>

      {/* The two adjustments, in a bottom sheet: see DepartureSheet for why
          not a panel under the card. */}
      {adjusting && game.travel && (
        <DepartureSheet
          travel={game.travel}
          onAdjust={(next) => onAdjustTravel?.(game.id, next)}
          onClose={() => setAdjusting(false)}
          t={t}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------ the list */

/** How many rows the results / fixtures list shows; the rest live in Saved games. */
const LIST_ROWS = 3;

const LIST_ROW = `relative flex min-h-14 w-full items-center gap-3 rounded-2xl py-1.5 pl-3 pr-4 text-left transition-colors hover:bg-white/[0.03] ${HOME_FOCUS}`;

/** Hairline between rows, starting where the row's text does: after the badge, or at the edge (`plain`) when the rows have none. */
function RowRule({ plain = false }: { plain?: boolean }) {
  return <span className={`pointer-events-none absolute ${plain ? 'left-4' : 'left-14'} right-4 top-0 h-px bg-hairline`} aria-hidden="true" />;
}

/** One fixture in the list: when it is, not how it went. */
function UpcomingRow({ game, onOpen, locale, first, t }: {
  game: HomeUpcomingGame;
  onOpen?: (id: string) => void;
  locale: string;
  first: boolean;
  t: TFunction;
}) {
  return (
    <button type="button" onClick={() => onOpen?.(game.id)} className={LIST_ROW}>
      {!first && <RowRule />}
      <span className="grid h-8 w-8 flex-none place-items-center rounded-full bg-white/[0.08] font-display text-[13px] font-bold uppercase text-ink-2">
        {formatWeekday(game.date, locale, 'short')}
      </span>
      <span className="min-w-0 flex-1">
        <b className="line-clamp-2 break-words text-[15px] font-semibold leading-5 text-ink">
          {game.opponent || t('startScreen.dashResumeGame', 'Game')}
        </b>
        <span className="block break-words text-xs leading-[1.333] text-ink-3">
          <span>{formatDayMonth(game.date)}</span>
          {game.venueTown && <> · <span>{game.venueTown}</span></>}
        </span>
      </span>
      <span className="min-w-[46px] pr-[3px] text-right font-display text-[22px] font-bold italic leading-none text-ink-2 tabular-nums">
        {game.time ? formatClock(game.time) : '–'}
      </span>
    </button>
  );
}

/**
 * One result in the list. `accented` marks the match the coach last had open -
 * wayfinding, not status - and is suppressed by the caller when the card above
 * already shows that match (the same sentence twice in one glance).
 */
function RecentRow({ game, onOpen, accented, first, t }: {
  game: HomeRecentGame;
  onOpen?: (id: string) => void;
  accented?: boolean;
  first: boolean;
  t: TFunction;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen?.(game.id)}
      className={`${LIST_ROW} ${accented ? 'bg-action/[0.07] ring-1 ring-inset ring-action/45' : ''}`}
    >
      {!first && !accented && <RowRule />}
      {game.live ? (
        // Under way (C6): a green dot, never a result letter.
        <span className="grid h-8 w-8 flex-none place-items-center rounded-full bg-win/15" data-testid="home-recent-live">
          <i className="h-2 w-2 rounded-full bg-win" aria-hidden="true" />
        </span>
      ) : (
        <span className={`grid h-8 w-8 flex-none place-items-center rounded-full font-display text-[17px] font-bold leading-none ${RESULT_CLASSES[game.result].disc}`}>
          {badgeLetter(game.result, t)}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <b className="line-clamp-2 break-words text-[15px] font-semibold leading-5 text-ink">{game.opponent || '—'}</b>
        {/* Town only - see HomeRecentGame.venueTown for why not the venue. */}
        <span className="block break-words text-xs leading-[1.333] text-ink-3">
          {game.live && <span>{t('basicHome.underWayLower', 'in progress')}</span>}
          {game.live && game.date && ' · '}
          {game.date && <span>{formatDayMonth(game.date)}</span>}
          {game.date && game.venueTown && ' · '}
          {game.venueTown && <span>{game.venueTown}</span>}
        </span>
      </span>
      <span className="flex-none">
        <span
          className={`block min-w-[46px] pr-[3px] text-right font-display text-[28px] font-bold italic leading-none tabular-nums ${game.live ? 'text-ink-2' : RESULT_CLASSES[game.result].numeral}`}
          data-testid="home-recent-score"
        >
          {formatScore(game.ourScore, game.theirScore, game.homeOrAway)}
        </span>
        <HomeAwayMark homeOrAway={game.homeOrAway} />
      </span>
    </button>
  );
}


const SECTION_LABEL = 'text-xs font-bold uppercase tracking-[0.16em]';

/**
 * The Pelit-tab dashboard: the hero card for the match this screen is about,
 * then the latest results (or upcoming fixtures) as a list. Purely
 * presentational - all data is precomputed in `buildHomeSummary`.
 */
export function HomeDashboard({
  summary,
  onResume,
  onOpenGame,
  onAdjustTravel,
  onNewGame,
  onSetStartingPoint,
  onMarkAbsences,
  nextMatchPlan,
  afterHero,
  locale = 'fi',
  t,
}: {
  summary: HomeSummary;
  /** The next fixture's "Näytä suunnitelma" / "Jaa", when it has a plan. */
  nextMatchPlan?: NextMatchPlanActions;
  /**
   * What sits directly under the hero, above the list: "Uusi ottelu" (owner,
   * 2026-11-19 - starting a match is the next thing a coach looks for).
   */
  afterHero?: React.ReactNode;
  /** The next fixture's "Merkitse poissaolijat" (Onboarding v3). */
  onMarkAbsences?: (id: string) => void;
  onResume?: () => void;
  onOpenVuosi?: () => void;
  onOpenGame?: (id: string) => void;
  onAdjustTravel?: (id: string, next: { arrivalBufferMinutes?: number; travelMinutes?: number }) => void;
  /** Opens the new-game flow from the empty top card. */
  onNewGame?: () => void;
  /** Opens the settings where the starting point lives. */
  onSetStartingPoint?: () => void;
  /** The app language, for weekday names - the same default as i18n.ts. */
  locale?: string;
  t: TFunction;
}) {
  /**
   * Which list the coach is looking at. ONLY THE COACH'S EXPLICIT CHOICE IS
   * STORED - null until they tap the toggle - so the default stays derived
   * from what exists right now: booking the season's first fixture without
   * leaving Home switches the list to it. The toggle only renders when BOTH
   * exist - one kind of match is not a choice.
   */
  const [chosenStrip, setStrip] = useState<'upcoming' | 'recent' | null>(null);

  const hasBoth = summary.upcomingList.length > 0 && summary.recent.length > 0;
  const showing = summary.upcomingList.length === 0 ? 'recent'
    : summary.recent.length === 0 ? 'upcoming'
      : chosenStrip ?? 'upcoming';

  // The accent has a job only while the top card is showing something ELSE.
  const accentId = summary.upcoming ? summary.resume?.id : undefined;

  return (
    <>
      {/* Always something here - see NoMatchCard for why the slot must not
          be allowed to empty. */}
      {summary.upcoming
        ? <NextMatchCard game={summary.upcoming} onOpen={onOpenGame} onAdjustTravel={onAdjustTravel} onSetStartingPoint={onSetStartingPoint} onMarkAbsences={onMarkAbsences} planActions={nextMatchPlan} locale={locale} t={t} />
        : summary.resume
          ? <ResumeCard resume={summary.resume} onResume={onResume} locale={locale} t={t} />
          // Nothing booked and nothing open: the latest match played, with the
          // same Jatka action - a card that opens a real match beats a prompt.
          : summary.lastPlayed
            ? <ResumeCard resume={summary.lastPlayed} onResume={() => onOpenGame?.(summary.lastPlayed!.id)} locale={locale} t={t} />
            : <NoMatchCard onNewGame={onNewGame} t={t} />}
      {afterHero}
      {(summary.recent.length > 0 || summary.upcomingList.length > 0) && (
        <div>
          {/* THE TOGGLE IS THE LABEL, not a control above it: two words at the
              heading's own size cost no height. */}
          {/* The season record lives in Kilpailut / Tilastot (owner 2026-11-19),
              so this header is just the toggle and always fits one line. */}
          <div className="-mb-0.5 flex items-center gap-2 px-1">
            {hasBoth ? (
              <div className="flex items-center gap-1" role="tablist">
                {(['upcoming', 'recent'] as const).map((which, i) => (
                  <React.Fragment key={which}>
                    {i > 0 && <span className="text-ink-3" aria-hidden="true">·</span>}
                    <button
                      type="button"
                      role="tab"
                      aria-selected={showing === which}
                      onClick={() => setStrip(which)}
                      className={`${SECTION_LABEL} min-h-11 rounded-lg px-1 transition-colors ${HOME_FOCUS} ${
                        showing === which ? 'text-ink' : 'text-ink-3 hover:text-ink-2'
                      }`}
                    >
                      {which === 'upcoming'
                        ? t('startScreen.dashUpcoming', 'Upcoming')
                        : t('startScreen.dashRecent', 'Recent')}
                    </button>
                  </React.Fragment>
                ))}
              </div>
            ) : (
              <h2 className={`${SECTION_LABEL} flex min-h-11 items-center text-ink-3`}>
                {showing === 'upcoming'
                  ? t('startScreen.dashUpcoming', 'Upcoming')
                  : t('startScreen.dashRecent', 'Recent')}
              </h2>
            )}
          </div>
          <div className="s1-list p-0.5">
            {showing === 'upcoming'
              ? summary.upcomingList.slice(0, LIST_ROWS).map((game, i) => (
                  <UpcomingRow key={game.id} game={game} onOpen={onOpenGame} locale={locale} first={i === 0} t={t} />
                ))
              : summary.recent.slice(0, LIST_ROWS).map((game, i) => (
                  <RecentRow
                    key={game.id}
                    game={game}
                    onOpen={onOpenGame}
                    accented={!!accentId && game.id === accentId}
                    first={i === 0}
                    t={t}
                  />
                ))}
          </div>
        </div>
      )}
    </>
  );
}

/**
 * Which team the numbers below are about.
 *
 * Only shown when there is more than one team to choose between: a coach with
 * one team should not be asked a question with one answer.
 */
export function HomeTeamScopeSelect({
  teams,
  scope,
  onChange,
  allTeams = true,
  label,
  t,
}: {
  teams: Array<{ id: string; label: string }>;
  scope: string;
  onChange: (scope: string) => void;
  /** Offer "All teams" (a list that only makes sense for one team does not). */
  allTeams?: boolean;
  /** The field's accessible name, when it is not Home's numbers. */
  label?: string;
  t: TFunction;
}) {
  if (teams.length < 2) return null;
  return (
    <label
      className={`${HOME_CARD} relative flex min-h-14 w-full items-center gap-x-3 px-4 focus-within:ring-2 focus-within:ring-action tight:flex-col tight:items-stretch tight:pt-3`}
      data-testid="home-team-scope"
    >
      <span className="whitespace-nowrap text-xs font-bold uppercase tracking-[0.16em] text-ink-3">
        {t('startScreen.dashTeamLabel', 'Team')}
      </span>
      <select
        value={scope}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label ?? t('startScreen.dashTeamScope', 'Which team these numbers are about')}
        className="min-h-11 min-w-0 flex-1 appearance-none truncate bg-transparent pr-7 text-base font-semibold text-ink focus:outline-none [&>option]:bg-surface"
      >
        {allTeams && <option value="all">{t('startScreen.dashAllTeams', 'All teams')}</option>}
        {teams.map((team) => (
          <option key={team.id} value={team.id}>{team.label}</option>
        ))}
      </select>
      <HomeIcon name="chev" className="pointer-events-none absolute right-4 h-4 w-4 rotate-90 text-ink-3" strokeWidth={2} />
    </label>
  );
}

/* ------------------------------------------------- basic layout (Kevennetty näkymä) */

/** Basic card's plan row: sized to the words, wraps instead of squeezing. */
const BASIC_PLAN_PILL = `s1-ghost flex h-12 flex-auto items-center justify-center gap-2 whitespace-nowrap rounded-full px-5 text-[15px] font-semibold text-ink transition-colors ${HOME_FOCUS}`;

/** What the basic card knows about the game's plan (looked up asynchronously). */
export type BasicCardPlanState = 'loading' | 'none' | 'ready';

/**
 * The basic layout's next-match card (Onboarding v3, step 6; critical batch
 * "Home card"): planning first. The match, then what is known about its plan,
 * then ONE primary action:
 *
 *   future, no plan  "Ei vielä suunnitelmaa · N pelaajaa"   Suunnittele kokoonpano (+ Merkitse poissaolijat)
 *   future, plan     "✓ Kokoonpano ja vaihdot valmiina · N"  Avaa ottelu (+ Merkitse poissaolijat,
 *                                                            Muokkaa suunnitelmaa, Jaa)
 *   today, no plan   "Tänään"                                Aloita ottelu (+ Suunnittele kokoonpano)
 *   today, plan      "Tänään"                                Aloita ottelu (+ Muokkaa suunnitelmaa, Jaa)
 *
 * With a plan, the match is where the plan is seen (it opens on the plan
 * view), so before match day the primary opens the match - the same as the
 * card's title, which coaches do not read as a button. The clock never starts
 * without a press. The planner is for editing. While the plan lookup runs,
 * the primary keeps its place with no label, so it never jumps from one label
 * to the other (plan-visible spec, L8).
 *
 * The venue (a map link) and the car button for a pinned venue as on the full
 * card; no departure-time row - the basic layout leaves it out. The date is
 * not edited here (owner 2026-12-27): it changes in the match's own settings.
 */
export function BasicNextGameCard({
  game,
  planState,
  onOpen,
  onStart,
  onMarkAbsences,
  onPlanLineup,
  onShowPlan,
  onShare,
  locale,
  t,
}: {
  game: HomeUpcomingGame;
  planState: BasicCardPlanState;
  /** Opens the game on the pitch (the card body). */
  onOpen: () => void;
  /** Match day: "Aloita ottelu" (the attendance sheet, then the game). */
  onStart: () => void;
  /** "Merkitse poissaolijat" (the attendance sheet, saved for later). */
  onMarkAbsences: () => void;
  /** "Suunnittele kokoonpano": a plan for this game. */
  onPlanLineup?: () => void;
  onShowPlan?: () => void;
  onShare?: () => void;
  locale: string;
  t: TFunction;
}) {
  const gameDay = game.daysAway === 0;
  const countdown = gameDay
    ? t('startScreen.dashToday', 'Today')
    : game.daysAway === 1
      ? t('startScreen.dashTomorrow', 'Tomorrow')
      : t('startScreen.dashInDays', '{{count}} d', { count: game.daysAway });
  const when = [formatWeekdayDate(game.date, locale), game.time && formatClock(game.time)].filter(Boolean).join(' ');
  const players = t('basicHome.players', '{{count}} players', { count: game.squadCount ?? 0 });
  const planned = planState === 'ready';
  const unplanned = planState === 'none';
  const loading = planState === 'loading';
  // The one amber action: start on match day; before it, open the planned
  // match, or plan first. Null while the lookup runs before match day.
  const primary = gameDay
    ? { label: t('basicHome.startMatch', 'Start the match'), onClick: onStart }
    : planned
      ? { label: t('basicHome.openMatch', 'Open the match'), onClick: onOpen }
      : unplanned && onPlanLineup
        ? { label: t('basicHome.planLineup', 'Plan the lineup'), onClick: onPlanLineup }
        : loading
          ? null
          : { label: t('basicHome.markAbsences', 'Mark who is away'), onClick: onMarkAbsences };
  // The quiet second button: the other step that is still open.
  const secondary = gameDay
    ? unplanned && onPlanLineup ? { label: t('basicHome.planLineup', 'Plan the lineup'), onClick: onPlanLineup } : null
    : planned || (unplanned && onPlanLineup)
      ? { label: t('basicHome.markAbsences', 'Mark who is away'), onClick: onMarkAbsences }
      : null;

  return (
    <div className="s1-hero p-5 text-ink" data-testid="basic-next-game">
      <HeroTop
        left={<LiveLabel>{[t('startScreen.dashNextMatch', 'Next match'), when].filter(Boolean).join(' · ')}</LiveLabel>}
        right={<HeroChip>{countdown}</HeroChip>}
      />
      <button type="button" onClick={onOpen} className={`${HERO_BODY} mt-3`}>
        <BasicTitle game={game} t={t} />
        <span className="mt-2 flex items-center gap-2 text-[15px] text-ink-2" data-testid="basic-plan-line">
          {planned && <HomeIcon name="check" className="h-[18px] w-[18px] flex-shrink-0 text-win" strokeWidth={2.4} />}
          <span>
            {planned
              ? `${t('basicHome.planReady', 'Lineup and subs ready')} · ${players}`
              : unplanned
                ? `${t('basicHome.noPlanYet', 'No plan yet')} · ${players}`
                : players}
          </span>
        </span>
      </button>
      {/* Where, and the way there: the venue opens the map, the car button
          routes to a pinned venue. Unlike the full card the car button sits
          beside the venue, not beside the primary: the basic card's labels
          ("Suunnittele kokoonpano") need the whole width on a 360 px phone. */}
      <div className="flex items-center gap-3" data-testid="basic-venue-row">
        <div className="min-w-0 flex-1">
          <AddressRow venue={venueName(game.venue)} sub={game.venueAddress ?? game.venueTown} href={game.venueMapUrl} t={t} />
        </div>
        {game.mapsUrl && (
          <div className="mt-2">
            <DirectionsButton href={game.mapsUrl} t={t} size="h-12 w-12" />
          </div>
        )}
      </div>
      <div className="mt-4">
        {primary ? (
          <button type="button" onClick={primary.onClick} className={PRIMARY_BTN} data-testid="basic-primary">
            {primary.label}
          </button>
        ) : (
          // Holds the primary's place while the plan lookup runs (no label jump).
          <div className={`${PRIMARY_BTN} opacity-60`} aria-hidden="true" data-testid="basic-primary-pending" />
        )}
      </div>
      {secondary && (
        <div className="mt-2.5 flex">
          <button type="button" onClick={secondary.onClick} className={BASIC_GHOST_FULL} data-testid="basic-secondary">
            {secondary.label}
          </button>
        </div>
      )}
      {/* The plan pills size to their words (flex-auto) and wrap rather than
          squeeze: two equal halves cut "Muokkaa suunnitelmaa" to the pill's edge on
          a phone. Same rule as the full layout's PLAN_PILL row. */}
      {planned && (onShowPlan || onShare) && (
        <div className="mt-2.5 flex flex-wrap gap-2.5">
          {onShowPlan && (
            <button type="button" onClick={onShowPlan} className={BASIC_PLAN_PILL} data-testid="basic-show-plan">
              {t('basicHome.showPlan', 'Edit the plan')}
            </button>
          )}
          {onShare && (
            <button type="button" onClick={onShare} className={BASIC_PLAN_PILL} data-testid="basic-share">
              {t('basicHome.share', 'Share')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** A full-width quiet button under a card's primary action. */
const BASIC_GHOST_FULL = `s1-ghost flex min-h-12 w-full items-center justify-center gap-2 rounded-full px-4 py-2 text-center text-[15px] leading-tight font-semibold text-ink transition-colors ${HOME_FOCUS}`;

/** "<our team> – <opponent>": both sides, as the match sheet names them. */
function BasicTitle({ game, t }: { game: { teamName?: string; opponent: string; homeOrAway?: GameSide }; t: TFunction }) {
  const opponent = game.opponent || t('startScreen.dashResumeGame', 'Game');
  return (
    <span className="block min-w-0 break-words font-display text-[28px] font-bold leading-[1.1] tracking-[0.005em] text-ink">
      {formatTeams(game.teamName || t('newGameSetupModal.defaultTeamName', 'My Team'), opponent, game.homeOrAway)}
    </span>
  );
}

/** "Edellinen ottelu · la 9.1.": the label of every card about a game behind the coach. */
function PreviousLabel({ date, time, locale, t }: { date?: string; time?: string; locale: string; t: TFunction }) {
  return (
    <span className={`${HERO_LABEL} text-ink-3`} data-testid="basic-previous-label">
      {[t('basicHome.previousGame', 'Previous match'), [date ? formatWeekdayDate(date, locale) : '', time && formatClock(time)].filter(Boolean).join(' ')]
        .filter(Boolean)
        .join(' · ')}
    </span>
  );
}

/** "Tänään" or "N pv sitten" on a card about a past game. */
const daysAgoChip = (days: number, t: TFunction): string =>
  days <= 0 ? t('startScreen.dashToday', 'Today') : t('basicHome.overdueDays', '{{count}} d ago', { count: days });

/** "+ Suunnittele seuraava ottelu": the date and opponent, then the plan (the next-match step). */
function PlanNextLabel({ t }: { t: TFunction }) {
  return (
    <>
      {/* One inline run, so a wrapped label reads "+ Suunnittele / seuraava
          ottelu", centred, as in the mock - not an icon column beside a
          text column. */}
      <span>
        <HomeIcon name="plus" className="mr-1.5 inline-block h-4 w-4 -translate-y-px align-middle" strokeWidth={2.6} />
        {t('basicHome.planNext', 'Plan the next match')}
      </span>
    </>
  );
}

/**
 * The basic card for the newest game, finished (c7b): the result, both teams,
 * "Ei seuraavaa ottelua", then planning the next one first and sharing the
 * match report. Only while no future match is booked - a booked match wins.
 */
export function BasicEndedCard({ game, onOpen, onPlanNext, onShareReport, locale, t }: {
  game: HomeResumeGame;
  onOpen: () => void;
  onPlanNext?: () => void;
  onShareReport?: () => void;
  locale: string;
  t: TFunction;
}) {
  const result = resultOf(game.ourScore, game.theirScore);
  return (
    <div className="s1-hero s1-hero-quiet p-5 text-ink" data-testid="basic-ended-game">
      <HeroTop left={<PreviousLabel date={game.date} locale={locale} t={t} />} right={<ResultPill result={result} t={t} />} />
      <button type="button" onClick={onOpen} className={`${HERO_BODY} mt-3 flex items-end justify-between gap-3`}>
        <BasicTitle game={game} t={t} />
        <span
          className={`${RESULT_CLASSES[result].numeral} shrink-0 font-display text-[44px] font-extrabold italic leading-none tabular-nums`}
          data-testid="basic-score"
        >
          {formatScore(game.ourScore, game.theirScore, game.homeOrAway)}
        </span>
      </button>
      <p className="mt-2 text-[15px] text-ink-2">{t('basicHome.noNextGame', 'No next match')}</p>
      <div className="mt-4">
        <button type="button" onClick={onPlanNext} disabled={!onPlanNext} className={PRIMARY_BTN} data-testid="basic-plan-next">
          <PlanNextLabel t={t} />
        </button>
      </div>
      {onShareReport && (
        <div className="mt-2.5 flex">
          <button type="button" onClick={onShareReport} className={BASIC_GHOST_FULL} data-testid="basic-share-report">
            <HiOutlineShare className="h-5 w-5" aria-hidden="true" />
            {t('gameStatsModal.shareReport', 'Share match report')}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * A past match whose clock ran and that was never ended (c6stale): "Kesken"
 * and where it stopped, a grey score (not a result yet), and "Päätä ottelu",
 * which ends it so it counts.
 */
export function BasicStaleCard({ game, daysAgo, onOpen, onEndMatch, onPlanNext, ending, locale, t }: {
  game: HomeResumeGame;
  daysAgo: number;
  onOpen: () => void;
  onEndMatch?: () => void;
  onPlanNext?: () => void;
  /** "Päätä ottelu" is saving. */
  ending?: boolean;
  locale: string;
  t: TFunction;
}) {
  return (
    <div className="s1-hero s1-hero-quiet p-5 text-ink" data-testid="basic-stale-game">
      <HeroTop left={<PreviousLabel date={game.date} locale={locale} t={t} />} right={<HeroChip>{daysAgoChip(daysAgo, t)}</HeroChip>} />
      <button type="button" onClick={onOpen} className={`${HERO_BODY} mt-3 flex items-end justify-between gap-3`}>
        <BasicTitle game={game} t={t} />
        <span className="shrink-0 font-display text-[44px] font-extrabold italic leading-none tabular-nums text-ink-3" data-testid="basic-score">
          {formatScore(game.ourScore, game.theirScore, game.homeOrAway)}
        </span>
      </button>
      <p className="mt-2 text-[15px] text-ink-2" data-testid="basic-stale-line">
        {`${t('basicHome.unfinished', 'Unfinished')} · ${periodClock(game, t)}`}
      </p>
      <div className="mt-4">
        <button
          type="button"
          onClick={onEndMatch}
          disabled={!onEndMatch || ending}
          className={PRIMARY_BTN}
          data-testid="basic-end-match"
        >
          {t('timerOverlay.endMatchButton', 'End match')}
        </button>
      </div>
      {onPlanNext && (
        <div className="mt-2.5 flex">
          <button type="button" onClick={onPlanNext} className={BASIC_GHOST_FULL} data-testid="basic-plan-next">
            <PlanNextLabel t={t} />
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * The newest game, whose day is over without it ever kicking off (r2HomePast):
 * "Tulosta ei ole kirjattu". Planning the next match is the main path; the
 * result can be recorded afterwards, and a match that never happened removed.
 * The title still opens the match.
 */
export function BasicPastCard({ game, onOpen, onPlanNext, onRecordResult, onDelete, locale, t }: {
  game: HomeUpcomingGame;
  onOpen: () => void;
  onPlanNext?: () => void;
  onRecordResult?: () => void;
  /** "Poista" (the caller confirms first). */
  onDelete?: () => void;
  locale: string;
  t: TFunction;
}) {
  return (
    <div className="s1-hero s1-hero-quiet p-5 text-ink" data-testid="basic-past-game">
      <HeroTop
        left={<PreviousLabel date={game.date} time={game.time} locale={locale} t={t} />}
        right={<HeroChip>{daysAgoChip(game.daysOverdue ?? 0, t)}</HeroChip>}
      />
      <button type="button" onClick={onOpen} className={`${HERO_BODY} mt-3`}>
        <BasicTitle game={game} t={t} />
      </button>
      <p className="mt-2 text-[15px] text-ink-2" data-testid="basic-no-result">
        {t('basicHome.noResultRecorded', 'No result recorded')}
      </p>
      <div className="mt-4">
        <button type="button" onClick={onPlanNext} disabled={!onPlanNext} className={PRIMARY_BTN} data-testid="basic-plan-next">
          <PlanNextLabel t={t} />
        </button>
      </div>
      {onRecordResult && (
        <div className="mt-2.5 flex">
          <button type="button" onClick={onRecordResult} className={BASIC_GHOST_FULL} data-testid="basic-record-result">
            {t('basicHome.recordResult', 'Record the result')}
          </button>
        </div>
      )}
      {onDelete && (
        <div className="mt-2 flex justify-center">
          <button
            type="button"
            onClick={onDelete}
            className={`min-h-11 rounded-lg px-3 text-[15px] font-semibold text-ink-2 underline underline-offset-4 hover:text-ink ${HOME_FOCUS}`}
            data-testid="basic-delete-game"
          >
            {t('basicHome.deleteGame', 'Remove')}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Under a future match's card: one quiet row for the previous match whose
 * result is missing (r2HomeNextPlusPast). "Kirjaa tulos" records it; ✕ hides
 * the row for that game for good.
 */
export function BasicMissingResultRow({ game, onRecordResult, onDismiss, locale, t }: {
  game: HomeUpcomingGame;
  onRecordResult?: () => void;
  onDismiss: () => void;
  locale: string;
  t: TFunction;
}) {
  return (
    <div className={`${HOME_CARD} flex min-h-14 items-center gap-2 py-2 pl-4 pr-1.5`} data-testid="basic-missing-result">
      <div className="min-w-0 flex-1">
        <p className="break-words text-[15px] leading-snug text-ink">{t('basicHome.missingResult', 'The previous match has no result')}</p>
        <p className="break-words text-[13px] leading-snug text-ink-3">
          {[game.opponent, formatWeekdayDate(game.date, locale)].filter(Boolean).join(' · ')}
        </p>
      </div>
      {onRecordResult && (
        <button
          type="button"
          onClick={onRecordResult}
          className={`min-h-11 flex-shrink-0 rounded-lg px-2 text-[15px] font-semibold text-ink underline underline-offset-4 ${HOME_FOCUS}`}
          data-testid="basic-missing-result-record"
        >
          {t('basicHome.recordResult', 'Record the result')}
        </button>
      )}
      <button
        type="button"
        onClick={onDismiss}
        aria-label={t('common.close', 'Close')}
        className={`grid h-11 w-11 flex-shrink-0 place-items-center rounded-full text-ink-3 hover:bg-white/[0.06] hover:text-ink ${HOME_FOCUS}`}
        data-testid="basic-missing-result-dismiss"
      >
        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
}

/**
 * Under a planned next match, while nothing later is booked (hpPlanned):
 * "+ Suunnittele seuraava ottelu / Lisää päivä ja vastustaja, sitten
 * kokoonpano". Opens the next-match step, which creates nothing by itself.
 */
export function BasicPlanNextRow({ onPlanNext, t }: { onPlanNext: () => void; t: TFunction }) {
  return (
    <button
      type="button"
      onClick={onPlanNext}
      data-testid="basic-plan-next-row"
      className={`flex min-h-14 w-full items-center gap-3.5 rounded-[22px] border border-dashed border-action/50 py-2.5 pl-4 pr-4 text-left transition-colors hover:bg-white/[0.04] ${HOME_FOCUS}`}
    >
      <span className="grid h-8 w-8 flex-shrink-0 place-items-center rounded-full bg-action/15 text-action">
        <HomeIcon name="plus" className="h-4 w-4" strokeWidth={2.6} />
      </span>
      <span className="min-w-0 flex-1">
        <b className="block break-words text-base font-semibold leading-snug text-ink">{t('basicHome.planNext', 'Plan the next match')}</b>
        <span className="block break-words text-[13px] leading-snug text-ink-3">
          {t('basicHome.planNextHint', 'Add the date and opponent, then the lineup')}
        </span>
      </span>
      <HomeIcon name="chev" className="h-4 w-4 flex-shrink-0 text-ink-3" strokeWidth={2} />
    </button>
  );
}

/**
 * The basic card while the account has no games at all: "Uusi ottelu". (Once
 * a game exists, a game behind the coach has its own card - see HomeBasic.)
 */
export function BasicNoNextGameCard({ onNewGame, t }: { onNewGame?: () => void; t: TFunction }) {
  return (
    <div className="s1-hero s1-hero-quiet p-5 text-ink" data-testid="basic-no-next-game">
      <HeroTop left={<span className={`${HERO_LABEL} text-ink-3`}>{t('basicHome.nextGame', 'Next game')}</span>} />
      <p className="mt-2 text-[15px] text-ink-2">{t('startScreen.dashNoMatchesYet', 'No matches yet.')}</p>
      <div className="mt-4">
        <button type="button" onClick={onNewGame} className={PRIMARY_BTN} data-testid="basic-new-game">
          <HomeIcon name="plus" className="h-5 w-5" strokeWidth={2.4} />
          {t('basicHome.newGame', 'New game')}
        </button>
      </div>
    </div>
  );
}

/**
 * "Joulufutis 12.12. valmis · Tee raportti": a plan's day is played and its
 * day report is not written yet (useDayReportPrompt holds the rule). One row
 * in both layouts; tapping it opens the day report.
 */
export function DayReportPromptRow({ planName, onOpen, t }: {
  planName: string;
  onOpen: () => void;
  t: TFunction;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="home-day-report-prompt"
      className={`${HOME_CARD} flex min-h-14 w-full items-center gap-3.5 py-2.5 pl-4 pr-4 text-left transition-colors hover:bg-white/[0.04] ${HOME_FOCUS}`}
    >
      <HomeIcon name="check" className="h-[22px] w-[22px] flex-shrink-0 text-win" strokeWidth={2} />
      <span className="min-w-0 flex-1 break-words text-base font-semibold leading-snug text-ink">
        {t('planDayReport.homeDone', '{{name}} done', { name: planName })}
        <span className="text-ink-3"> · </span>
        <span className="text-action">{t('planDayReport.homeAction', 'Write the summary')}</span>
      </span>
      <HomeIcon name="chev" className="h-4 w-4 flex-shrink-0 text-ink-3" strokeWidth={2} />
    </button>
  );
}

export default HomeDashboard;
