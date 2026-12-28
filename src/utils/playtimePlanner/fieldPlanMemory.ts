/**
 * What the match field remembers about its plan, per game: the coach's choice
 * to switch the changes off, and what has happened to them (PlanProgress).
 *
 * Kept on this device, beside the game and never in it, for the same reasons
 * as the sub timer choice (utils/subTimerVisibility): the game blob is rebuilt
 * by the autosave and replaced by a cloud pull, and this is only about what
 * the phone at the touchline shows. It has to outlive the match screen, which
 * is unmounted by a visit to Home and by a reload: without it a change that was
 * made or confirmed could come back as missed.
 *
 * One entry for all games, capped: the most recently touched games are kept.
 */

import logger from '@/utils/logger';
import { NO_PROGRESS, type PlanProgress } from './planLayer';

const KEY = 'matchops_field_plan';
/** More games than are ever live at once; the oldest drop. */
export const MAX_REMEMBERED_GAMES = 50;

export interface FieldPlanMemory {
  /** The coach switched the changes off for this match. */
  hidden: boolean;
  progress: PlanProgress;
}

const NOTHING: FieldPlanMemory = { hidden: false, progress: NO_PROGRESS };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const clockTimes = (value: unknown): Record<string, number> =>
  isRecord(value)
    ? Object.fromEntries(
        Object.entries(value).filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1])),
      )
    : {};

function readAll(): Record<string, unknown> {
  if (typeof window === 'undefined') return {};
  try {
    // eslint-disable-next-line no-restricted-globals -- device-local view state, never synced (see file comment)
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** What is remembered for this game; nothing when there is no saved game. */
export function readFieldPlanMemory(gameId: string | null): FieldPlanMemory {
  const stored = gameId ? readAll()[gameId] : undefined;
  if (!isRecord(stored)) return NOTHING;
  return {
    hidden: stored.hidden === true,
    progress: {
      made: clockTimes(stored.made),
      broughtOn: clockTimes(stored.broughtOn),
      confirmed: clockTimes(stored.confirmed),
    },
  };
}

/** Remembers this game's state (the newest is kept last). */
export function writeFieldPlanMemory(gameId: string, { hidden, progress }: FieldPlanMemory): void {
  const all = readAll();
  delete all[gameId];
  all[gameId] = { hidden, ...progress };
  const ids = Object.keys(all);
  for (const old of ids.slice(0, Math.max(0, ids.length - MAX_REMEMBERED_GAMES))) delete all[old];
  try {
    // eslint-disable-next-line no-restricted-globals -- device-local view state, never synced (see file comment)
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch (error) {
    // Not persistable (quota, blocked storage): it still holds while the match is open.
    logger.warn('[fieldPlanMemory] could not remember the plan state', {
      name: error instanceof Error ? error.name : 'unknown',
    });
  }
}
