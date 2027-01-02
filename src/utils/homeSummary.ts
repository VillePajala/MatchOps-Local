/**
 * Home dashboard summary - pure computation of the Pelit-tab dashboard data
 * (the current club-season "Vuosi" record + a recent-games strip) from the saved
 * games. Computed once upstream (page.tsx) and passed to StartScreen, which stays
 * presentational.
 *
 * "Season" here always means the CLUB SEASON (Vuosi), derived from today's date
 * and the coach's configured season window - never one of the coach's Kaudet.
 */
import type { SavedGamesCollection, AppState, Player, Season, Tournament } from '@/types';
import type { CompetitionCardItem } from '@/components/CompetitionCard';
import { planDeparture, DEFAULT_ARRIVAL_BUFFER_MINUTES, type TravelPlan, type Coordinates } from './travelPlan';
import { mapsDirectionsUrl, mapsSearchUrl } from '@/config/externalLinks';
import { DEFAULT_GAME_ID } from '@/config/constants';
import { filterGameIds } from '@/components/GameStatsModal/utils/gameFilters';
import { getClubSeasonForDate } from './clubSeason';
import { resolveGameResult, withGameSide, type GameResult, type GameSide } from './gameResult';
import { computeCompetitionRecord, computeTeamRecord, type TeamRecord } from './teamRecord';
import { countsAsPlayed, hasBeenPlayed, hasTimerProgress, isNeverStarted, isUnderWay } from './matchPlayedDefault';
import { periodEndSeconds } from './matchStructure';
import { daysBetween } from './todayIso';

/**
 * Whole days from one ISO date to another, floored at zero.
 *
 * Built from the date parts rather than from timestamps: a match is "tomorrow"
 * because of the calendar, not because of 24 hours, and Finland changes clocks
 * twice a season. Parsed as UTC so the arithmetic cannot be nudged across a day
 * boundary by the device's own zone.
 */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A date the fixture logic can compare and count with.
 *
 * Dates are compared as STRINGS here, which is exact for ISO and nonsense for
 * anything else: "not-a-date" sorts after "2026-09-17", so a corrupt value
 * would otherwise surface as a fixture happening today. Shape-checking first
 * keeps a bad row invisible rather than inventing a match from it.
 */
function isUsableDate(value: string | undefined): value is string {
  return !!value && ISO_DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

/**
 * How long after the scheduled end a match that never kicked off still counts
 * as the next one: a late start, a long half-time, a coach opening the app at
 * the pitch a little after the whistle. Past this, the match is treated
 * exactly like one from yesterday that never kicked off.
 */
export const KICKOFF_GRACE_MINUTES = 30;

/**
 * Minutes after local midnight until which a match dated TODAY still counts as
 * upcoming: kick-off + regulation length (periods x period length) +
 * {@link KICKOFF_GRACE_MINUTES}. Null when it has no usable kick-off time - a
 * match without a time is upcoming for its whole day, because there is
 * nothing to measure from.
 *
 * WHY NOT THE DATE ALONE. Date-only made a match "upcoming" until midnight
 * even after it should have been played, and a match booked for 10:00 that
 * never started kept the next-game card on the evening of its day. Date plus
 * kick-off is what a coach means by "the next game".
 *
 * A window that runs past midnight (a 23:30 kick-off) simply lasts until the
 * date turns, when the date rule takes over.
 */
export function upcomingUntilMinutes(
  game: Pick<AppState, 'gameTime' | 'numberOfPeriods' | 'periodDurationMinutes'>,
): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(game.gameTime?.trim() ?? '');
  if (!m) return null;
  const hours = Number(m[1]);
  const minutes = Number(m[2]);
  if (hours > 23 || minutes > 59) return null;
  const periods = Number.isFinite(game.numberOfPeriods) && game.numberOfPeriods > 0 ? game.numberOfPeriods : 2;
  const periodLength =
    Number.isFinite(game.periodDurationMinutes) && game.periodDurationMinutes > 0 ? game.periodDurationMinutes : 10;
  return hours * 60 + minutes + periods * periodLength + KICKOFF_GRACE_MINUTES;
}

/**
 * Whether a match's day is over for the fixture logic: dated before today, or
 * dated today and past its kick-off window (see {@link upcomingUntilMinutes}).
 * Without `now` (minutes after local midnight) only the date counts.
 */
export function isFixtureDayOver(
  game: Pick<AppState, 'gameDate' | 'gameTime' | 'numberOfPeriods' | 'periodDurationMinutes'>,
  today: string,
  nowMinutes?: number,
): boolean {
  const date = game.gameDate || '';
  if (date < today) return true;
  if (date > today || nowMinutes === undefined) return false;
  const until = upcomingUntilMinutes(game);
  return until !== null && nowMinutes >= until;
}

/**
 * Whether a match has visibly begun (review R2, "started = played"): its clock
 * ran, something was recorded against it (`hasBeenPlayed` - the app's one
 * evidence rule), it has a score, or its status moved past "not started".
 *
 * A match that has NOT begun is still ahead of the coach whatever its
 * "played" flag says and whatever its date: a game created this morning with
 * the flag on, or last Saturday's game that never kicked off, is not a 0-0
 * result. Home shows it as the next game, never as "Viimeisin peli 0-0".
 */
export function hasMatchStarted(game: AppState, today: string): boolean {
  if (game.gameStatus && game.gameStatus !== 'notStarted') return true;
  if ((game.homeScore ?? 0) > 0 || (game.awayScore ?? 0) > 0) return true;
  return hasBeenPlayed(game, today);
}

