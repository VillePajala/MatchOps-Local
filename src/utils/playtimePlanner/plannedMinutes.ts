/**
 * "Suunnitellut peliajat" - planned playing time per player over one team's
 * matches of a club season. Pure: nothing here reads or writes storage.
 *
 * PLANNED, NEVER PLAYED. The app does not measure what a player played, so
 * every number here is what the plan said before the match.
 *
 * WHAT A MATCH'S PLAN IS. A match made from a plan is linked to one planned
 * game, and carries its own copy of it: the line-up on its pitch
 * (`playersOnField`) and its planned changes (the game-subs store). Until
 * kick-off a plan edit is copied to the match; after kick-off it never is
 * (`buildReapplyPatch`), while the plan itself stays editable: an injured player
 * is replaced in EVERY game of a tournament plan, a plan is edited for the next
 * opponent. So the match's own copy is the truth, and the plan is read only
 * where that copy cannot tell:
 *
 *  - once the match has kicked off, its pitch follows the real changes. While
 *    the match's planned changes are still the plan's, the starters come from
 *    the plan (`planStillFits`);
 *  - a match without stored changes, whose plan has some, is read from the plan.
 */

import type { AppState, Player } from '@/types';
import { DEFAULT_GAME_ID } from '@/config/constants';
import { getClubSeasonForDate } from '@/utils/clubSeason';
import { oneYearBefore } from '@/utils/homeSummary';
import { countsAsPlayed, hasTimerProgress } from '@/utils/matchPlayedDefault';
import { getPositionLabel, isSidelinePosition } from '@/utils/positionLabels';
import { toEngineGame } from './adapter';
import type { GameSubsCollection, PlannedGameSub } from './gameSubs';
import { computeSlotSegments, type PlannedGame, type PlannedSlot } from './minutes';
import type { PlanLinksCollection } from './planLinks';
import { buildPrefillFromPlan } from './prefill';
import { isGamePlayed } from './reapply';
import { normalizePlanAbsences } from './roster';
import { gameTotalSeconds, type PlanGame, type PlaytimePlan, type PlaytimePlanCollection } from './types';

const GOAL_SLOT = 'gk';

/** Players are compared from this many matches on: one plan alone marks half a team. */
export const MIN_MATCHES_TO_COMPARE = 3;

/**
 * Marked as low: under this part of the team's average. Looser than the planner's
 * own fairness limit on purpose: the sums miss changes made during matches and
 * matches in other teams, so the mark is for the player who was clearly left short
 * by accident, not for every difference.
 */
export const LOW_SHARE_OF_AVERAGE = 0.7;

/** The bucket for matches that name no team (Home's own word for it). */
export const NO_TEAM = 'legacy';

/** One player in one planned match they were available for. */
export interface PlannedMatchPlayer {
  playerId: string;
  /** Planned seconds on the pitch; 0 = planned to stay on the bench. */
  seconds: number;
  /** The part of them in goal. */
  goalSeconds: number;
}

/** A match that counts: linked to a plan, and over or dated before today. */
export interface PlannedMatch {
  gameId: string;
  /** NO_TEAM when the match names none. */
  teamId: string;
  /** YYYY-MM-DD */
  gameDate: string;
  lengthSeconds: number;
  players: PlannedMatchPlayer[];
  /** Everybody the plan knew, away or not. */
  planPlayerIds: string[];
}

export interface PlannedMatchInput {
  games: Record<string, AppState>;
  links: PlanLinksCollection;
  plans: PlaytimePlanCollection;
  /** Every match's own planned changes. */
  gameSubs: GameSubsCollection;
  /** YYYY-MM-DD, the coach's calendar. */
  today: string;
}

/** Who comes on for whom and when. Positions are left out: a swap of places moves nobody's minutes. */
const changesKey = (subs: readonly PlannedGameSub[]): string =>
  subs
    .map((s) => `${s.timeSeconds}:${s.inPlayerId}:${s.outPlayerId ?? '-'}`)
    .sort()
    .join('|');

/** Who stands on the match's pitch (waiting substitutes excluded). */
const onPitch = (game: AppState): { id: string; inGoal: boolean }[] =>
  (game.playersOnField ?? [])
    .filter((p) => typeof p.relX === 'number' && typeof p.relY === 'number' && !isSidelinePosition(p.relX))
    .map((p) => ({ id: p.id, inGoal: getPositionLabel(p.relX as number, p.relY as number).label === 'GK' }));

/**
 * The match's own copy of its plan. A position with planned changes starts with
 * whoever its first change takes off; everybody else on the pitch whom no change
 * mentions is planned for the whole match.
 */
