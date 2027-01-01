/**
 * Taso helper: the match, written out in the order Palloliitto's Taso
 * electronic match report wants it typed.
 *
 * Taso has no API a coach can write to (docs/10-analysis/taso-torneopal-api.md),
 * so the double entry after a match is a copy job at best. This makes it one:
 * two blocks of plain text, each matching a Taso screen.
 *
 * Before the match, Taso wants the squad with shirt numbers and the keeper
 * (and the captain) marked. Outfield positions are not on that screen, so they are
 * not here either. After it: the final and half-time score, and every goal as minute,
 * scorer's number, assist's number - which is exactly the "Maalit" table.
 *
 * The app never records a periodEnd event (prod has none; the reducer emits
 * none): periods are arithmetic on numberOfPeriods and periodDurationMinutes,
 * and the timer stops at the nominal end, so there is no added time.
 *
 * A game decided on penalties gets the shootout result on its own line under
 * the final score ("Penalty shoot-out 3–2", home team first).
 *
 * What the app does not record is left out rather than guessed: cards, who
 * came on for whom, added time, attendance. The modal says so once. A match
 * recorded afterwards has goals with no minute, and a goal added after the
 * final whistle may have none: such a goal gets a dash in the minute column,
 * and the half-time score is left out (the goal could belong to either half).
 *
 * Pure and i18n-agnostic, like gameRecap.ts.
 */

import type { GameEvent, ShootoutKick } from '@/types/game';
import type { Player } from '@/types';
import { formatMatchLine, formatTextScore } from './gameResult';
import { extraTimeGoals } from './matchStructure';
import { getShootoutTally } from './shootout';
import { getPositionLabel } from './positionLabels';
import { hasUntimedGoal, isUntimedEvent, orderEventsByTime } from './goalTiming';

export interface TasoGame {
  teamName: string;
  opponentName: string;
  homeOrAway: 'home' | 'away';
  homeScore: number;
  awayScore: number;
  gameEvents: GameEvent[];
  selectedPlayerIds: string[];
  /** Who wore the armband; Taso asks for the captain on the lineup screen. */
  captainId?: string;
  numberOfPeriods: number;
  periodDurationMinutes: number;
  /** Extra time (review 11.1): its score is shown separately in the header. */
  extraTimePeriods?: number;
  extraTimeMinutes?: number;
  /**
   * The logged penalty-shootout kicks. A game decided on penalties keeps its
   * level final score; the shootout result is its own line under it.
   */
  shootoutKicks?: ShootoutKick[];
  /** Where each player actually played (post-game record), as gameRecap.ts reads it. */
  playerPositions?: Record<string, string[]>;
  /**
   * The pitch as saved: who stood in goal, when no keeper is known otherwise.
   */
  playersOnField?: Array<Pick<Player, 'id' | 'relX' | 'relY'>>;
}

export type TasoTranslate = (key: string, fallback: string) => string;

export interface TasoReport {
  /** The squad, in Taso's lineup form: number, full name, keeper mark. */
  lineup: string;
  /** Result, half-time, and the goals table. */
  report: string;
  /**
   * The whole sheet as one text to copy (review R13): the title and the score
   * first - what anyone reading it wants to see before anything else - then
   * the line-up, then the goals.
   */
  text: string;
}

const numberOf = (p: Player | undefined): number | undefined => {
  const raw = (p?.jerseyNumber ?? '').trim();
  return /^\d+$/.test(raw) ? Number(raw) : undefined;
};

/** Whether the player has a shirt number Taso can use (digits only). */
export const hasTasoNumber = (p: Player): boolean => numberOf(p) !== undefined;

/**
 * What stands for a missing shirt number or goal minute, so every row of the
 * list keeps one shape.
 */
export const TASO_UNKNOWN = '–';

/**
 * Taso's minute on the app's clock.
 *
 * The clock runs on across periods and each period starts at its nominal
 * boundary (period 2 of 2x25 starts at 25:00), and the timer stops at the
 * nominal end, so there is no added time to write and the period a goal
 * belongs to is arithmetic. A goal logged exactly on a boundary (25:00) is the
 * last minute of the period that just ended, so the minute is the ceiling.
 */
export function tasoMinute(seconds: number): number {
  return Math.max(1, Math.ceil(Math.max(0, seconds) / 60));
}

/** 1-based period for a clock reading; a reading on the boundary belongs to the earlier period. */
export function tasoPeriod(seconds: number, numberOfPeriods: number, periodDurationMinutes: number): number {
  const len = periodDurationMinutes * 60;
  if (len <= 0 || numberOfPeriods <= 1) return 1;
  const p = seconds <= 0 ? 1 : Math.ceil(seconds / len);
  return Math.min(Math.max(1, p), numberOfPeriods);
}

/**
 * Who gets the keeper mark: the squad's goalkeeper, and anyone the coach recorded in
 * goal afterwards. With neither, the player who stood in goal on the saved pitch.
 */
function keeperIds(game: TasoGame, squad: Player[]): Set<string> {
  const keepers = squad.filter((p) => p.isGoalie || game.playerPositions?.[p.id]?.includes('gk'));
  if (keepers.length) return new Set(keepers.map((p) => p.id));
  const ids = new Set(squad.map((p) => p.id));
  return new Set(
    (game.playersOnField ?? [])
      .filter((p) => ids.has(p.id) && typeof p.relX === 'number' && typeof p.relY === 'number'
        && getPositionLabel(p.relX, p.relY).label === 'GK')
      .map((p) => p.id),
  );
}