/**
 * When the match was created, for ordering matches on the same day and time:
 * `createdAt`, else the timestamp in the id (`game_<ms>_...`), else 0.
 */
function creationOrder(id: string, game: AppState): number {
  const created = game.createdAt ? Date.parse(game.createdAt) : NaN;
  if (!Number.isNaN(created)) return created;
  const fromId = Number.parseInt(id.split('_')[1] ?? '', 10);
  return Number.isNaN(fromId) ? 0 : fromId;
}

/** Where a game sits in the playing-time plan it was created from. */
export type PlanGameOrder = Record<string, { planId: string; index: number }>;

/**
 * Nearest first by date, then by kick-off time (a match without a time after
 * the timed ones that day), then - for two games created from the SAME plan -
 * in the plan's game order (a tournament day's games are often booked before
 * their times are known, and "Peli 1" must come before "Peli 2" however they
 * were created), then in the order the coach created them (R5).
 */
function compareFixturesWith(planOrder: PlanGameOrder | undefined) {
  return (a: [string, AppState], b: [string, AppState]): number => {
    const byDate = (a[1].gameDate || '').localeCompare(b[1].gameDate || '');
    if (byDate !== 0) return byDate;
    const ta = a[1].gameTime || '';
    const tb = b[1].gameTime || '';
    if (ta !== tb) {
      if (!ta) return 1;
      if (!tb) return -1;
      return ta.localeCompare(tb);
    }
    const pa = planOrder?.[a[0]];
    const pb = planOrder?.[b[0]];
    if (pa && pb && pa.planId === pb.planId && pa.index !== pb.index) return pa.index - pb.index;
    return creationOrder(a[0], a[1]) - creationOrder(b[0], b[1]);
  };
}

/**
 * Played matches, newest first: by date, then by kick-off time (later first),
 * a match without a time after the timed ones that day, then the most recently
 * created first. Not simply `compareFixtures` reversed, which would put the
 * untimed match of a day first.
 */
function compareNewestFirst(a: [string, AppState], b: [string, AppState]): number {
  const byDate = (b[1].gameDate || '').localeCompare(a[1].gameDate || '');
  if (byDate !== 0) return byDate;
  const ta = a[1].gameTime || '';
  const tb = b[1].gameTime || '';
  if (ta !== tb) {
    if (!ta) return 1;
    if (!tb) return -1;
    return tb.localeCompare(ta);
  }
  return creationOrder(b[0], b[1]) - creationOrder(a[0], a[1]);
}

export interface HomeRecentGame {
  id: string;
  opponent: string;
  ourScore: number;
  theirScore: number;
  /** Our side: the score is written home team first. */
  homeOrAway: GameSide;
  result: GameResult;
  date: string;
  isFriendly: boolean;
  /**
   * The town, and only the town.
   *
   * These cards are 108px wide and the opponent already truncates in them, so
   * a venue NAME here would be three characters and an ellipsis. A town is
   * short by nature and answers the question the card actually raises at a
   * glance - was that the away one - which the full name does not do better.
   */
  venueTown?: string;
  /**
   * The match is under way (C6): listed with a green dot and "käynnissä",
   * never with a result letter, and never counted.
   */
  live?: boolean;
}

/**
 * A match that has not been played yet, nearest first.
 *
 * WHY THIS EXISTS AT ALL. A coach creates the fixture days ahead, and until now
 * the app stored it and showed it NOWHERE: the recent strip filters unplayed
 * games out (correctly - it is history), and nothing else looked for them. The
 * data was already being entered and already being ignored.
 */
export interface HomeUpcomingGame {
  id: string;
  opponent: string;
  /** Our side: the home team is named first. */
  homeOrAway?: GameSide;
  /** ISO date, so the caller can format it in the coach's language. */
  date: string;
  time?: string;
  venue?: string;
  /**
   * The town the venue is in, taken from the pinned address.
   *
   * Worth its own line on an away fixture: the venue's name says which pitch,
   * the town says how far away the afternoon is - and a coach reading the card
   * on Thursday is asking the second question, not the first.
   */
  venueTown?: string;
  /** The written street address, for the travel row. */
  venueAddress?: string;
  fieldNumber?: string;
  /**
   * Turn-by-turn directions, or null when the venue was only typed.
   * Coordinates only - see mapsDirectionsUrl for why a name will not do.
   */
  mapsUrl: string | null;
  /**
   * The venue on a map (the venue row's link): the pin when there is one, else
   * a Maps search for the venue as written. "Look", not "go" - unlike `mapsUrl`
   * this may be a search, so it never sits on the car button. Null without a venue.
   */
  venueMapUrl?: string | null;
  /** Whole days from today: 0 = today, 1 = tomorrow. Drives the countdown. */
  daysAway: number;
  /**
   * Whole days since its date, for a match that never kicked off and whose day
   * has passed (basic Home's "Siirrä päivää / Poista" card, R2). Absent otherwise.
   */
  daysOverdue?: number;
  /** Our side's name on this match ('' when none) - the basic Home card's title. */
  teamName?: string;
  /** How many players are in this match's squad (selected), for "N pelaajaa". */
  squadCount?: number;
  /**
   * When to set off, when there is enough to work it out: a kick-off time, a
   * pinned venue, and a home ground to leave from. Null whenever any of those
   * is missing - a confidently wrong departure time is the one output nobody
   * wants. See `travelPlan`.
   */
  travel: TravelPlan | null;
}

