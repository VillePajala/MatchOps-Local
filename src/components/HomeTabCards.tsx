'use client';

import React from 'react';
import type { TFunction } from 'i18next';
import type { IconType } from 'react-icons';
import { HiOutlineChartBar, HiOutlineIdentification, HiOutlineTrophy, HiOutlineUser, HiOutlineUserGroup } from 'react-icons/hi2';
import type { HomeCompetition, HomeCounts, HomeSummary } from '@/utils/homeSummary';
import type { TeamRecord } from '@/utils/teamRecord';
import { RESULT_CLASSES, type GameResult } from '@/utils/gameResult';
import { EmptyCard } from '@/components/StateCards';
import { HyphenatedText } from '@/components/HyphenatedText';
import { HOME_FOCUS, HomeIcon, badgeLetter } from '@/components/HomeDashboard';

/**
 * The cards of Home's Seura, Kilpailut and Tilastot tabs (owner's pick,
 * 2027-01-02). Purely presentational: every figure comes from `buildHomeSummary`.
 * Sizes are in rem so they follow the coach's text size; `tight:` restacks a
 * card when that leaves too little room.
 */

type Record3 = Pick<TeamRecord, 'wins' | 'ties' | 'losses'>;

const EYEBROW = 'text-xs font-semibold uppercase leading-[1.35] tracking-[0.09em]';
const CARD_LABEL = 'text-xs font-bold uppercase leading-[1.35] tracking-[0.16em] text-ink-3';
const CAPTION = 'block text-[0.8125rem] font-semibold leading-tight text-ink-2';
const NUMERAL = 'font-display font-extrabold italic leading-none tabular-nums whitespace-nowrap';
const CHEVRON = <HomeIcon name="chev" className="h-4 w-4 flex-none text-ink-3" strokeWidth={2} />;

/** The season label to show, or null for the off-season (it has no label of its own). */
const seasonLabelOf = (vuosi: HomeSummary['vuosi']): string | null =>
  vuosi && vuosi.label !== 'off-season' ? vuosi.label : null;

const seasonTitle = (vuosi: HomeSummary['vuosi'], t: TFunction): string =>
  [t('startScreen.dashSeason', 'Season'), seasonLabelOf(vuosi)].filter(Boolean).join(' ');

/** Green light in the corner for a season with more wins than losses; otherwise neutral, never red. */
const heroTone = (r: Record3): string => (r.wins > r.losses ? 's1-hero-win' : 's1-hero-quiet');

/** Win / loss colour for a goal difference; level stays neutral. */
const goalDiffClass = (diff: number): string => (diff > 0 ? 'text-win' : diff < 0 ? 'text-loss' : 'text-ink-2');

/** "+3" / "-2" / "0". */
const signedDiff = (diff: number): string => `${diff > 0 ? '+' : ''}${diff}`;

/** "8 voittoa" -> "voittoa": the word under a number that is drawn on its own. */
const wordOf = (counted: string): string => counted.replace(/^\s*\d+\s*/, '');

const recordWords = (r: TeamRecord, t: TFunction) => ({
  games: t('startScreen.clubRecordGames', '{{count}} games', { count: r.gamesPlayed }),
  wins: t('seasonTournamentModal.recordWins', '{{count}} wins', { count: r.wins }),
  draws: t('seasonTournamentModal.recordDraws', '{{count}} draws', { count: r.ties }),
  losses: t('seasonTournamentModal.recordLosses', '{{count}} losses', { count: r.losses }),
});

/** The W-D-L figures in the result colours, as one inline run. */
function RecordFigures({ record, className = '', t }: { record: Record3; className?: string; t: TFunction }) {
  const title = t('startScreen.dashRecordTitle', 'Wins - draws - losses');
  return (
    <span className={`${NUMERAL} pr-[2px] ${className}`} title={title}>
      <span className="sr-only">{title}: </span>
      <span className="text-win">{record.wins}</span>
      <span className="text-ink-3">-</span>
      <span className="text-draw">{record.ties}</span>
      <span className="text-ink-3">-</span>
      <span className="text-loss">{record.losses}</span>
    </span>
  );
}

/**
 * The season's record as a hero's big figure. It fills the width of its
 * container (`@container` on the parent) up to `maxRem`, whatever the digits.
 */
