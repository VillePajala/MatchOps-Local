/**
 * The plan -> matches route: how far a plan has been turned into real games.
 *
 * The planner is where a coach builds the plan; the MATCH is where it is used.
 * These pure helpers drive the two places that point from one to the other:
 *
 * - the planner's one-row footer on the Pelit tab (`planFooterState`): create
 *   the missing games, or update games that still carry an older version of
 *   the plan. With nothing left to do there is no row;
 * - Home's plan card / row (`findHomePlanPrompt`): the most recently edited
 *   plan whose counted games do not all exist as matches yet.
 *
 * Only COUNTED (`included`) planned games are offered: a "Not counted" game is
 * a what-if, not a fixture. Nothing here reads or writes storage.
 */

import type { AppState, Player, Point } from '@/types';
import type { PlannedGameSub } from './gameSubs';
import type { PlanLinksCollection } from './planLinks';
import type { PlanGame, PlaytimePlan } from './types';
import { createdGameIdsForPlan } from './createFromPlan';
import { buildReapplyPatch } from './reapply';

/** Where the plan's matches stand (null = no counted games). Only `missing` and `stale` draw a footer row. */
export type PlanFooterState =
  /** Counted games without a match: "Luo ottelut (N)". */
  | { kind: 'missing'; created: number; total: number; toCreate: number }
  /** Every counted game exists, but N games still carry an older plan: "Päivitä ottelut (N)". */
  | { kind: 'stale'; count: number }
  /** Every counted game exists, but one or more have kicked off: those keep the plan they started with. */
  | { kind: 'started'; count: number }
  /** Every counted game exists and is in step with the plan. */
  | { kind: 'allCreated'; count: number };

/** Counted planned games that have no real game yet, in plan order: what "Luo ottelut" creates. */
export function gamesToCreate(plan: PlaytimePlan, created: Record<string, string>): PlanGame[] {
  return plan.games.filter((g) => g.included && !created[g.id]);
}

/**
 * The footer state. Missing games win over stale ones: the coach finishes the
 * set first, and the create sheet builds the new games from the current plan.
 *
 * @param created     planned game id -> its real game id (createdGameIdsForPlan)
 * @param staleCount  real games of this plan whose lineup or subs differ from the plan
 * @param started     planned games whose real game has kicked off: a plan edit no longer
 *                    reaches those, so they are never offered for updating
 */
export function planFooterState(
  plan: PlaytimePlan,
  created: Record<string, string>,
  staleCount: number,
  started: ReadonlySet<string> = new Set(),
): PlanFooterState | null {
  const counted = plan.games.filter((g) => g.included);
  if (counted.length === 0) return null;
  const createdCount = counted.filter((g) => created[g.id]).length;
  if (createdCount < counted.length) {
    return { kind: 'missing', created: createdCount, total: counted.length, toCreate: counted.length - createdCount };
  }
  if (staleCount > 0) return { kind: 'stale', count: staleCount };
  return { kind: counted.some((g) => started.has(g.id)) ? 'started' : 'allCreated', count: counted.length };
}

/** Coordinates rounded so a float round-trip through storage never reads as a change. */
const pos = (x: number | undefined): string => (typeof x === 'number' ? x.toFixed(3) : '-');

const lineupKey = (players: readonly Player[]): string =>
  players
    .map((p) => `${p.id}@${pos(p.relX)},${pos(p.relY)}`)
    .sort()
    .join('|');

const pointsKey = (points: readonly Point[] | undefined): string =>
  (points ?? [])
    .map((p) => `${pos(p.relX)},${pos(p.relY)}`)
    .sort()
    .join('|');

const subsKey = (subs: readonly PlannedGameSub[]): string =>
  subs
    .map((s) => `${s.timeSeconds}:${s.inPlayerId}:${s.outPlayerId ?? '-'}:${s.positionLabel ?? '-'}`)
    .sort()
    .join('|');

/**
 * True when re-applying the plan would change this game: its field (who stands
 * where, the formation) or its planned subs differ from what the plan builds
 * now (buildReapplyPatch - the same patch "Päivitä ottelut" writes). A played
 * game is never stale: it is never updated.
 *
 * Squad-only differences (availablePlayers, selectedPlayerIds) are ignored on
 * purpose: the new-game form reconciles the squad its own way, and a squad
 * difference that does not move anyone is not "an older version of the plan".
 */