export interface HomeVuosi extends TeamRecord {
  /** Club-season label, e.g. "24/25". */
  label: string;
  /** The last five results of the SAME games as the record (played, no friendlies), newest first. */
  form?: GameResult[];
}

export interface HomeResumeGame {
  id: string;
  opponent: string;
  ourScore: number;
  theirScore: number;
  homeOrAway: 'home' | 'away';
  /** false while a match is still in progress (drives a "kesken" hint). */
  isPlayed: boolean;
  /**
   * When and where, the same facts the next-match card carries.
   *
   * The Jatka card sits in the same slot and showed only an opponent and a
   * score, so the two read as different kinds of thing when they are both
   * just "the match this screen is about".
   */
  date?: string;
  time?: string;
  venue?: string;
  venueTown?: string;
  /** The written street address, for the travel row of a match still to be played. */
  venueAddress?: string;
  fieldNumber?: string;
  /** Our side's name ('' when none): the basic card's "<our team> – <opponent>" title. */
  teamName?: string;
  /**
   * Turn-by-turn directions to the venue, when the match is PINNED to one.
   *
   * Null for a location that was only typed. A car button that opens a search
   * for "Itainen alue" promises navigation and delivers a region, so the
   * button does not render at all rather than render dishonestly.
   */
  mapsUrl: string | null;
  /** The venue on a map - see HomeUpcomingGame.venueMapUrl. */
  venueMapUrl?: string | null;
  currentPeriod?: number;
  timeElapsedSeconds?: number;
  /** Where the period being played ends on the match clock: a running clock never shows more. */
  periodEndSeconds?: number;
  /** The clock has started and the match has not reached full time. */
  inProgress?: boolean;
  /** The match has kicked off (not `isNeverStarted`) - false for one still ahead. */
  started?: boolean;
}

/**
 * The basic layout's ONE card (critical batch, "Basic Home card: states").
 * Priority: a match running > the next match (today or later) > the newest
 * past game, by its state > nothing at all.
 *
 *   running  under way and dated today or later: "Käynnissä", "Jatka ottelua"
 *   next     never kicked off and its day not over: plan / absences / start
 *   ended    the newest past game counts as played, nothing booked ahead
 *   stale    the newest past game kicked off and was never ended: "Päätä ottelu"
 *   past     the newest past game never kicked off: "Tulosta ei ole kirjattu"
 *   empty    no games
 *
 * The NEWEST past game decides, so recording an older game never takes over
 * Home, and a booked future match always wins over any past game.
 */
export type BasicHomeCard =
  | { kind: 'running'; game: HomeResumeGame }
  | { kind: 'next'; game: HomeUpcomingGame }
  | { kind: 'ended'; game: HomeResumeGame }
  | { kind: 'stale'; game: HomeResumeGame; daysAgo: number }
  | { kind: 'past'; game: HomeUpcomingGame }
  | { kind: 'empty' };

/** Entity counts for the Joukkue / Kilpailut tab headers. */
export interface HomeCounts {
  players: number;
  teams: number;
  personnel: number;
  seasons: number;
  tournaments: number;
}

/**
 * One team's line on the Tilastot tab's "Joukkueet" card: its record over the
 * same club-season games as the hero, and its latest results.
 */
export interface HomeTeamRecord extends TeamRecord {
  /** The team's id, or '' for games that name no team ('legacy'). */
  teamId: string;
  /** Our side's name on the team's latest game - for a team no longer in the list. */
  fallbackName: string;
  /** The last five results, newest first. */
  form: GameResult[];
}

/**
 * One active league or tournament: the same facts the manager's card shows
 * (see CompetitionCard), with its matches and goals.
 */
export interface HomeCompetition extends CompetitionCardItem {
  id: string;
  games: number;
  goals: number;
  /** Wins, draws and losses of its played games - the same figures as the manager's card. */
  record: TeamRecord;
  /** Today or still to come (a tournament's date leaf is amber then). */
  ahead: boolean;
}