function BigRecord({ record, maxRem, t }: { record: Record3; maxRem: number; t: TFunction }) {
  const title = t('startScreen.dashRecordTitle', 'Wins - draws - losses');
  const digits = `${record.wins}${record.ties}${record.losses}`.length;
  const dash = <span className="mx-[0.02em] inline-block text-ink-3 opacity-55">-</span>;
  return (
    <span
      className={`${NUMERAL} inline-flex items-baseline`}
      style={{ fontSize: `min(${maxRem}rem, ${(100 / (0.5 * digits + 0.95)).toFixed(1)}cqi)` }}
      title={title}
    >
      <span className="sr-only">{title}: </span>
      <span className="s1-numeral-win inline-block pr-[0.06em]">{record.wins}</span>
      {dash}
      <span className="s1-numeral-draw inline-block pr-[0.06em]">{record.ties}</span>
      {dash}
      <span className="s1-numeral-loss inline-block pr-[0.06em]">{record.losses}</span>
    </span>
  );
}

/** Wins, draws and losses as one bar, in proportion. A result with none has no part; nothing played is an empty track. */
function ResultBar({ record, size = 'h-2.5', testId }: { record: Record3; size?: string; testId?: string }) {
  const parts = [
    { key: 'wins', n: record.wins, tone: 's1-bar-win' },
    { key: 'draws', n: record.ties, tone: 's1-bar-draw' },
    { key: 'losses', n: record.losses, tone: 's1-bar-loss' },
  ].filter((part) => part.n > 0);
  return (
    <span
      className={`flex w-full gap-[3px] overflow-hidden rounded-full ${size} ${parts.length === 0 ? 'bg-white/[0.08]' : ''}`}
      aria-hidden="true"
      data-testid={testId}
    >
      {parts.map((part) => (
        <span
          key={part.key}
          className={`h-full rounded-[2px] ${part.tone}`}
          style={{ flexGrow: part.n, flexBasis: 0 }}
          data-testid={testId ? `${testId}-${part.key}` : undefined}
        />
      ))}
    </span>
  );
}

const formLabel = (form: GameResult[], t: TFunction): string =>
  `${t('startScreen.dashForm', 'Recent form')}: ${form.map((r) => badgeLetter(r, t)).join(' ')}`;

/** A team's last results as small letter discs, NEWEST FIRST, in the same colours as Pelit's results list. */
function FormDiscs({ form, t }: { form: GameResult[]; t: TFunction }) {
  return (
    <span className="flex items-center gap-[5px]" role="img" aria-label={formLabel(form, t)} data-testid="team-row-form">
      {form.map((r, i) => (
        <span
          key={i}
          aria-hidden="true"
          data-result={r}
          className={`grid h-6 min-w-6 place-items-center rounded-full px-1 font-display text-[0.8125rem] font-bold leading-none tight:h-8 tight:min-w-8 ${RESULT_CLASSES[r].disc}`}
        >
          {badgeLetter(r, t)}
        </span>
      ))}
    </span>
  );
}

/** The blocks' height on each side of the line; a side with nothing on it only has room for a draw. */
const BLOCK = 42;
const DRAW = 28;

/**
 * The season's last results as blocks on a line, NEWEST FIRST: a win stands on
 * it, a loss hangs under it, a draw sits on it. Always five places, so one
 * result is not a full-width block.
 */
function FormBlocks({ form, t }: { form: GameResult[]; t: TFunction }) {
  const line = form.includes('W') ? BLOCK : DRAW / 2;
  const below = form.includes('L') ? BLOCK : DRAW / 2;
  const place = {
    W: { tone: 's1-block-win', top: line - BLOCK, height: BLOCK },
    D: { tone: 's1-block-draw', top: line - DRAW / 2, height: DRAW },
    L: { tone: 's1-block-loss', top: line, height: BLOCK },
  };
  return (
    <span
      className="relative mt-4.5 grid grid-cols-5 gap-2.5"
      style={{ height: line + below }}
      role="img"
      aria-label={formLabel(form, t)}
      data-testid="competitions-form"
    >
      <span className="absolute inset-x-0 h-px bg-white/[0.16]" style={{ top: line }} aria-hidden="true" />
      {form.map((r, i) => {
        const { tone, top, height } = place[r];
        return (
          <span key={i} className="relative" aria-hidden="true">
            <span
              data-result={r}
              className={`absolute inset-x-0 mx-auto grid max-w-15 place-items-center font-display text-[min(1.5rem,25px)] font-extrabold leading-none ${tone}`}
              style={{ top, height }}
            >
              {badgeLetter(r, t)}
            </span>
          </span>
        );
      })}
    </span>
  );
}

/* ------------------------------------------------------------------- Seura */