function gameFromMatch(gameId: string, game: AppState, subs: readonly PlannedGameSub[], totalSeconds: number): PlannedGame {
  const ordered = [...subs].sort((a, b) => a.timeSeconds - b.timeSeconds);
  const slots: PlannedSlot[] = [];
  const mentioned = new Set<string>();
  for (const sub of ordered) {
    if (!slots.some((s) => s.slotId === sub.slotId)) slots.push({ slotId: sub.slotId, startPlayerId: sub.outPlayerId });
    mentioned.add(sub.inPlayerId);
    if (sub.outPlayerId) mentioned.add(sub.outPlayerId);
  }
  const goalHasChanges = slots.some((s) => s.slotId === GOAL_SLOT);
  for (const { id, inGoal } of onPitch(game)) {
    if (mentioned.has(id)) continue;
    const goalIsFree = !goalHasChanges && !slots.some((s) => s.slotId === GOAL_SLOT);
    slots.push({ slotId: inGoal && goalIsFree ? GOAL_SLOT : `whole:${id}`, startPlayerId: id });
  }
  return {
    id: gameId,
    totalSeconds,
    slots,
    subs: ordered.map((s) => ({ slotId: s.slotId, timeSeconds: s.timeSeconds, inPlayerId: s.inPlayerId })),
    included: true,
  };
}

/** The plan's own line-up still describes this match: same changes, and its starters are in the squad. */
function planStillFits(
  game: AppState,
  plan: PlaytimePlan,
  planGame: PlanGame,
  subs: readonly PlannedGameSub[],
  squad: ReadonlySet<string> | null,
): boolean {
  const roster: Player[] = game.availablePlayers?.length ? game.availablePlayers : plan.players;
  const built = buildPrefillFromPlan(plan, planGame, roster);
  return (
    changesKey(built.plannedSubs) === changesKey(subs) &&
    planGame.startingSlots.every((s) => !s.playerId || !squad || squad.has(s.playerId))
  );
}

function plannedGameOf(
  gameId: string,
  game: AppState,
  plan: PlaytimePlan,
  planGame: PlanGame,
  subs: readonly PlannedGameSub[],
  squad: ReadonlySet<string> | null,
  totalSeconds: number,
): PlannedGame {
  const fromPlan = (): PlannedGame => ({ ...toEngineGame(planGame), totalSeconds });
  const noCopy = (subs.length === 0 && planGame.subs.some((s) => s.inPlayerId)) || onPitch(game).length === 0;
  if (noCopy) return fromPlan();
  const kickedOff = isGamePlayed(game) || hasTimerProgress(game);
  if (kickedOff && planStillFits(game, plan, planGame, subs, squad)) return fromPlan();
  return gameFromMatch(gameId, game, subs, totalSeconds);
}

/** Planned seconds per player in one match, for everybody available for it. */
function playersOf(engineGame: PlannedGame, plan: PlaytimePlan, planGame: PlanGame, squad: ReadonlySet<string> | null): PlannedMatchPlayer[] {
  const seconds = new Map<string, number>();
  const goal = new Map<string, number>();
  for (const { slotId } of engineGame.slots) {
    for (const seg of computeSlotSegments(engineGame, slotId)) {
      if (seg.playerId === null) continue;
      const d = seg.endSeconds - seg.startSeconds;
      seconds.set(seg.playerId, (seconds.get(seg.playerId) ?? 0) + d);
      if (slotId === GOAL_SLOT) goal.set(seg.playerId, (goal.get(seg.playerId) ?? 0) + d);
    }
  }
  // Absent = out of the match's squad, or marked absent in the plan with nothing planned
  // ("placement wins", as in normalizePlanAbsences).
  const absent = new Set(planGame.absentIds ?? []);
  const available = (id: string) => (!squad || squad.has(id)) && !(absent.has(id) && !seconds.has(id));
  return [...new Set([...plan.players.map((p) => p.id), ...seconds.keys()])].filter(available).map((playerId) => ({
    playerId,
    // A plan may hold somebody in two places at once: never more than the match.
    seconds: Math.min(seconds.get(playerId) ?? 0, engineGame.totalSeconds),
    goalSeconds: Math.min(goal.get(playerId) ?? 0, engineGame.totalSeconds),
  }));
}

const isDate = (v: string | undefined): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Over, or dated before today: a coming match never counts. */
export const isMatchBehind = (game: AppState, today: string): boolean => game.gameDate < today || countsAsPlayed(game);

/**
 * Every match that counts, oldest first. A link whose match, plan or planned
 * game is gone is skipped. Two matches made from one planned game both count,
 * except the same fixture made twice (same day and opponent): then the played
 * one, else the newer.
 */