export interface HomeSummary {
  /** The resumable game (current game id) as a card - null when none. */
  resume: HomeResumeGame | null;
  /**
   * The most recent match played, in the same shape as `resume`, for the top
   * card to fall back to.
   *
   * SEPARATE FROM `resume` on purpose. `resume` means "the match you have
   * open", and the recent-strip accent is keyed to that - blurring the two
   * would have the accent point at a match the coach never opened. This is
   * only ever the card's last resort, when there is no fixture and no current
   * game: deleting both used to leave the top of Home blank, and a card that
   * opens your latest match beats a prompt that opens nothing.
   */
  lastPlayed: HomeResumeGame | null;
  /**
   * Club-season record - null when season dates are not configured. It is the
   * current season's, or the previous season's (with its own label) while the
   * current one has no game yet.
   */
  vuosi: HomeVuosi | null;
  /** Most recent played games, newest first. */
  recent: HomeRecentGame[];
  /** The next unplayed fixture, nearest first - null when none is booked. */
  upcoming: HomeUpcomingGame | null;
  /** The fixtures after it, for the Tulevat strip. Empty when none. */
  upcomingList: HomeUpcomingGame[];
  /** Entity counts (0 when the source collection wasn't provided). */
  counts: HomeCounts;
  /** True once the entity data has been supplied (the enriched build), so the
      UI can tell "0 because empty" from "0 because not loaded yet". */
  countsReady: boolean;
  /**
   * The hero's games split per team, most games first (Tilastot's "Joukkueet"
   * card). Empty when no season config or nothing played.
   */
  teamRecords?: HomeTeamRecord[];
  /** The same games split home / away - the card's view when only one team played. */
  homeAway?: { home: TeamRecord; away: TeamRecord } | null;
  /**
   * The active (not archived) leagues and tournaments, newest first, and the
   * few Kilpailut shows with their results. Absent until the entity data has
   * loaded.
   */
  competitions?: {
    seasons: HomeCompetition[];
    tournaments: HomeCompetition[];
    /** The leagues on Kilpailut's "Sarjat" card - see `shownCompetitions`. */
    shownSeasons: HomeCompetition[];
    /** The tournaments on its "Turnaukset" card. */
    shownTournaments: HomeCompetition[];
  };
  /** Every played game in scope (not capped like `recent`) - the basic Home's "Pelatut pelit · N". */
  playedCount?: number;
  /** Every game in scope, played or not - the basic Home's "Kaikki ottelut" row (R5). */
  gameCount?: number;
  /** The basic layout's card (only with `startedDecidesPlayed`). See {@link BasicHomeCard}. */
  basicCard?: BasicHomeCard;
  /**
   * Under a future match's card: the newest past game when it never kicked off
   * ("Edellisen ottelun tulos puuttuu"), until the future match's day. Null
   * otherwise (basic layout only).
   */
  missingResult?: HomeUpcomingGame | null;
  /** A match later than the card's next match is booked (hides "Suunnittele seuraava ottelu"). */
  hasLaterMatch?: boolean;
}

export interface HomeSummaryOptions {
  /** Today, ISO YYYY-MM-DD - injected so the computation stays pure/testable. */
  today: string;
  /**
   * The device's local time of day, in minutes after midnight (the same clock
   * `today` was read from). With it, a match dated today stops being upcoming
   * once its kick-off window has passed (`isFixtureDayOver`); without it,
   * today's matches count as upcoming all day.
   */
  nowMinutes?: number;
  /** Minutes to be at the ground before kick-off. Warm-up, lineup, changing. */
  arrivalBufferMinutes?: number;
  /**
   * Where the team sets off from, as the coach set it. Undefined means no
   * departure time - which is correct: without a starting point there is
   * nothing to measure from, and a guess would be invisible and uncorrectable.
   */
  startingPoint?: Coordinates | null;
  clubSeasonStartDate?: string;
  clubSeasonEndDate?: string;
  /** The Vuosi bar only shows once the coach has configured season dates. */
  hasConfiguredSeasonDates?: boolean;
  /** How many recent games to surface (default 6). */
  recentLimit?: number;
  /** The persisted current game id - drives the resume card. */
  currentGameId?: string | null;
  /** Master roster - for the players count. */
  roster?: Player[];
  /**
   * Which team the dashboard is about: a team id, 'legacy' for games naming no
   * team, or 'all'.
   *
   * A coach with one team per competition was shown every team's games added
   * together - a goal difference summing squads that never played each other,
   * that no squad ever had. The record has to say
   * whose it is.
   */
  teamFilter?: string;
  /**
   * The basic layout: compute its one card (`basicCard`, `missingResult`,
   * `hasLaterMatch`). Whether a match counts as played no longer depends on
   * the layout - both use the played rule (`countsAsPlayed`).
   */
  startedDecidesPlayed?: boolean;
  teamsCount?: number;
  personnelCount?: number;
  seasonsCount?: number;
  tournamentsCount?: number;
  /** Leagues and tournaments, for the Kilpailut tab's rows (archived ones are skipped). */
  seasons?: Season[];
  tournaments?: Tournament[];
  /**
   * Plan position of games created from a playing-time plan (game id ->
   * plan + index). Only breaks ties between same-day games of one plan.
   */
  planOrder?: PlanGameOrder;
}

/**
 * Build the Pelit-tab dashboard summary from the saved games.
 *
 * Vuosi record: current club season only, PLAYED games, friendlies EXCLUDED
 * (same rule the competitive stats use) - so the Home number matches the stats
 * modal's Overall-for-this-club-season number exactly. Hidden until season dates
 * are configured, so we never imply a wrong year.
 *
 * Recent strip: the last N played games by date (newest first), friendlies
 * included (recent history is fine to show in full).
 */
