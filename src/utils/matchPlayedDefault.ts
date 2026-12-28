/**
 * Whether a match should default to "already played", from its date alone.
 *
 * ONLY THE PAST COUNTS AS PLAYED. A match dated today has almost certainly not
 * been played yet at the moment it is created - a coach sets Saturday's fixture
 * up on Saturday morning, or at the pitch before kick-off - and the lifecycle
 * that follows is play it, then finish it, which is what marks it played.
 *
 * WHY THIS IS NOT A COSMETIC DEFAULT. A match marked played carries a 0-0
 * scoreline until someone enters one, and `resolveGameResult` reads 0-0 as a
 * DRAW. Getting this wrong does not just mislabel a row, it silently inflates
 * the season record with matches that never happened - a record reading
 * "14 peliä · 4-10-0" that was mostly fixtures booked in advance.
 *
 * TODAY USED TO COUNT AS PLAYED, and that reintroduced the same corruption for
 * the one day it mattered most. It also made today's match impossible to show
 * on the front page: `buildHomeSummary` requires `isPlayed === false` for the
 * next-match card while deliberately including today, on the grounds that a
 * match this afternoon is the most upcoming thing there is. The two rules
 * disagreed, and a match created for today fell down the gap - neither
 * upcoming, nor honestly recorded.
 *
 * The wrong answer in this direction is cheap and visible: a match that really
 * was played shows a toggle the coach flips. The wrong answer in the other
 * direction is silent and corrupts a season.
 *
 * @module matchPlayedDefault
 */
export function defaultIsPlayed(gameDate: string, today: string): boolean {
  return gameDate < today;
}

export default defaultIsPlayed;

/**
 * The New Game form's "Ei vielä pelattu" switch: OFF by default (owner,
 * Onboarding v3, 2026-11-19).
 *
 * A coach creating a game in this form is almost always about to play it - the
 * form opens the match - so the switch starts off for today and for the past.
 * A FUTURE date still defaults to not played: that is the case
 * {@link defaultIsPlayed} exists for, where a fixture booked in advance would
 * otherwise sit in the season record as a 0-0 draw until match day.
 *
 * Only this form uses it; reading old games (`is_played ?? true`) and every other
 * caller of {@link defaultIsPlayed} are unchanged.
 */
export function newGameIsPlayedDefault(gameDate: string, today: string): boolean {
  return gameDate <= today;
}

/**
 * Evidence that a match actually took place, read off the match itself.
 *
 * WHY THIS EXISTS RATHER THAN A CHECKBOX. "Played" started as a flag defaulting
 * to true, which quietly turned every fixture booked in advance into a 0-0 draw.
 * Defaulting it to false fixes that and creates the opposite hazard: a coach
 * plays the match, records the goals, and the result never reaches the season
 * record because nobody remembered to tick a box. The owner named the problem
 * exactly - "this would lead in forgetting, and that was the reason it was
 * played as default".
 *
 * A flag a person has to maintain will be wrong. So nobody is asked: a match
 * whose clock has run, or that has anything recorded against it, has been
 * played, and the app can see that without being told. The two signals together
 * cover both ways a coach uses the app - running the match live, and writing up
 * one that has already finished.
 *
 * ONE-WAY ONLY. This promotes to played and never demotes: a match that has
 * been played does not become unplayed, and the explicit toggle is still there
 * for a fixture nothing was ever recorded against.
 */
export function hasBeenPlayed(
  match: {
    timeElapsedInSeconds?: number;
    gameEvents?: readonly unknown[];
    gameDate?: string;
  },
  today?: string,
): boolean {
  if ((match.timeElapsedInSeconds ?? 0) > 0) return true;
  const events = match.gameEvents ?? [];
  if (events.some((event) => (event as { type?: unknown })?.type !== 'note')) return true;
  // A NOTE counts only once the match day has PASSED (review 4.8), like
  // defaultIsPlayed: before that it may be a pre-match note ("their #9 is fast", a
  // lineup reminder on the morning of the match) - it marked the fixture played, a
  // phantom 0-0 draw that vanished from the next-match card on the very day it
  // mattered, and re-promoted itself after the coach flipped it back. A write-up
  // after the match still counts (from the next day; goals or clock time count at once).
  const matchDayPassed = !!match.gameDate && !!today && match.gameDate < today;
  return matchDayPassed && events.length > 0;
}

/**
 * What the played rule reads off a match. Structural, so every reader (Home,
 * Tilastot, reports, exports) can pass its own game shape.
 */
export interface PlayedFacts {
  gameStatus?: 'notStarted' | 'inProgress' | 'periodEnd' | 'gameEnd';
  timeElapsedInSeconds?: number;
  completedIntervalDurations?: readonly unknown[];
  /** Read by nobody here: carried so callers can pass a whole game. */
  isPlayed?: boolean;
  homeScore?: number;
  awayScore?: number;
  gameEvents?: readonly unknown[];
}

/** The match clock has run, even for a few seconds. */
export function hasTimerProgress(match: PlayedFacts): boolean {
  return (match.timeElapsedInSeconds ?? 0) > 0 || (match.completedIntervalDurations?.length ?? 0) > 0;
}

/** Kicked off and not at full time: running or at a period break. Never a result. */
export function isUnderWay(match: PlayedFacts): boolean {
  return match.gameStatus === 'inProgress' || match.gameStatus === 'periodEnd';
}

/**
 * Never kicked off: still "not started" and the clock has never run. A score or
 * recorded goals do not change this (a result written up afterwards stays a
 * draft until it is finished), which is why this is not {@link hasBeenPlayed}.
 */
export function isNeverStarted(match: PlayedFacts): boolean {
  return (match.gameStatus ?? 'notStarted') === 'notStarted' && !hasTimerProgress(match);
}

/**
 * THE PLAYED RULE (critical batch C6): whether a match counts - in the season
 * record, the recent results, Tilastot, the reports and the exports.
 *
 * Only the match itself decides: it reached full time, or its clock ran and it
 * is not under way. A score or events count only for a legacy recorded result (below).
 * The flag defaults to true for a "Uusi ottelu" game dated today or earlier,
 * and every such game that never kicked off used to count as a 0-0 draw. A
 * match still running is never a result either: its score is not final.
 *
 * Results recorded before this rule (never kicked off, not flagged unplayed,
 * with a score or events) keep counting: see {@link hasLegacyRecordedResult}.
 */
export function countsAsPlayed(match: PlayedFacts): boolean {
  if (match.gameStatus === 'gameEnd') return true;
  if (isUnderWay(match)) return false;
  if (hasTimerProgress(match)) return true;
  return hasLegacyRecordedResult(match);
}

/**
 * A result recorded before the played rule existed: never kicked off, but not
 * flagged unplayed and carrying a real result (a score or recorded events).
 * Existing coaches entered past results this way, so they keep counting. A bare
 * "flagged played" fixture with 0-0 and no events stays out (the C6 bug), and an
 * after-record draft is saved with `isPlayed: false`, so it stays out too.
 */
export function hasLegacyRecordedResult(match: PlayedFacts): boolean {
  if (match.isPlayed === false) return false;
  const score = (match.homeScore ?? 0) + (match.awayScore ?? 0);
  return score > 0 || (match.gameEvents?.length ?? 0) > 0;
}