/** The teams' kit colours as stripes in the club card's corner. */
function KitStripes({ colors }: { colors: readonly string[] }) {
  return (
    <span
      className="pointer-events-none absolute inset-0 -z-10 [mask-image:linear-gradient(180deg,#000_35%,transparent_96%)]"
      aria-hidden="true"
      data-testid="club-stripes"
    >
      <span className="absolute -top-5 right-3.5 flex h-65 origin-top -skew-x-[22deg] gap-[5px] tight:right-1.5">
        {colors.map((color) => (
          <span
            key={color}
            className={`h-full shadow-[inset_0_0_0_1px_rgb(255_255_255/0.14)] tight:w-[13px] ${colors.length > 3 ? 'w-4.5' : 'w-6'}`}
            style={{ backgroundColor: color }}
          />
        ))}
      </span>
    </span>
  );
}

/** A long club name steps down a size, so a word never breaks in the middle. */
const clubTitleSize = (title: string): string => {
  const longestWord = Math.max(...title.split(/[\s-]+/).map((word) => word.length));
  if (longestWord > 15) return 'text-[1.625rem] tight:text-[1.25rem]';
  if (title.length > 14 || longestWord > 11) return 'text-[2.125rem] tight:text-[1.5rem]';
  return 'text-[2.75rem] tight:text-[2rem]';
};

/** A count, or a dash until it is known, so a still-loading 0 never reads as "you have none". */
function ClubCount({ n, size }: { n: number | undefined; size: string }) {
  if (n === undefined) return <span className={`${NUMERAL} ${size} block text-ink-3`} aria-hidden="true">–</span>;
  return <span className={`${NUMERAL} ${size} block w-fit pr-[0.06em] ${n > 0 ? 's1-numeral' : 'text-ink-3'}`}>{n}</span>;
}

/**
 * Seura tab: the club card. The club's name on its teams' kit colours, three
 * tappable counts (players the biggest) that open their managers, and the
 * season's record for the WHOLE club: every team, the current club season,
 * friendlies out (the summary built with teamFilter 'all', never the Pelit /
 * Tilastot team choice). The record opens Tilastot. No top scorer: Home is about
 * teams, not individuals (owner, 2026-11-21).
 *
 * Counts show a dash until the enriched summary has loaded. The record appears
 * once the season has a played game; before that a quiet "Ei pelejä tällä kaudella".
 */
