/**
 * One text for a tournament day. When every game made from a plan is in the
 * same tournament, the plan's summary and the tournament's summary show and
 * edit the same text: the tournament's `reportText`.
 *
 * Texts written before this (or on an older version of the app) may still sit
 * on the plan (`dayReport`). They are shown joined with the tournament's text,
 * and move there on the next save: the tournament is written first, and only
 * then is the plan's copy removed, so no step can lose a text.
 */
import { VALIDATION_LIMITS } from '@/config/validationLimits';
import type { Tournament } from '@/types';
import type { AppState } from '@/types/game';
import logger from '@/utils/logger';
import { getTournaments, updateTournament } from '@/utils/tournaments';
import { createdGameIdsForPlan } from './createFromPlan';
import type { PlanLinksCollection } from './planLinks';
import { getPlan, savePlan } from './storage';
import type { PlaytimePlan, PlaytimePlanCollection } from './types';

export interface SharedDayText {
  tournamentId: string;
  text?: string;
  /** Plan id -> the plan's own text that is part of `text`. */
  fromPlans: Record<string, string>;
}

/** The tournament every game made from the plan is in, or null. */
export function planTournamentId(
  planId: string,
  links: PlanLinksCollection,
  games: Record<string, AppState>,
): string | null {
  const ids = Object.values(createdGameIdsForPlan(games, links, planId)).map((id) => games[id]?.tournamentId ?? '');
  const first = ids[0];
  return first && ids.every((id) => id === first) ? first : null;
}

/**
 * The tournament's text with the texts of its plans. A text that is already in
 * it is not repeated; one that would not fit under the length cap stays on its
 * plan (and that plan keeps its own summary).
 */
export function tournamentDayText(
  tournament: Pick<Tournament, 'id' | 'reportText'>,
  plans: PlaytimePlanCollection,
  links: PlanLinksCollection,
  games: Record<string, AppState>,
): SharedDayText {
  let text = tournament.reportText?.trim() ? tournament.reportText : '';
  const fromPlans: Record<string, string> = {};
  const ordered = Object.values(plans).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const plan of ordered) {
    const own = plan.dayReport;
    if (!own?.trim() || planTournamentId(plan.id, links, games) !== tournament.id) continue;
    const joined = text.includes(own.trim()) ? text : text ? `${text.trimEnd()}\n\n${own}` : own;
    if (joined.length > VALIDATION_LIMITS.GAME_NOTES_MAX) continue;
    text = joined;
    fromPlans[plan.id] = own;
  }
  return { tournamentId: tournament.id, ...(text ? { text } : {}), fromPlans };
}

/** The shared text a plan's summary shows, or null when the plan has its own. */
export function sharedTextForPlan(
  plan: PlaytimePlan,
  tournaments: Tournament[],
  plans: PlaytimePlanCollection,
  links: PlanLinksCollection,
  games: Record<string, AppState>,
): SharedDayText | null {
  const id = planTournamentId(plan.id, links, games);
  const tournament = id ? tournaments.find((candidate) => candidate.id === id) : undefined;
  if (!tournament) return null;
  const shared = tournamentDayText(tournament, { ...plans, [plan.id]: plan }, links, games);
  return plan.dayReport?.trim() && !(plan.id in shared.fromPlans) ? null : shared;
}

/** The plan without its own day text. */
export function withoutDayReport(plan: PlaytimePlan): PlaytimePlan {
  const { dayReport: _previous, ...rest } = plan;
  return rest;
}

/**
 * Remove the plans' copies once the tournament holds the text. A plan whose
 * text has changed since it was read is left alone. Never throws: the text is
 * already stored, and a copy that stays behind is only shown joined next time.
 */
export async function clearMovedPlanTexts(shared: SharedDayText, skipPlanId?: string): Promise<void> {
  for (const [planId, text] of Object.entries(shared.fromPlans)) {
    if (planId === skipPlanId) continue;
    try {
      const plan = await getPlan(planId);
      if (!plan || plan.dayReport !== text) continue;
      if (!(await savePlan(withoutDayReport(plan)))) throw new Error('savePlan returned null');
    } catch (error) {
      logger.warn('[sharedDayText] a plan kept its copy of the text', { error });
    }
  }
}

/**
 * Write the text on the tournament (read fresh, so its other fields are the
 * latest). Throws when it was not stored; the plans are untouched then.
 */
export async function saveTournamentDayText(tournamentId: string, text: string, userId?: string): Promise<void> {
  const tournament = (await getTournaments(userId, true)).find((candidate) => candidate.id === tournamentId);
  if (!tournament) throw new Error('tournament not found');
  const { reportText: _previous, ...rest } = tournament;
  const saved = await updateTournament(text ? { ...rest, reportText: text } : rest, userId);
  if (!saved) throw new Error('updateTournament returned null');
}