export function buildHomeSummary(
  games: SavedGamesCollection | null,
  opts: HomeSummaryOptions,
): HomeSummary {
  const recentLimit = opts.recentLimit ?? 6;
  const compareFixtures = compareFixturesWith(opts.planOrder);

  // Exclude the scratch/unsaved workspace, like every other SavedGamesCollection
  // reader (getLatestGameId, checkAppState, LoadGameModal). A phantom entry must
  // never count toward the Vuosi record or appear in the recent strip.
  const all: SavedGamesCollection = {};
  for (const [id, g] of Object.entries(games ?? {})) {
    if (id !== DEFAULT_GAME_ID) all[id] = withGameSide(g);
  }

  // --- Resume card (the current game) ---
  let resume: HomeResumeGame | null = null;
  const currentId = opts.currentGameId;
  if (currentId && currentId !== DEFAULT_GAME_ID && all[currentId]) {
    const c = all[currentId];
    resume = {
      id: currentId,
      opponent: c.opponentName || '',
      ourScore: c.homeOrAway === 'home' ? c.homeScore : c.awayScore,
      theirScore: c.homeOrAway === 'home' ? c.awayScore : c.homeScore,
      homeOrAway: c.homeOrAway,
      // A result only when it counts (C6): never for a match under way.
      isPlayed: countsAsPlayed(c),
      date: c.gameDate || undefined,
      time: c.gameTime || undefined,
      venue: c.gameLocation || undefined,
      venueTown: townFromAddress(c.locationAddress, c.gameLocation),
      venueAddress: c.locationAddress || undefined,
      fieldNumber: c.fieldNumber || undefined,
      teamName: c.teamName || '',
      mapsUrl: mapsDirectionsUrl(c.locationLat, c.locationLng, c.locationAddress),
      venueMapUrl: mapsSearchUrl(c.gameLocation, c.locationLat, c.locationLng),
      currentPeriod: c.currentPeriod,
      timeElapsedSeconds: c.timeElapsedInSeconds,
      periodEndSeconds: periodEndSeconds(c, c.currentPeriod || 1),
      inProgress: isUnderWay(c),
      started: !isNeverStarted(c),
    };
  }

  // --- Vuosi (current club season) record + per-team records ---
  let vuosi: HomeVuosi | null = null;
  let teamRecords: HomeTeamRecord[] = [];
  let homeAway: HomeSummary['homeAway'] = null;
  if (opts.hasConfiguredSeasonDates) {
    const gamesOfSeason = (seasonLabel: string): AppState[] =>
      filterGameIds(all, {
        playedOnly: true,
        teamFilter: opts.teamFilter ?? 'all',
        clubSeasonFilter: seasonLabel,
        clubSeasonStartDate: opts.clubSeasonStartDate,
        clubSeasonEndDate: opts.clubSeasonEndDate,
        activeTab: 'overall',
        includeFriendlies: false,
      })
        .map((id) => all[id])
        .filter(Boolean) as AppState[];

    let label = getClubSeasonForDate(opts.today, opts.clubSeasonStartDate, opts.clubSeasonEndDate);
    let seasonGames = gamesOfSeason(label);
    // A season that has not seen a game yet (the new one opens in the autumn,
    // the first fixture is weeks away) would read "0-0-0" and hide the record
    // the coach actually wants to see. Show the previous season - under its OWN
    // label - until the current one has a game; then it switches back by itself.
    if (seasonGames.length === 0) {
      const previousLabel = getClubSeasonForDate(
        oneYearBefore(opts.today),
        opts.clubSeasonStartDate,
        opts.clubSeasonEndDate,
      );
      if (previousLabel !== label && previousLabel !== 'off-season') {
        const previousGames = gamesOfSeason(previousLabel);
        if (previousGames.length > 0) {
          label = previousLabel;
          seasonGames = previousGames;
        }
      }
    }
    vuosi = { label, ...computeTeamRecord(seasonGames), form: lastResults(seasonGames) };

    // Per team, over the SAME games as the record above (same season, team
    // scope, played-only, no friendlies), so the rows add up to the hero.
    const byTeam = new Map<string, AppState[]>();
    for (const g of seasonGames) {
      const key = g.teamId ?? '';
      const list = byTeam.get(key);
      if (list) list.push(g);
      else byTeam.set(key, [g]);
    }
    teamRecords = Array.from(byTeam, ([teamId, teamGames]) => {
      return {
        teamId,
        fallbackName: newestFirst(teamGames)[0]?.teamName || '',
        form: lastResults(teamGames),
        ...computeTeamRecord(teamGames),
      };
    }).sort((a, b) => b.gamesPlayed - a.gamesPlayed || a.fallbackName.localeCompare(b.fallbackName));
    if (seasonGames.length > 0) {
      homeAway = {
        // Split the way computeTeamRecord reads the score: 'home' or not.
        home: computeTeamRecord(seasonGames.filter((g) => g.homeOrAway === 'home')),
        away: computeTeamRecord(seasonGames.filter((g) => g.homeOrAway !== 'home')),
      };
    }
  }

  // --- Recent strip ---
  const scoped = opts.teamFilter && opts.teamFilter !== 'all' ? opts.teamFilter : null;
  const inScope = (g: AppState): boolean => {
    if (!scoped) return true;
    return scoped === 'legacy' ? !(g.teamId ?? '') : g.teamId === scoped;
  };
  /** Dated before today, or today and past its kick-off window. */
  const dayOver = (g: AppState): boolean => isFixtureDayOver(g, opts.today, opts.nowMinutes);
  // The played rule (C6), the same in both layouts: full time, or a clock that
  // ran and stopped. Never the flag, a score or events - a "Uusi ottelu" game
  // dated today or earlier carries the flag and was counted as a 0-0 draw.
  const playedInScope = Object.entries(all)
    // Scoped too: showing another team's matches under this team's record is
    // the same confusion one line down.
    .filter(([, g]) => !!g && !!g.gameDate && inScope(g) && countsAsPlayed(g))
    .sort(compareNewestFirst);
  const playedCount = playedInScope.length;
  // The list also shows a match under way ("käynnissä"), never as a result.
  const liveInScope = Object.entries(all).filter(([, g]) => !!g && !!g.gameDate && inScope(g) && isUnderWay(g));
  const recent: HomeRecentGame[] = [...playedInScope, ...liveInScope]
    .sort(compareNewestFirst)
    .slice(0, recentLimit)
    .map(([id, g]) => {
      const ourScore = g.homeOrAway === 'home' ? g.homeScore : g.awayScore;
      const theirScore = g.homeOrAway === 'home' ? g.awayScore : g.homeScore;
      return {
        id,
        opponent: g.opponentName || '',
        ourScore,
        theirScore,
        homeOrAway: g.homeOrAway,
        result: resolveGameResult(g),
        date: g.gameDate || '',
        venueTown: townFromAddress(g.locationAddress, g.gameLocation),
        isFriendly: g.isFriendly === true,
        ...(isUnderWay(g) ? { live: true } : {}),
      };
    });

  const counts: HomeCounts = {
    // Active players only: archived ones (players who left) are not part of today's squad.
    players: opts.roster?.filter((p) => !p.archived).length ?? 0,
    teams: opts.teamsCount ?? 0,
    personnel: opts.personnelCount ?? 0,
    seasons: opts.seasonsCount ?? 0,
    tournaments: opts.tournamentsCount ?? 0,
  };

  // The enrichment pass always supplies roster + all counts together, so the
  // presence of `roster` marks the counts as loaded (vs the fast Pelit build).
  const countsReady = opts.roster !== undefined;

  // --- Upcoming fixtures ---
  //
  // The mirror image of the recent strip: unplayed, dated today or later,
  // nearest first. Scoped the same way, for the same reason - another team's
  // fixture under this team's heading is the same confusion.
  //
  // TODAY IS INCLUDED until the match's kick-off window has passed (date AND
  // kick-off time, `isFixtureDayOver`): a match this afternoon is the most
  // upcoming thing there is, so it holds the card all morning; one that never
  // kicked off stops claiming it once kick-off + its length + a grace is gone.
  // A match with no time stays upcoming for its whole day.
  /**
   * Drive times the coach has measured, keyed by where they drove TO.
   *
   * Looked up by position rather than carried on each new match: confirming a
   * drive once then applies to every fixture at that venue, past and future,
   * and cannot fall out of step with itself. A venue is the same venue when the
   * coordinates match - which is the whole reason coordinates were worth a
   * migration over a name.
   */
  const measuredDrives = new Map<string, number>();
  for (const g of Object.values(all)) {
    if (!g || typeof g.travelMinutes !== 'number') continue;
    if (typeof g.locationLat !== 'number' || typeof g.locationLng !== 'number') continue;
    measuredDrives.set(`${g.locationLat},${g.locationLng}`, g.travelMinutes);
  }

  const toFixture = ([id, g]: [string, AppState]): HomeUpcomingGame => ({
    id,
    opponent: g.opponentName || '',
    homeOrAway: g.homeOrAway,
    date: g.gameDate || '',
    time: g.gameTime || undefined,
    venue: g.gameLocation || undefined,
    venueTown: townFromAddress(g.locationAddress, g.gameLocation),
    venueAddress: g.locationAddress || undefined,
    fieldNumber: g.fieldNumber || undefined,
    mapsUrl: mapsDirectionsUrl(g.locationLat, g.locationLng, g.locationAddress),
    venueMapUrl: mapsSearchUrl(g.gameLocation, g.locationLat, g.locationLng),
    daysAway: daysBetween(opts.today, g.gameDate || ''),
    teamName: g.teamName || '',
    squadCount: g.selectedPlayerIds?.length ?? 0,
    travel: planDeparture({
      kickoff: g.gameTime,
      from: opts.startingPoint ?? null,
      to:
        typeof g.locationLat === 'number' && typeof g.locationLng === 'number'
          ? { latitude: g.locationLat, longitude: g.locationLng }
          : null,
      // This match's own figure wins over the club default: a cup tie asking
      // for an hour must not drag every other fixture with it.
      arrivalBufferMinutes:
        g.arrivalBufferMinutes ?? opts.arrivalBufferMinutes ?? DEFAULT_ARRIVAL_BUFFER_MINUTES,
      confirmedTravelMinutes:
        g.travelMinutes ?? measuredDrives.get(`${g.locationLat},${g.locationLng}`) ?? null,
    }),
  });

  // Still ahead of the coach: never kicked off and its day not over - whatever
  // its "played" flag says (a game created this morning with the flag on is
  // the next match, not a 0-0 result).
  /** A game behind the coach (or under way) as a card: the score, no directions. */
  const toPastCard = ([id, g]: [string, AppState]): HomeResumeGame => ({
    id,
    opponent: g.opponentName || '',
    ourScore: g.homeOrAway === 'home' ? g.homeScore : g.awayScore,
    theirScore: g.homeOrAway === 'home' ? g.awayScore : g.homeScore,
    homeOrAway: g.homeOrAway,
    isPlayed: countsAsPlayed(g),
    date: g.gameDate || undefined,
    time: g.gameTime || undefined,
    venue: g.gameLocation || undefined,
    venueTown: townFromAddress(g.locationAddress, g.gameLocation),
    fieldNumber: g.fieldNumber || undefined,
    teamName: g.teamName || '',
    // NO DIRECTIONS. The resume card offers them because the match is still
    // ahead of you; this one has already been played, and a button routing a
    // coach to a ground they came home from hours ago is noise sitting where a
    // useful control goes.
    mapsUrl: null,
    currentPeriod: g.currentPeriod,
    timeElapsedSeconds: g.timeElapsedInSeconds,
    periodEndSeconds: periodEndSeconds(g, g.currentPeriod || 1),
    inProgress: isUnderWay(g),
    started: !isNeverStarted(g),
  });

  const upcomingAll: HomeUpcomingGame[] = Object.entries(all)
    .filter(([, g]) => !!g && isUsableDate(g.gameDate) && !dayOver(g) && inScope(g) && isNeverStarted(g))
    .sort(compareFixtures)
    .slice(0, recentLimit)
    .map(toFixture);

  const upcoming = upcomingAll[0] ?? null;

  const gameCount = Object.values(all).filter((g) => !!g && inScope(g)).length;
  // The strip shows what comes AFTER the card, not including it. Repeating the
  // carded fixture directly beneath itself is the same duplication the accent
  // rule exists to avoid - and with only one fixture booked it means no strip
  // and no toggle at all, because there is nothing further ahead to show.
  const upcomingList = upcomingAll.slice(1);

  /**
   * The latest match played, for the top card when there is nothing else.
   *
   * Built from the same scoped, played set the recent strip uses, so it is the
   * card at the front of that strip - the coach's most recent match, not the
   * most recently CREATED one, which for a club booking fixtures ahead are
   * different games entirely.
   */
  const lastPlayedEntry = playedInScope[0];
  const lastPlayed: HomeResumeGame | null = lastPlayedEntry ? toPastCard(lastPlayedEntry) : null;

  // --- The basic layout's one card ---
  let basicCard: BasicHomeCard | undefined;
  let missingResult: HomeUpcomingGame | null | undefined;
  let hasLaterMatch: boolean | undefined;
  if (opts.startedDecidesPlayed === true) {
    hasLaterMatch = upcomingAll.length > 1;
    missingResult = null;
    // Running: under way and dated today or later - the current game first.
    // Under way on an earlier day is the stale card below, never "running".
    const runningNow = (g: AppState): boolean => isUnderWay(g) && (g.gameDate || opts.today) >= opts.today;
    const runningEntry: [string, AppState] | undefined =
      resume && all[resume.id] && runningNow(all[resume.id]) && inScope(all[resume.id])
        ? [resume.id, all[resume.id]]
        : Object.entries(all)
            .filter(([, g]) => !!g && inScope(g) && runningNow(g))
            .sort((a, b) => compareFixtures(b, a))[0];
    // The newest game behind the coach: counted, kicked off and never ended,
    // or never kicked off with its day over.
    const isStale = (g: AppState): boolean =>
      (g.gameDate || '') < opts.today && g.gameStatus !== 'gameEnd' && (isUnderWay(g) || hasTimerProgress(g));
    const newestPast = Object.entries(all)
      .filter(([, g]) => {
        if (!g || !isUsableDate(g.gameDate) || !inScope(g)) return false;
        if (isStale(g)) return true;
        if (isUnderWay(g)) return false;
        return countsAsPlayed(g) || (isNeverStarted(g) && dayOver(g));
      })
      .sort(compareNewestFirst)[0];
    const pastKind = newestPast
      ? isStale(newestPast[1]) ? 'stale' : countsAsPlayed(newestPast[1]) ? 'ended' : 'past'
      : null;
    const asOverdue = (entry: [string, AppState]): HomeUpcomingGame => ({
      ...toFixture(entry),
      daysOverdue: daysBetween(entry[1].gameDate || '', opts.today),
    });

    if (runningEntry) {
      basicCard = { kind: 'running', game: { ...toPastCard(runningEntry), inProgress: true, isPlayed: false } };
    } else if (upcoming) {
      basicCard = { kind: 'next', game: upcoming };
      // The previous match's missing result, under the card until match day.
      if (newestPast && pastKind === 'past' && upcoming.daysAway > 0) missingResult = asOverdue(newestPast);
    } else if (newestPast && pastKind === 'stale') {
      basicCard = {
        kind: 'stale',
        game: { ...toPastCard(newestPast), isPlayed: false },
        daysAgo: daysBetween(newestPast[1].gameDate || '', opts.today),
      };
    } else if (newestPast && pastKind === 'ended') {
      basicCard = { kind: 'ended', game: toPastCard(newestPast) };
    } else if (newestPast) {
      basicCard = { kind: 'past', game: asOverdue(newestPast) };
    } else {
      basicCard = { kind: 'empty' };
    }
  }

  return {
    resume,
    lastPlayed,
    vuosi,
    recent,
    upcoming,
    upcomingList,
    counts,
    countsReady,
    teamRecords,
    homeAway,
    competitions: opts.seasons || opts.tournaments
      ? (() => {
          const seasons = activeCompetitions(opts.seasons ?? [], all, 'seasonId', opts.today);
          const tournaments = activeCompetitions(opts.tournaments ?? [], all, 'tournamentId', opts.today);
          return {
            seasons,
            tournaments,
            shownSeasons: shownCompetitions(seasons, 'season', opts.today),
            shownTournaments: shownCompetitions(tournaments, 'tournament', opts.today),
          };
        })()
      : undefined,
    playedCount,
    gameCount,
    ...(basicCard ? { basicCard, missingResult, hasLaterMatch } : {}),
  };
}