export function HomeClubCard({ title, kitColors = [], counts, vuosi, onPlayers, onTeams, onPersonnel, onRecord, t }: {
  /** The shared club name from the team names, or the neutral "Seura". */
  title: string;
  /** The teams' kit colours, in the teams' order; repeats and missing ones are left out. */
  kitColors?: ReadonlyArray<string | undefined>;
  counts?: HomeCounts;
  /** The club-wide season record (all teams; see above). */
  vuosi: HomeSummary['vuosi'];
  onPlayers?: () => void;
  onTeams?: () => void;
  onPersonnel?: () => void;
  /** Opens Tilastot (the record's own numbers in full). */
  onRecord?: () => void;
  t: TFunction;
}) {
  const seasonLabel = seasonLabelOf(vuosi);
  const colors = Array.from(new Set(kitColors.filter((c): c is string => !!c))).slice(0, 4);
  const well = (onClick?: () => void) =>
    `s1-well flex min-w-0 flex-col p-3 text-left transition-[filter] ${HOME_FOCUS} ${
      onClick ? 'hover:brightness-110 active:brightness-125' : 'cursor-not-allowed opacity-40'
    }`;
  const smallCount = (n: number | undefined, label: string, Icon: IconType, onClick: (() => void) | undefined, testId: string) => (
    <button type="button" onClick={onClick} disabled={!onClick} data-testid={testId} className={`${well(onClick)} justify-center gap-2`}>
      <span className="flex w-full items-center gap-2.5">
        <span className="s1-disc h-8.5! w-8.5!" aria-hidden="true"><Icon className="h-5 w-5" /></span>
        <span className="min-w-0 flex-1"><ClubCount n={n} size="text-[2.25rem]" /></span>
        {CHEVRON}
      </span>
      {/* The FI "Taustahenkilöt" carries a soft hyphen, so it breaks at the compound and nowhere else. */}
      <span className="max-w-full text-sm font-semibold leading-tight text-ink [hyphens:manual] [overflow-wrap:anywhere]">{label}</span>
    </button>
  );
  const playerSize = !counts?.players
    ? 'text-[4rem]'
    : counts.players > 99
      ? 'text-[min(4.25rem,84px)]'
      : 'text-[min(6.5rem,120px)]';
  return (
    <div className="s1-hero s1-hero-quiet px-4 pb-4.5 text-ink" data-testid="club-card">
      <div className={`relative isolate -mx-4 overflow-hidden rounded-t-[28px] py-4.5 pl-5 ${colors.length > 0 ? 'pr-28 tight:pr-21' : 'pr-5'}`}>
        {colors.length > 0 && <KitStripes colors={colors} />}
        <h2 className={`break-words font-display font-bold leading-[1.04] text-ink text-balance ${clubTitleSize(title)}`}>{title}</h2>
        {seasonLabel && (
          <p className="mt-1.5 text-[0.9375rem] leading-snug text-ink-2" data-testid="club-card-season-label">{seasonTitle(vuosi, t)}</p>
        )}
      </div>
      <div className="grid grid-cols-[1fr_1.06fr] gap-2.5 tight:grid-cols-1">
        <button
          type="button"
          onClick={onPlayers}
          disabled={!onPlayers}
          data-testid="club-count-players"
          className={`${well(onPlayers)} justify-between gap-2`}
        >
          <span className="flex w-full items-center justify-between">
            <span className="s1-disc" aria-hidden="true"><HiOutlineUser className="h-[21px] w-[21px]" /></span>
            {CHEVRON}
          </span>
          <span className="block">
            <ClubCount n={counts?.players} size={playerSize} />
            <span className="mt-1.5 block text-base font-semibold leading-tight text-ink">{t('startScreen.rowPlayers', 'Players')}</span>
          </span>
        </button>
        <div className="grid min-w-0 gap-2.5 tight:grid-cols-2">
          {smallCount(counts?.teams, t('startScreen.rowTeams', 'Teams'), HiOutlineUserGroup, onTeams, 'club-count-teams')}
          {smallCount(counts?.personnel, t('startScreen.rowPersonnel', 'Personnel'), HiOutlineIdentification, onPersonnel, 'club-count-personnel')}
        </div>
      </div>
      {vuosi && vuosi.gamesPlayed === 0 && (
        <p className="mt-4.5 px-1 text-sm leading-snug text-ink-3" data-testid="club-card-no-games">
          {t('startScreen.clubRecordNone', 'No games this season')}
        </p>
      )}
      {vuosi && vuosi.gamesPlayed > 0 && <ClubRecord vuosi={vuosi} onOpen={onRecord} t={t} />}
    </div>
  );
}

/** The club's season: the bar, then each number over its word. Read out as one sentence. */
function ClubRecord({ vuosi, onOpen, t }: { vuosi: NonNullable<HomeSummary['vuosi']>; onOpen?: () => void; t: TFunction }) {
  const words = recordWords(vuosi, t);
  const label = t('startScreen.clubRecordLabel', 'Season record · all teams');
  const aria = t('startScreen.clubRecordAria', '{{label}}: {{games}}, {{wins}}, {{draws}}, {{losses}}', { label, ...words });
  const cells = [
    { key: 'games', n: vuosi.gamesPlayed, word: words.games, tone: 'text-ink' },
    { key: 'wins', n: vuosi.wins, word: words.wins, tone: 'text-win' },
    { key: 'draws', n: vuosi.ties, word: words.draws, tone: 'text-draw' },
    { key: 'losses', n: vuosi.losses, word: words.losses, tone: 'text-loss' },
  ];
  const body = (
    <span className="block min-w-0 flex-1" aria-hidden="true">
      <span className="block text-xs font-semibold uppercase leading-[1.35] tracking-[0.05em] text-ink-3">{label}</span>
      <span className="mt-2 block"><ResultBar record={vuosi} testId="club-record-bar" /></span>
      <span className="mt-3 flex flex-wrap justify-between gap-x-3.5 gap-y-2.5 tight:grid tight:grid-cols-2">
        {cells.map((cell) => (
          <span key={cell.key} data-testid={`club-record-${cell.key}`}>
            <span className={`${NUMERAL} block text-[1.75rem] ${cell.tone}`}>{cell.n}</span>{' '}
            <span className={`${CAPTION} mt-1`}>{wordOf(cell.word)}</span>
          </span>
        ))}
      </span>
    </span>
  );
  if (!onOpen) {
    return <div role="group" aria-label={aria} className="mt-3.5 px-1 py-1" data-testid="club-card-season">{body}</div>;
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={aria}
      className={`-mx-1.5 mt-3.5 flex w-[calc(100%+12px)] items-center gap-2.5 rounded-[12px] px-2.5 py-1 text-left hover:bg-white/[0.04] ${HOME_FOCUS}`}
      data-testid="club-card-season"
    >
      {body}
      {CHEVRON}
    </button>
  );
}

