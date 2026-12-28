/**
 * "Kirjaa tulos": recording a match afterwards, for the coach who planned the
 * match and ran it without the app's clock.
 *
 * Only for a match that NEVER STARTED (no clock time at all) and whose day is
 * over. A match whose clock ran even a few seconds belongs to "Päätä ottelu",
 * never here. Running the match stays the main path, so the entry lives only in
 * the match's own "⋯" menu (and Home's past-match card).
 *
 * Every edit is saved at once (full save), but until "Valmis" the game stays a
 * draft: gameStatus notStarted, isPlayed written false, and no score written,
 * so it is counted nowhere. "Valmis" ends it: gameEnd, played, the score
 * counted from the goals. A game recorded this way can be edited later in the
 * same mode; it then stays recorded and its score follows the goals at once.
 *
 * Pure: the screen (AfterRecordModal) does the reading and writing.
 */

import type { AppState, GameEvent, Player } from '@/types';
import { isFixtureDayOver } from './homeSummary';
import { isUntimedEvent } from './goalTiming';
import { hasLegacyRecordedResult } from './matchPlayedDefault';

/** Whether the clock has ever run for this game. */
export function hasTimerProgress(game: Pick<AppState, 'timeElapsedInSeconds' | 'completedIntervalDurations'>): boolean {
  return (game.timeElapsedInSeconds ?? 0) > 0 || (game.completedIntervalDurations?.length ?? 0) > 0;
}

/** Never started: still notStarted and the clock never ran. A score or events do not count. */
export function isNeverStarted(
  game: Pick<AppState, 'gameStatus' | 'timeElapsedInSeconds' | 'completedIntervalDurations'>,
): boolean {
  return (game.gameStatus ?? 'notStarted') === 'notStarted' && !hasTimerProgress(game);
}

export type AfterRecordEntry = 'record' | 'edit';

/**
 * Which after-record entry a game offers, if any: "record" for a never-started
 * game whose day is over (`isFixtureDayOver`: no kick-off time = from the next
 * day), "edit" for an ended game that never had timer progress.
 */
export function afterRecordEntry(
  game: Pick<
    AppState,
    'gameStatus' | 'timeElapsedInSeconds' | 'completedIntervalDurations' | 'gameDate' | 'gameTime' | 'numberOfPeriods' | 'periodDurationMinutes'
    | 'isPlayed' | 'homeScore' | 'awayScore' | 'gameEvents'
  >,
  today: string,
  nowMinutes: number,
): AfterRecordEntry | null {
  if (game.gameStatus === 'gameEnd' && !hasTimerProgress(game)) return 'edit';
  // A result recorded before the played rule already counts: offer editing, not recording.
  if (isNeverStarted(game) && hasLegacyRecordedResult(game)) return 'edit';
  if (isNeverStarted(game) && isFixtureDayOver(game, today, nowMinutes)) return 'record';
  return null;
}

/** The score the goals add up to, as home-away. */
export function scoreFromGoals(
  events: readonly GameEvent[],
  homeOrAway: AppState['homeOrAway'],
): { homeScore: number; awayScore: number } {
  const us = events.filter((e) => e.type === 'goal').length;
  const them = events.filter((e) => e.type === 'opponentGoal').length;
  return homeOrAway === 'away' ? { homeScore: them, awayScore: us } : { homeScore: us, awayScore: them };
}

const untimed = (type: 'goal' | 'opponentGoal', id: string): GameEvent => ({ id, type, time: 0, timeUnknown: true });

/**
 * The goals the screen starts from. Goals at time 0 carry the flag. A score
 * typed in without its goals (older games) becomes unknown-scorer goals, so
 * the score counted at "Valmis" never silently drops what was stored.
 */