const newestFirst = (games: AppState[]): AppState[] =>
  games
    .map((g): [string, AppState] => ['', g])
    .sort(compareNewestFirst)
    .map(([, g]) => g);

/** The last five results, newest first. */
const lastResults = (games: AppState[]): GameResult[] => newestFirst(games).slice(0, 5).map((g) => resolveGameResult(g));

/**
 * The not-archived leagues or tournaments as Home cards, ordered as the
 * manager lists them (newest start date first, undated last, then by name).
 * Matches and goals are counted the way the manager's card counts them: every
 * game linked to it, and the goal events recorded in those games.
 */
function activeCompetitions(
  list: Array<Season | Tournament>,
  games: SavedGamesCollection,
  key: 'seasonId' | 'tournamentId',
  today: string,
): HomeCompetition[] {
  return list
    .filter((c) => !c.archived)
    .sort((a, b) => {
      if (a.startDate && b.startDate) {
        const byDate = b.startDate.localeCompare(a.startDate);
        if (byDate !== 0) return byDate;
      } else if (a.startDate) {
        return -1;
      } else if (b.startDate) {
        return 1;
      }
      return a.name.localeCompare(b.name, 'fi', { sensitivity: 'base' });
    })
    .map((c) => {
      const linked = Object.values(games).filter((g) => !!g && (g[key] ?? '') === c.id);
      return {
        id: c.id,
        name: c.name,
        clubSeason: c.clubSeason,
        gameType: c.gameType,
        gender: c.gender,
        startDate: c.startDate,
        endDate: c.endDate,
        series: 'series' in c ? c.series : undefined,
        games: linked.length,
        goals: linked.reduce((sum, g) => sum + (g.gameEvents?.filter((e) => e.type === 'goal').length ?? 0), 0),
        record: computeCompetitionRecord(linked),
        // By the END date: a cup that is on through the weekend stays amber, even
        // when `shownCompetitions` already lists it as started.
        ahead: (c.endDate || c.startDate || '').slice(0, 10) >= today,
      };
    });
}