/* --------------------------------------------------------------- Kilpailut */

/**
 * Kilpailut tab's hero: the club season (the previous one while the current has
 * no game yet) - the full record, "N games · GF–GA" and the last five results
 * of the same games. It opens OVERALL stats: the record is the club season's,
 * not one league's.
 */
export function HomeSeasonHero({ vuosi, onOpen, t }: {
  vuosi: HomeSummary['vuosi'];
  onOpen?: () => void;
  t: TFunction;
}) {
  const played = !!vuosi && vuosi.gamesPlayed > 0;
  const form = played ? vuosi.form ?? [] : [];
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={!onOpen}
      data-testid="competitions-hero"
      className={`s1-hero ${vuosi ? heroTone(vuosi) : 's1-hero-quiet'} block w-full px-5 pb-4.5 pt-4 text-left text-ink transition-opacity enabled:hover:opacity-95 ${HOME_FOCUS}`}
    >
      <span className="flex items-center justify-between gap-3">
        <span className={`${EYEBROW} text-ink-2`}>{seasonTitle(vuosi, t)}</span>
        {CHEVRON}
      </span>
      {played ? (
        <span className="mt-2.5 block @container">
          <span className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
            <BigRecord record={vuosi} maxRem={4.5} t={t} />
            <span className="flex items-baseline gap-[5px] text-sm leading-none text-ink-2" data-testid="competitions-hero-line">
              <span className={`${NUMERAL} text-[1.375rem] text-ink`}>{vuosi.gamesPlayed}</span>{' '}
              {t('startScreen.dashGamesWord', 'games', { count: vuosi.gamesPlayed })}
              <span className="text-ink-3" aria-hidden="true">·</span>
              <span className={`${NUMERAL} text-[1.375rem] text-ink`}>{`${vuosi.goalsFor}–${vuosi.goalsAgainst}`}</span>
            </span>
          </span>
        </span>
      ) : (
        <span className="mt-2 block font-display text-[1.75rem] font-bold leading-tight text-ink" data-testid="competitions-hero-line">
          {vuosi ? t('startScreen.dashStatsEmpty', 'No games played yet') : t('startScreen.tabSeasons', 'Competitions')}
        </span>
      )}
      {form.length > 0 && <FormBlocks form={form} t={t} />}
    </button>
  );
}

/** A tournament's day as a calendar leaf: amber while it is ahead. Without a date, a trophy. */
function DateLeaf({ startDate, ahead, locale }: { startDate?: string; ahead: boolean; locale: string }) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(startDate ?? '');
  const date = m && new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const shell = 'flex w-[3.25rem] flex-none flex-col overflow-hidden rounded-[11px] bg-white/10 text-center ring-1 ring-inset ring-white/10';
  // A date that does not exist (2027-13-45) would roll over to another month.
  if (!date || date.getMonth() + 1 !== Number(m[2]) || date.getDate() !== Number(m[3])) {
    return (
      <span className={`${shell} min-h-13 items-center justify-center text-ink-3`} aria-hidden="true">
        <HiOutlineTrophy className="h-6 w-6" />
      </span>
    );
  }
  return (
    <span className={shell} data-testid="date-leaf" data-ahead={ahead}>
      <span
        className={`block px-0.5 pb-1 pt-[5px] text-xs font-bold leading-none ${
          ahead ? 'bg-linear-to-b from-[#ffc14a] to-[#ff9d1f] text-on-action' : 'bg-white/[0.14] text-ink-2'
        }`}
      >
        {date.toLocaleDateString(locale, { month: 'short' }).replace(/\.$/, '')}
      </span>{' '}
      <span className={`${NUMERAL} block pb-1.5 pt-[5px] text-[1.625rem] text-ink`}>{date.getDate()}</span>
    </span>
  );
}

/**
 * Kilpailut tab: leagues or tournaments. The header (with how many there are)
 * opens the manager; under it the few that matter now with their results
 * (`shownCompetitions`), so the tab stays short however many there are. A row
 * opens that competition.
 */