export function prepareAfterRecordEvents(game: AppState, newId: (type: 'goal' | 'opponentGoal') => string): GameEvent[] {
  const events = (game.gameEvents ?? []).map((e) => (isUntimedEvent(e) && e.timeUnknown !== true ? { ...e, timeUnknown: true } : e));
  const logged = scoreFromGoals(events, game.homeOrAway);
  const usStored = game.homeOrAway === 'away' ? game.awayScore : game.homeScore;
  const themStored = game.homeOrAway === 'away' ? game.homeScore : game.awayScore;
  const usLogged = game.homeOrAway === 'away' ? logged.awayScore : logged.homeScore;
  const themLogged = game.homeOrAway === 'away' ? logged.homeScore : logged.awayScore;
  for (let i = usLogged; i < (usStored ?? 0); i += 1) events.push(untimed('goal', newId('goal')));
  for (let i = themLogged; i < (themStored ?? 0); i += 1) events.push(untimed('opponentGoal', newId('opponentGoal')));
  return events;
}

export interface GoalPeople {
  /** Undefined = "Ei tiedossa". */
  scorerId?: string;
  assisterId?: string;
}

/** Adds one of our goals with no time. */
export function addUntimedGoal(events: readonly GameEvent[], people: GoalPeople, id: string): GameEvent[] {
  return [...events, { ...untimed('goal', id), scorerId: people.scorerId, assisterId: people.scorerId ? people.assisterId : undefined }];
}

/** Changes who scored and assisted; the time and the flag stay. */
export function updateGoal(events: readonly GameEvent[], id: string, people: GoalPeople): GameEvent[] {
  return events.map((e) =>
    e.id === id ? { ...e, scorerId: people.scorerId, assisterId: people.scorerId ? people.assisterId : undefined } : e,
  );
}

export function removeEvent(events: readonly GameEvent[], id: string): GameEvent[] {
  return events.filter((e) => e.id !== id);
}

/** Opponent goals and the stepper's floor (the timed ones cannot be removed here). */
export function opponentGoalBounds(events: readonly GameEvent[]): { count: number; min: number } {
  const theirs = events.filter((e) => e.type === 'opponentGoal');
  return { count: theirs.length, min: theirs.filter((e) => !isUntimedEvent(e)).length };
}

/** "+" adds one untimed opponent goal; "−" removes the latest untimed one (never a timed one). */
export function stepOpponentGoals(events: readonly GameEvent[], delta: 1 | -1, id: string): GameEvent[] {
  if (delta === 1) return [...events, untimed('opponentGoal', id)];
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const e = events[i];
    if (e.type === 'opponentGoal' && isUntimedEvent(e)) return [...events.slice(0, i), ...events.slice(i + 1)];
  }
  return events as GameEvent[];
}

/** Players who scored or assisted: they stay in the squad while the goal exists. */
export function lockedPlayerIds(events: readonly GameEvent[]): Set<string> {
  const ids = new Set<string>();
  events.forEach((e) => {
    if (e.type !== 'goal') return;
    if (e.scorerId) ids.add(e.scorerId);
    if (e.assisterId) ids.add(e.assisterId);
  });
  return ids;
}

/**
 * The game to save. A draft (`final` false, game not yet recorded) stays
 * notStarted with isPlayed false and its stored score; a recorded game
 * (`final`, or one already ended) is gameEnd, played, scored from the goals.
 * The squad keeps the line-up rule playersOnField ⊆ selected ⊆ available.
 */
export function buildAfterRecordGame(
  game: AppState,
  draft: { events: GameEvent[]; squadIds: string[]; roster: Player[]; final: boolean },
): AppState {
  const squad = new Set(draft.squadIds);
  const known = new Set((game.availablePlayers ?? []).map((p) => p.id));
  const joining = draft.roster.filter((p) => squad.has(p.id) && !known.has(p.id));
  const base: AppState = {
    ...game,
    gameEvents: draft.events,
    selectedPlayerIds: draft.squadIds,
    availablePlayers: [...(game.availablePlayers ?? []), ...joining],
    playersOnField: (game.playersOnField ?? []).filter((p) => squad.has(p.id)),
  };
  if (draft.final || game.gameStatus === 'gameEnd') {
    return { ...base, gameStatus: 'gameEnd', isPlayed: true, ...scoreFromGoals(draft.events, game.homeOrAway) };
  }
  return { ...base, gameStatus: 'notStarted', isPlayed: false };
}