export function buildTasoReport(game: TasoGame, players: Player[], t: TasoTranslate): TasoReport {
  const byId = new Map(players.map((p) => [p.id, p]));
  const squad = game.selectedPlayerIds
    .map((id) => byId.get(id))
    .filter((p): p is Player => !!p)
    .sort((a, b) => {
      const na = numberOf(a);
      const nb = numberOf(b);
      if (na === undefined && nb === undefined) return a.name.localeCompare(b.name);
      if (na === undefined) return 1;
      if (nb === undefined) return -1;
      return na - nb;
    });

  // Marks in Taso's own order: keeper first, then the armband. A player can be
  // both, and Taso's lineup screen has a box for each.
  const keepers = keeperIds(game, squad);
  const lineupLines = squad.map((p) => {
    const n = numberOf(p);
    // No number: a dash in its place, so the rows keep one shape (Taso needs
    // the number - the finish screen says how many are missing).
    const num = `${n === undefined ? TASO_UNKNOWN : n} `;
    const marks = [
      keepers.has(p.id) ? t('taso.goalie', 'GK') : undefined,
      p.id === game.captainId ? t('taso.captain', 'C') : undefined,
    ].filter(Boolean);
    return `${num}${p.name.trim()}${marks.length ? ` (${marks.join(', ')})` : ''}`;
  });
  const lineup = [t('taso.lineupTitle', 'Squad'), ...lineupLines].join('\n');

  const goals = orderEventsByTime(game.gameEvents.filter((e) => e.type === 'goal' || e.type === 'opponentGoal'));
  const allMinutesKnown = !hasUntimedGoal(goals);
  const someMinutesKnown = goals.some((e) => !isUntimedEvent(e));

  // Half-time = everything in period 1. Only meaningful with two halves; Taso
  // asks for it only then.
  // Half-time = everything in period 1, and only when the goal log accounts
  // for the whole score: a score typed in without its goals would otherwise
  // read as a 0-0 half, which is a guess dressed as a fact.
  const usGoalsTotal = game.homeOrAway === 'home' ? game.homeScore : game.awayScore;
  const themGoalsTotal = game.homeOrAway === 'home' ? game.awayScore : game.homeScore;
  const logComplete = goals.length === usGoalsTotal + themGoalsTotal;
  const atHalf = game.numberOfPeriods === 2 && game.periodDurationMinutes > 0 && logComplete && allMinutesKnown
    ? goals.filter((e) => tasoPeriod(e.time, 2, game.periodDurationMinutes) === 1)
    : undefined;
  const ours = (list: GameEvent[]) => list.filter((e) => e.type === 'goal').length;
  const theirs = (list: GameEvent[]) => list.filter((e) => e.type === 'opponentGoal').length;

  // Taso writes the home team first.
  const home = game.homeOrAway === 'home';
  const score = (us: number, them: number) => formatTextScore(us, them, game.homeOrAway);
  const usGoals = home ? game.homeScore : game.awayScore;
  const themGoals = home ? game.awayScore : game.homeScore;
  // Extra-time score beside the final one (review 11.1, owner 2026-11-17), from the
  // goals after the regulation end - only when the goal log accounts for the score
  // (the same rule as the recap, the info card and Excel).
  const extra = extraTimeGoals(game, goals, { us: usGoalsTotal, them: themGoalsTotal });
  const headerParts = [
    atHalf ? `${t('taso.halfTime', 'half-time')} ${score(ours(atHalf), theirs(atHalf))}` : '',
    extra ? `${t('taso.extraTime', 'extra time')} ${score(extra.us, extra.them)}` : '',
  ].filter(Boolean);
  const halfPart = headerParts.length ? ` (${headerParts.join(', ')})` : '';
  const resultLine = `${formatMatchLine(game.teamName, game.opponentName, usGoals, themGoals, game.homeOrAway)}${halfPart}`;
  // A penalty shootout, as a match report states it: the final score stays the
  // score after play (and extra time), the shootout result is a line of its
  // own. Kick sides are the game's home/away, so the tally is home-first as is.
  const shootout = game.shootoutKicks?.length ? getShootoutTally(game.shootoutKicks) : undefined;
  const header = shootout
    ? `${resultLine}\n${t('taso.shootout', 'Penalty shoot-out')} ${formatTextScore(shootout.home, shootout.away, 'home')}`
    : resultLine;

  const ref = (id?: string) => {
    const p = id ? byId.get(id) : undefined;
    if (!p) return t('taso.unknownPlayer', 'unknown');
    const n = numberOf(p);
    return `${n === undefined ? '' : `${n} `}${p.name.trim()}`;
  };
  const goalLines = goals.map((e) => {
    // No minute known at all: no column. Some known: a dash where one is missing.
    const min = !someMinutesKnown ? '' : isUntimedEvent(e) ? `${TASO_UNKNOWN} ` : `${tasoMinute(e.time)}' `;
    if (e.type === 'opponentGoal') return `${min}${t('taso.opponentGoal', 'opponent goal')}`;
    const assist = e.assisterId ? ` (${t('taso.assist', 'assist')} ${ref(e.assisterId)})` : '';
    return `${min}${ref(e.scorerId)}${assist}`;
  });

  const title = t('taso.reportTitle', 'Match sheet');
  const goalsHeading = someMinutesKnown
    ? t('taso.goals', 'Goals (minute, scorer, assist)')
    : t('taso.goalsNoMinute', 'Goals (scorer, assist)');
  const goalsBlock = (goalLines.length
    ? [`${goalsHeading}:`, ...goalLines]
    : [t('taso.noGoals', 'No goals recorded.')]
  ).join('\n');
  const report = [title, header, goalsBlock].join('\n');
  const text = [`${title}\n${header}`, lineup, goalsBlock].join('\n\n');

  return { lineup, report, text };
}
