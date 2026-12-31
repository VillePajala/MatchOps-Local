/**
 * The season / tournament options of the external-game form (T33, owner 2026-12-19).
 *
 * - Archived competitions are hidden.
 * - The current club season's competitions come first (the ones still running,
 *   the upcoming ones and the undated ones, whose age is unknown).
 * - Older ones (their last date is in an earlier club season) sit behind
 *   "Näytä vanhat", newest first.
 * - A game already linked to an old or an archived competition still shows its
 *   value: the old one is listed even while the rest stay hidden, and the
 *   archived one comes back as its own option for the caller to label.
 */

import { getClubSeasonForDate } from '@/utils/clubSeason';

export interface CompetitionLike {
  id: string;
  name: string;
  archived?: boolean;
  startDate?: string;
  endDate?: string;
  gameDates?: string[];
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The competition's last known day (end, start or a game day), or undefined. */
function lastDateOf(c: CompetitionLike): string | undefined {
  const dates = [c.endDate, c.startDate, ...(c.gameDates ?? [])].filter((d): d is string => typeof d === 'string' && ISO_DATE.test(d));
  return dates.length ? dates.reduce((a, b) => (a > b ? a : b)) : undefined;
}

/** Newest start first, undated last, then by name (the order of the game settings pickers). */
function byStartDesc(a: CompetitionLike, b: CompetitionLike): number {
  if (a.startDate && b.startDate) {
    const d = b.startDate.localeCompare(a.startDate);
    if (d !== 0) return d;
  } else if (a.startDate) return -1;
  else if (b.startDate) return 1;
  return a.name.localeCompare(b.name);
}

/**
 * Split the active (non-archived) competitions into the current club season's
 * and the older ones. `today` is an ISO date.
 */
export function splitCompetitionOptions<T extends CompetitionLike>(
  list: readonly T[],
  today: string,
  clubSeasonStartDate?: string,
): { current: T[]; older: T[] } {
  const nowSeason = getClubSeasonForDate(today, clubSeasonStartDate);
  const current: T[] = [];
  const older: T[] = [];
  for (const c of list) {
    if (c.archived) continue;
    const last = lastDateOf(c);
    const isOld = !!last && last < today && getClubSeasonForDate(last, clubSeasonStartDate) !== nowSeason;
    (isOld ? older : current).push(c);
  }
  current.sort(byStartDesc);
  older.sort((a, b) => (lastDateOf(b) ?? '').localeCompare(lastDateOf(a) ?? '') || a.name.localeCompare(b.name));
  return { current, older };
}

/** What one competition select shows. */
export interface CompetitionSelectOptions<T> {
  current: T[];
  /** The older ones to list: all of them after "Näytä vanhat", else only the selected one. */
  older: T[];
  /** True while some older ones are still hidden (show the "Näytä vanhat" option). */
  hasHiddenOld: boolean;
  /** The selected competition when it is archived (not in the active list). */
  archived?: T;
  /** What the Kausi / Turnaus tab picks when nothing is selected yet. */
  defaultId: string;
}

export function competitionSelectOptions<T extends CompetitionLike>(args: {
  /** The active list the form was given. */
  active: readonly T[];
  /** The archive-inclusive list (to find an archived selected value). */
  all: readonly T[];
  selectedId: string;
  showOld: boolean;
  today: string;
  clubSeasonStartDate?: string;
}): CompetitionSelectOptions<T> {
  const { active, all, selectedId, showOld, today, clubSeasonStartDate } = args;
  const { current, older } = splitCompetitionOptions(active, today, clubSeasonStartDate);
  const shownOlder = showOld ? older : older.filter(c => c.id === selectedId);
  const inLists = current.some(c => c.id === selectedId) || older.some(c => c.id === selectedId);
  const archivedPick = selectedId && !inLists
    ? all.find(c => c.id === selectedId) ?? active.find(c => c.id === selectedId)
    : undefined;
  return {
    current,
    older: shownOlder,
    hasHiddenOld: shownOlder.length < older.length,
    archived: archivedPick,
    defaultId: current[0]?.id ?? older[0]?.id ?? '',
  };
}