/**
 * The league or tournament that matters most now: first on its Kilpailut card.
 *
 * League: the one running today (started, not ended), else the latest one that
 * has started, else the first listed. Tournament: the one on today, else the
 * NEXT one ahead (nearest start date), else the most recent one, else the
 * first listed - a coach looks at tournaments for what is coming up.
 *
 * `items` must be in `activeCompetitions` order (newest start date first,
 * undated last). Null only when there is none.
 */
export function featuredCompetition(
  items: HomeCompetition[],
  kind: 'season' | 'tournament',
  today: string,
): HomeCompetition | null {
  const day = (iso?: string) => (iso ? iso.slice(0, 10) : '');
  const started = (c: HomeCompetition) => !!c.startDate && day(c.startDate) <= today;
  // A tournament without an end date is a one-day event.
  const running = (c: HomeCompetition) =>
    started(c) && (c.endDate ? day(c.endDate) >= today : kind === 'season' || day(c.startDate) === today);
  const current = items.find(running);
  if (current) return current;
  if (kind === 'tournament') {
    // Newest first, so the LAST future one is the nearest.
    const ahead = items.filter((c) => !!c.startDate && day(c.startDate) > today);
    if (ahead.length > 0) return ahead[ahead.length - 1];
  }
  return items.find(started) ?? items[0] ?? null;
}