export function isLinkedGameStale(
  game: AppState,
  plan: PlaytimePlan,
  planGame: PlanGame,
  storedSubs: readonly PlannedGameSub[],
  masterRoster: Player[] = [],
): boolean {
  const result = buildReapplyPatch(game, plan, planGame, masterRoster);
  if (!result.ok || !result.patch) return false;
  return (
    lineupKey(result.patch.playersOnField) !== lineupKey(game.playersOnField ?? []) ||
    pointsKey(result.patch.formationSnapPoints) !== pointsKey(game.formationSnapPoints) ||
    subsKey(result.plannedSubs ?? []) !== subsKey(storedSubs)
  );
}

/**
 * The real games of this plan that carry an older version of it (see
 * isLinkedGameStale), with the planned game each came from. Every linked game
 * that still exists counts, the newest per planned game included or not.
 */
export function staleLinkedGames(
  plan: PlaytimePlan,
  games: Record<string, AppState>,
  links: PlanLinksCollection,
  subsByGameId: Record<string, readonly PlannedGameSub[]>,
  masterRoster: Player[] = [],
): { gameId: string; planGameId: string }[] {
  const out: { gameId: string; planGameId: string }[] = [];
  for (const [gameId, link] of Object.entries(links)) {
    if (link.planId !== plan.id) continue;
    const game = games[gameId];
    const planGame = plan.games.find((g) => g.id === link.planGameId);
    if (!game || !planGame) continue;
    if (isLinkedGameStale(game, plan, planGame, subsByGameId[gameId] ?? [], masterRoster)) {
      out.push({ gameId, planGameId: link.planGameId });
    }
  }
  return out;
}

/** Home offers a plan's missing games for this many days after its last edit. */
export const HOME_PLAN_PROMPT_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

/** What Home's plan card / row shows. */
export interface HomePlanPrompt {
  planId: string;
  planName: string;
  /** ISO time of the plan's last edit. */
  updatedAt: string;
  /** Counted planned games. */
  gameCount: number;
  /** Counted planned games without a real game yet. */
  missingCount: number;
  /** Players in the plan. */
  playerCount: number;
  /** The first counted planned game without a match: where the planner opens. */
  firstMissingGameId: string;
}

/**
 * The plan Home points at, or null.
 *
 * Plans have no date, so the rule goes by the last edit: take the most recently
 * edited plan that is not archived, not hidden from Home ("Piilota") and was
 * edited within HOME_PLAN_PROMPT_DAYS - and show it only while some of its
 * counted games have no match yet. Older plans never resurface behind it:
 * plans have copies and what-if drafts, and this must not nag.
 */
export function findHomePlanPrompt(
  plans: readonly PlaytimePlan[],
  links: PlanLinksCollection,
  games: Record<string, unknown>,
  hiddenPlanIds: ReadonlySet<string>,
  nowMs: number,
): HomePlanPrompt | null {
  const latest = plans
    .filter((p) => !p.archived && !hiddenPlanIds.has(p.id))
    .filter((p) => {
      const edited = Date.parse(p.updatedAt);
      return Number.isFinite(edited) && nowMs - edited <= HOME_PLAN_PROMPT_DAYS * DAY_MS;
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  if (!latest) return null;
  const counted = latest.games.filter((g) => g.included);
  const missing = gamesToCreate(latest, createdGameIdsForPlan(games, links, latest.id));
  if (missing.length === 0) return null;
  return {
    planId: latest.id,
    planName: latest.name.trim(),
    updatedAt: latest.updatedAt,
    gameCount: counted.length,
    missingCount: missing.length,
    playerCount: latest.players.length,
    firstMissingGameId: missing[0].id,
  };
}

/** Whole calendar days (local time) from the edit to now: 0 today, 1 yesterday. */
export function daysSinceEdit(updatedAt: string, nowMs: number): number {
  const edited = new Date(updatedAt);
  const now = new Date(nowMs);
  if (Number.isNaN(edited.getTime())) return 0;
  const a = Date.UTC(edited.getFullYear(), edited.getMonth(), edited.getDate());
  const b = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.round((b - a) / DAY_MS));
}