export function plannedMatches({ games, links, plans, gameSubs, today }: PlannedMatchInput): PlannedMatch[] {
  const byFixture = new Map<string, { played: boolean; match: PlannedMatch }>();
  for (const [gameId, link] of Object.entries(links).sort(([a], [b]) => a.localeCompare(b))) {
    const game = gameId === DEFAULT_GAME_ID ? undefined : games[gameId];
    const stored = plans[link.planId];
    if (!game || !stored || !isDate(game.gameDate) || !isMatchBehind(game, today)) continue;
    const plan = normalizePlanAbsences(stored);
    const planGame = plan.games.find((g) => g.id === link.planGameId);
    if (!planGame) continue;
    const lengthSeconds =
      gameTotalSeconds({ numberOfPeriods: game.numberOfPeriods, periodMinutes: game.periodDurationMinutes }) ||
      gameTotalSeconds(planGame);
    if (!(lengthSeconds > 0)) continue;

    const squad = game.selectedPlayerIds?.length ? new Set(game.selectedPlayerIds) : null;
    const engineGame = plannedGameOf(gameId, game, plan, planGame, gameSubs[gameId] ?? [], squad, lengthSeconds);
    const match: PlannedMatch = {
      gameId,
      teamId: game.teamId || NO_TEAM,
      gameDate: game.gameDate,
      lengthSeconds,
      players: playersOf(engineGame, plan, planGame, squad),
      planPlayerIds: plan.players.map((p) => p.id),
    };
    const fixture = JSON.stringify([link.planId, link.planGameId, game.gameDate, (game.opponentName ?? '').trim().toLocaleLowerCase()]);
    const played = countsAsPlayed(game);
    const other = byFixture.get(fixture);
    if (!other || played || !other.played) byFixture.set(fixture, { played, match });
  }
  return [...byFixture.values()]
    .map((entry) => entry.match)
    .sort((a, b) => a.gameDate.localeCompare(b.gameDate) || a.gameId.localeCompare(b.gameId));
}

export interface SeasonShown {
  label: string;
  /** False when last season is shown because this one has no match yet. */
  current: boolean;
}

/**
 * The club season to show, by Home's rule: the current one, or the previous one
 * (under its own label) while the current one has no match behind it.
 *
 * @param dates the team's matches that are behind, planned or not
 */
export function seasonToShow(dates: readonly string[], today: string, seasonStart?: string): SeasonShown {
  const label = getClubSeasonForDate(today, seasonStart);
  const has = (season: string) => dates.some((d) => getClubSeasonForDate(d, seasonStart) === season);
  if (has(label)) return { label, current: true };
  const previous = getClubSeasonForDate(oneYearBefore(today), seasonStart);
  return previous !== label && has(previous) ? { label: previous, current: false } : { label, current: true };
}

/** One row of the list. */
export interface PlannedMinutesRow {
  playerId: string;
  seconds: number;
  /** Total length of the matches they were available for. */
  lengthSeconds: number;
  matchCount: number;
  /** seconds / lengthSeconds, 0..1 */
  share: number;
  /** In goal the whole time in every match they attend: outside the comparison. */
  keeper: boolean;
  /** On the team's player list now. Others are outside the comparison too. */
  inTeam: boolean;
  /** Under LOW_SHARE_OF_AVERAGE of the team's average share; never before MIN_MATCHES_TO_COMPARE matches. */
  low: boolean;
}

export interface PlannedMinutes {
  matchCount: number;
  /** Enough matches to mark anybody as low. */
  comparing: boolean;
  /** Planned time / match time over the compared players; null when nobody is compared. */
  averageShare: number | null;
  /** Lowest share first; players outside the team last. */
  rows: PlannedMinutesRow[];
  /** On the team's list (or in the plans, when there is none) but away from every match. */
  neverThereIds: string[];
}

/**
 * The list for the given matches (one team, one season).
 *
 * @param knownIds players who still exist; a deleted player is left out
 * @param memberIds the team's player list; null or empty = everybody is compared
 */
export function plannedMinutes(
  matches: readonly PlannedMatch[],
  knownIds: ReadonlySet<string>,
  memberIds: ReadonlySet<string> | null,
): PlannedMinutes {
  const totals = new Map<string, { seconds: number; goal: number; length: number; count: number }>();
  for (const match of matches) {
    for (const p of match.players) {
      if (!knownIds.has(p.playerId)) continue;
      const sum = totals.get(p.playerId) ?? { seconds: 0, goal: 0, length: 0, count: 0 };
      sum.seconds += p.seconds;
      sum.goal += p.goalSeconds;
      sum.length += match.lengthSeconds;
      sum.count += 1;
      totals.set(p.playerId, sum);
    }
  }
  const rows = [...totals].map(([playerId, sum]) => ({
    playerId,
    seconds: sum.seconds,
    lengthSeconds: sum.length,
    matchCount: sum.count,
    share: sum.seconds / sum.length,
    keeper: sum.goal >= sum.length,
    inTeam: !memberIds?.size || memberIds.has(playerId),
  }));
  const neverThereIds = [...new Set([...matches.flatMap((m) => m.planPlayerIds), ...(memberIds ?? [])])].filter(
    (id) => knownIds.has(id) && !totals.has(id) && (!memberIds?.size || memberIds.has(id)),
  );
  const compared = rows.filter((r) => !r.keeper && r.inTeam);
  const length = compared.reduce((sum, r) => sum + r.lengthSeconds, 0);
  const comparing = matches.length >= MIN_MATCHES_TO_COMPARE;
  const averageShare = length > 0 ? compared.reduce((sum, r) => sum + r.seconds, 0) / length : null;
  return {
    matchCount: matches.length,
    comparing,
    averageShare,
    neverThereIds,
    rows: rows
      .map((r) => ({
        ...r,
        low: comparing && !r.keeper && r.inTeam && !!averageShare && r.share < averageShare * LOW_SHARE_OF_AVERAGE - 1e-9,
      }))
      .sort((a, b) => Number(b.inTeam) - Number(a.inTeam) || a.share - b.share || a.seconds - b.seconds),
  };
}