export function HomeCompetitionsCard({ kind, title, icon: Icon, count, items, onOpenAll, onOpenItem, locale, testId, t }: {
  kind: 'season' | 'tournament';
  title: string;
  icon: IconType;
  count?: number;
  items: HomeCompetition[];
  onOpenAll?: () => void;
  onOpenItem?: (item: HomeCompetition) => void;
  locale: string;
  testId: string;
  t: TFunction;
}) {
  return (
    <div className="s1-list overflow-hidden">
      <button
        type="button"
        onClick={onOpenAll}
        disabled={!onOpenAll}
        data-testid={testId}
        className={`flex min-h-15 w-full items-center gap-2.5 rounded-t-[22px] py-2.5 pl-3 pr-4 text-left transition-colors enabled:hover:bg-white/[0.04] disabled:opacity-40 ${HOME_FOCUS} focus-visible:ring-inset`}
      >
        <span className="s1-disc" aria-hidden="true"><Icon className="h-[21px] w-[21px]" /></span>
        <span className="min-w-0 flex-1 break-words text-base font-semibold leading-snug text-ink">{title}</span>
        {count !== undefined && <span className={`${NUMERAL} pr-[2px] text-2xl leading-none text-ink-2`}>{count}</span>}
        {CHEVRON}
      </button>
      {items.map((item) => {
        const played = item.record.gamesPlayed > 0;
        const figures = played && <RecordFigures record={item.record} className="flex-none text-[1.625rem]" t={t} />;
        const name = 'font-display text-[1.375rem] font-bold leading-[1.1] text-ink break-words text-pretty';
        return (
          <button
            key={item.id}
            type="button"
            onClick={onOpenItem ? () => onOpenItem(item) : undefined}
            disabled={!onOpenItem}
            data-testid={`${testId}-item`}
            className={`block w-full border-t border-hairline px-4.5 pb-3.5 pt-3 text-left transition-colors last:rounded-b-[22px] enabled:hover:bg-white/[0.04] ${HOME_FOCUS} focus-visible:ring-inset`}
          >
            {kind === 'season' ? (
              <>
                <span className="flex items-end justify-between gap-3.5">
                  <span className={`${name} min-w-0 flex-1`}>{item.name}</span>
                  {figures}
                </span>
                <span className="mt-2.5 block"><ResultBar record={item.record} size="h-1.5" /></span>
              </>
            ) : (
              <span className="flex items-center gap-3.5">
                <DateLeaf startDate={item.startDate} ahead={item.ahead} locale={locale} />
                <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3.5 gap-y-1">
                  <span className={`${name} min-w-0 flex-[1_1_7.5rem]`}>{item.name}</span>
                  {figures}
                </span>
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ---------------------------------------------------------------- Tilastot */

/** Tilastot tab with nothing played yet: what will be here. */
export function HomeStatsEmpty({ t }: { t: TFunction }) {
  return (
    <EmptyCard
      hero
      icon={HiOutlineChartBar}
      title={t('startScreen.dashStatsEmpty', 'No games played yet')}
      body={t('startScreen.dashStatsEmptyHint', "The season record and each team's results appear here after the first game.")}
      testId="home-stats-empty"
    />
  );
}

const RING_RADIUS = 84;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

/** The season's games as a ring split by result, clockwise from the top: wins, draws, losses. */
function ResultRing({ record }: { record: Record3 }) {
  const parts = [
    { key: 'wins', n: record.wins, from: '#63efa6', to: '#2fcf7d' },
    { key: 'draws', n: record.ties, from: '#c3c9d3', to: '#8f97a6' },
    { key: 'losses', n: record.losses, from: '#ff9a9a', to: '#f25c5c' },
  ].filter((part) => part.n > 0);
  const total = parts.reduce((sum, part) => sum + part.n, 0);
  const gap = parts.length > 1 ? 9 : 0;
  return (
    <svg viewBox="0 0 200 200" className="h-full w-full" aria-hidden="true" data-testid="stats-ring">
      <defs>
        {parts.map((part) => (
          <linearGradient key={part.key} id={`home-ring-${part.key}`} x1="0" y1="0" x2="0" y2="1">
            <stop stopColor={part.from} />
            <stop offset="1" stopColor={part.to} />
          </linearGradient>
        ))}
      </defs>
      {parts.map((part, i) => {
        const before = parts.slice(0, i).reduce((sum, p) => sum + p.n, 0);
        const length = (part.n / total) * RING_LENGTH;
        return (
          <circle
            key={part.key}
            cx="100"
            cy="100"
            r={RING_RADIUS}
            fill="none"
            stroke={`url(#home-ring-${part.key})`}
            strokeWidth="18"
            strokeDasharray={`${Math.max(length - gap, 2)} ${RING_LENGTH}`}
            strokeDashoffset={-((before / total) * RING_LENGTH + gap / 2)}
            transform="rotate(-90 100 100)"
            data-testid={`stats-ring-${part.key}`}
            data-n={part.n}
          />
        );
      })}
    </svg>
  );
}

/**
 * Tilastot tab's hero: the club season's games as a ring, the record and the
 * goal difference. It opens overall stats. The card below splits it per team.
 */
export function HomeStatsHero({ vuosi, onOpenOverall, t }: {
  vuosi: HomeSummary['vuosi'];
  onOpenOverall?: () => void;
  t: TFunction;
}) {
  if (!vuosi) return null;
  // Nothing played yet: one clear message instead of a row of zeros.
  if (vuosi.gamesPlayed === 0) return <HomeStatsEmpty t={t} />;
  return (
    <button
      type="button"
      onClick={onOpenOverall}
      disabled={!onOpenOverall}
      data-testid="stats-hero"
      className={`s1-hero ${heroTone(vuosi)} block w-full px-5 pb-5.5 pt-4.5 text-left text-ink transition-opacity enabled:hover:opacity-95 ${HOME_FOCUS}`}
    >
      <span className="flex items-center justify-between gap-3">
        <span className={`${EYEBROW} text-ink-2`}>{seasonTitle(vuosi, t)}</span>
        {onOpenOverall && CHEVRON}
      </span>
      <span className="mt-3.5 flex flex-wrap items-center justify-center gap-x-5.5 gap-y-4.5">
        <span className="relative h-37 w-37 flex-none">
          <ResultRing record={vuosi} />
          <span className="absolute inset-0 flex flex-col items-center justify-center" data-testid="stats-games">
            <span className={`${NUMERAL} s1-numeral pr-[0.06em] text-[min(3.5rem,70px)]`}>{vuosi.gamesPlayed}</span>{' '}
            <span className="mt-0.5 text-[min(0.8125rem,16px)] font-semibold leading-tight text-ink-2">
              {t('startScreen.dashGamesWord', 'games', { count: vuosi.gamesPlayed })}
            </span>
          </span>
        </span>
        <span className="block min-w-0 flex-[1_1_6rem] @container">
          <BigRecord record={vuosi} maxRem={3.25} t={t} />
          <span className={`${CAPTION} mt-1`}>{t('startScreen.dashTileRecord', 'W–D–L')}</span>
          <span className="my-3 block h-px bg-hairline" />
          <span className={`${NUMERAL} block text-[2.25rem] ${goalDiffClass(vuosi.goalDifference)}`} data-testid="stats-goal-diff">
            {signedDiff(vuosi.goalDifference)}
          </span>
          <span className={`${CAPTION} mt-1`}>{t('startScreen.dashTileGoalDiff', 'Goal diff')}</span>
        </span>
      </span>
    </button>
  );
}

/** "+5 Maaliero" - the coloured goal difference with its label. */
function GoalDiff({ diff, t }: { diff: number; t: TFunction }) {
  return (
    <span className="flex items-baseline gap-[5px] whitespace-nowrap" data-testid="team-row-goal-diff">
      <span className={`${NUMERAL} text-lg leading-none ${goalDiffClass(diff)}`}>{signedDiff(diff)}</span>
      <span className="text-xs font-medium leading-none text-ink-3">{t('startScreen.dashTileGoalDiff', 'Goal diff')}</span>
    </span>
  );
}

/**
 * Tilastot tab: "Joukkueet" - one row per team that played in the hero's
 * games (same club season, team scope, played-only, no friendlies): kit
 * swatch, name, W-D-L, then the last five results and the goal difference. Most games
 * first, then by name. A row opens overall stats filtered to that team.
 *
 * With only ONE team in scope a team row would repeat the hero, so the card
 * shows that team's home / away split instead (not tappable: the stats view
 * has no home / away filter).
 *
 * Replaced the top-scorers card (owner, 2026-11-21): Home is about teams.
 */
export function HomeTeamsCard({ summary, teams, onOpenTeam, t }: {
  summary: Pick<HomeSummary, 'teamRecords' | 'homeAway'>;
  /** The team pills' options: the display name and kit colour per team id. */
  teams: ReadonlyArray<{ id: string; label: string; color?: string }>;
  onOpenTeam?: (teamId: string) => void;
  t: TFunction;
}) {
  const records = summary.teamRecords ?? [];
  if (records.length === 0) return null;
  const heading = (text: string) => <h3 className={`${CARD_LABEL} px-4.5 pb-1.5 pt-4`}>{text}</h3>;
  const rule = (i: number) => (i > 0 ? 'border-t border-hairline' : '');

  if (records.length === 1) {
    const split = summary.homeAway;
    if (!split) return null;
    const sides = [
      ['home', t('startScreen.dashAtHome', 'Home'), split.home],
      ['away', t('startScreen.dashAway', 'Away'), split.away],
    ] as const;
    return (
      <div className="s1-list pb-1.5" data-testid="home-away">
        {heading(t('startScreen.dashHomeAway', 'Home and away'))}
        {sides.map(([key, label, rec], i) => (
          <div key={key} className={`px-4.5 pb-3.5 pt-3 ${rule(i)}`} data-testid={`home-away-${key}`}>
            <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <b className="text-base font-semibold leading-snug text-ink">{label}</b>
              {rec.gamesPlayed > 0 ? (
                <span className="flex items-baseline gap-3.5">
                  <RecordFigures record={rec} className="text-[1.75rem]" t={t} />
                  <GoalDiff diff={rec.goalDifference} t={t} />
                </span>
              ) : (
                <span className="text-[0.8125rem] leading-snug text-ink-3">{t('startScreen.dashNoGames', 'No games')}</span>
              )}
            </span>
            <span className="mt-2.5 block"><ResultBar record={rec} size="h-[5px]" /></span>
          </div>
        ))}
      </div>
    );
  }

  const byId = new Map(teams.map((team) => [team.id, team]));
  const rows = records
    .map((r) => {
      const team = r.teamId ? byId.get(r.teamId) : undefined;
      const name = team?.label || r.fallbackName || t('startScreen.dashNoTeam', 'No team');
      return { ...r, name, color: team?.color };
    })
    .sort((a, b) => b.gamesPlayed - a.gamesPlayed || a.name.localeCompare(b.name));

  return (
    <div className="s1-list overflow-hidden" data-testid="home-teams">
      {heading(t('startScreen.dashTeamsCard', 'Teams'))}
      {rows.map((r, i) => {
        const body = (
          <>
            {/* Kit swatch, as in the teams list: the team's own colour, or an
                empty outline so the names still line up. */}
            <span
              aria-hidden="true"
              className="w-3 flex-none rounded-[5px] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.16)]"
              style={r.color ? { backgroundColor: r.color } : undefined}
              data-testid="team-row-swatch"
            />
            <span className="min-w-0 flex-1">
              <span className="flex min-w-0 items-start justify-between gap-3">
                <b className="min-w-0 break-words text-base font-semibold leading-tight text-ink" data-testid="team-row-name">{r.name}</b>
                <RecordFigures record={r} className="text-[1.625rem]" t={t} />
              </span>
              <span className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                {r.form.length > 0 ? <FormDiscs form={r.form} t={t} /> : <span />}
                <GoalDiff diff={r.goalDifference} t={t} />
              </span>
            </span>
          </>
        );
        const row = `flex w-full items-stretch gap-3 px-4 py-3 text-left ${rule(i)}`;
        return onOpenTeam ? (
          <button
            key={r.teamId || 'legacy'}
            type="button"
            onClick={() => onOpenTeam(r.teamId)}
            data-testid={`team-row-${r.teamId || 'legacy'}`}
            className={`${row} transition-colors last:rounded-b-[22px] hover:bg-white/[0.04] ${HOME_FOCUS} focus-visible:ring-inset`}
          >
            {body}
          </button>
        ) : (
          <div key={r.teamId || 'legacy'} data-testid={`team-row-${r.teamId || 'legacy'}`} className={row}>
            {body}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Tilastot tab: the ways into the stats views, two by two. With little room
 * (large text) each tile is a row of its own.
 */
export function HomeStatsLinks({ links }: {
  links: ReadonlyArray<{ id: string; label: string; icon: IconType; onClick?: () => void }>;
}) {
  return (
    <div className="grid grid-cols-2 gap-2.5 tight:grid-cols-1" data-testid="home-stats-grid">
      {links.map(({ id, label, icon: Icon, onClick }) => (
        <button
          key={id}
          type="button"
          onClick={onClick}
          data-testid={`home-stats-${id}`}
          className={`s1-list grid min-w-0 grid-cols-[1fr_auto] items-center gap-x-3 gap-y-3 p-3.5 text-left transition-[filter] hover:brightness-110 active:brightness-125 tight:grid-cols-[auto_1fr_auto] ${HOME_FOCUS}`}
        >
          <span className="s1-disc" aria-hidden="true"><Icon className="h-[21px] w-[21px]" /></span>
          {CHEVRON}
          <span className="col-span-2 min-w-0 break-words text-base font-semibold leading-tight text-ink tight:order-none tight:col-span-1 tight:col-start-2 tight:row-start-1">
            <HyphenatedText text={label} />
          </span>
        </button>
      ))}
    </div>
  );
}