/** Kilpailut shows a few with their results; its header's count and tap lead to all of them. */
const SHOWN_LEAGUES = 3;
const SHOWN_TOURNAMENTS = 2;

/**
 * The few leagues or tournaments on a Kilpailut card, the one that matters most
 * now first (`featuredCompetition`).
 *
 * Leagues: then the others that have results, then the rest. Tournaments: then
 * the latest one already behind the coach, for its result, else the next one.
 */
export function shownCompetitions(
  items: HomeCompetition[],
  kind: 'season' | 'tournament',
  today: string,
): HomeCompetition[] {
  const first = featuredCompetition(items, kind, today);
  if (!first) return [];
  const rest = items.filter((c) => c !== first);
  if (kind === 'season') {
    const played = rest.filter((c) => c.record.gamesPlayed > 0);
    return [first, ...played, ...rest.filter((c) => c.record.gamesPlayed === 0)].slice(0, SHOWN_LEAGUES);
  }
  const day = (c: HomeCompetition) => c.startDate?.slice(0, 10) ?? '';
  // `rest` is newest first: the first started one is the latest, the last future one the nearest.
  const behind = rest.filter((c) => !!day(c) && day(c) <= today);
  const future = rest.filter((c) => day(c) > today).reverse();
  const undated = rest.filter((c) => !day(c));
  return [first, ...behind.slice(0, 1), ...future, ...behind.slice(1), ...undated].slice(0, SHOWN_TOURNAMENTS);
}

/** The same calendar day a year earlier (29 February clamps to the 28th). */
export function oneYearBefore(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return `${String(y - 1).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(Math.min(d, 28)).padStart(2, '0')}`;
}

/**
 * The town out of a pinned address, when it adds something.
 *
 * Addresses come back as "street, town" or "street, town, region", so the town
 * is the second part. Returns nothing when the venue's own name already carries
 * it - "Savonlinna Areena, Savonlinna" says it twice and helps nobody - and
 * nothing at all for a venue that was typed rather than pinned, since then
 * there is no address to read it from.
 */
function townFromAddress(address?: string, venueName?: string): string | undefined {
  const parts = address?.split(',').map((p) => p.trim()).filter(Boolean);
  const town = parts && parts.length > 1 ? parts[1] : undefined;
  if (!town) return undefined;
  return venueName?.toLowerCase().includes(town.toLowerCase()) ? undefined : town;
}
