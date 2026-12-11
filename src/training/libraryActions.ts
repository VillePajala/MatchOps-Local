/**
 * Harjoitteet (r5 design 5): the library's filters and "Lisää
 * harjoitustapahtumaan" as pure helpers. The filter sheet holds one
 * LibraryFilters for own and starter drills alike; a drill read in the library
 * goes into an upcoming practice session as a harjoite copy (the session
 * keeps its own copy, as everywhere else).
 */

import { activityFromDrill, splitSessions } from './sessionBuilder';
import { filterByAge, filterDrills, fitsPlayers, hasTag, parseAgeKey } from './drillLibrary';
import { matchesPickerQuery, shelfOf, type DrillShelf } from './drillBrowse';
import type { Drill, TrainingSession } from './types';

/** Which drills the library shows: all, the coach's own, the MatchOps starter drills, or the own favourites. */
export const LIBRARY_SOURCES = ['all', 'own', 'starter', 'favorites'] as const;
export type LibrarySource = (typeof LIBRARY_SOURCES)[number];

/** The length filter: up to 10 min, 11-20 min, over 20 min. */
export const MINUTE_BUCKETS = ['short', 'mid', 'long'] as const;
export type MinuteBucket = (typeof MINUTE_BUCKETS)[number];

export function fitsMinutes(drill: Pick<Drill, 'durationMinutes'>, bucket: MinuteBucket): boolean {
  const m = drill.durationMinutes;
  if (bucket === 'short') return m > 0 && m <= 10;
  if (bucket === 'mid') return m > 10 && m <= 20;
  return m > 20;
}

export interface LibraryFilters {
  source: LibrarySource;
  /** An ageKey ('' = all ages). */
  age: string;
  players: number | null;
  minutes: MinuteBucket | null;
  shelf: DrillShelf | null;
  /** A focus tag (Teemat): a fixed id or an own tag. */
  tag: string | null;
}

export const NO_FILTERS: LibraryFilters = { source: 'all', age: '', players: null, minutes: null, shelf: null, tag: null };

/** How many filters are on (the "Suodata" button's count; the search is not one). */
export const activeFilterCount = (f: LibraryFilters): number =>
  (f.source !== 'all' ? 1 : 0) + (f.age ? 1 : 0) + (f.players ? 1 : 0) + (f.minutes ? 1 : 0) + (f.shelf ? 1 : 0) + (f.tag ? 1 : 0);

export interface FilteredLibrary {
  own: Drill[];
  starters: Drill[];
  /** Nothing suited the age: the age was let go (never an empty library because of the age, #31). */
  ageFellBack: boolean;
}

/**
 * The library's two lists under the same filters. Search, type, theme,
 * players and minutes narrow both; the age keeps the drills that suit it
 * first and falls back to all when none does; the source decides which lists
 * show (Suosikit = the starred own drills and the starred starter drills, fix C).
 */
export function filterLibrary(
  own: readonly Drill[],
  starters: readonly Drill[],
  filters: LibraryFilters,
  query: string,
  tagLabel: (tag: string) => string,
): FilteredLibrary {
  const age = parseAgeKey(filters.age);
  const keep = (d: Drill) =>
    (!filters.tag || hasTag(d, filters.tag)) &&
    (!filters.players || fitsPlayers(d, filters.players)) &&
    (!filters.shelf || shelfOf(d) === filters.shelf) &&
    (!filters.minutes || fitsMinutes(d, filters.minutes)) &&
    matchesPickerQuery(d, query, tagLabel);
  // The own drills in the library's order (favourites first); the starter drills keep their curated order.
  const narrowOwn = () => filterByAge(filterDrills(own, { favoritesOnly: filters.source === 'favorites' }).filter(keep), age);
  const narrowStarters = () =>
    filterByAge(starters.filter((d) => keep(d) && (filters.source !== 'favorites' || d.isFavorite)), age);
  const showOwn = filters.source !== 'starter';
  // Fix C: Suosikit holds the starred starter drills too.
  const showStarters = filters.source === 'all' || filters.source === 'starter' || filters.source === 'favorites';
  const ownResult = showOwn ? narrowOwn() : { drills: [], fellBack: false };
  const starterResult = showStarters ? narrowStarters() : { drills: [], fellBack: false };
  return {
    own: ownResult.drills,
    starters: starterResult.drills,
    ageFellBack: ownResult.fellBack || starterResult.fellBack,
  };
}

/** Whether the session already holds this drill (a harjoite or a part of a groups block). */
export function sessionHasDrill(session: Pick<TrainingSession, 'blocks'>, drillId: string): boolean {
  return session.blocks.some((b) => (b.type === 'activity' ? b.drillId === drillId : b.drills.some((p) => p.drillId === drillId)));
}

/**
 * The practice sessions a drill can be added to: today and later, planned
 * (a held or cancelled one is never changed from here), soonest first.
 */
export function addTargets(sessions: readonly TrainingSession[], today: string): TrainingSession[] {
  return splitSessions(sessions, today).upcoming.filter((s) => s.status === 'planned');
}

/**
 * The session with the drill added as a harjoite copy: before the closing
 * cool-down when the session ends with one, else at the end.
 */
export function withDrillAdded(session: TrainingSession, drill: Drill, now: string = new Date().toISOString()): TrainingSession {
  const block = activityFromDrill(drill);
  let at = session.blocks.length;
  while (at > 0 && session.blocks[at - 1].phase === 'cooldown') at -= 1;
  if (block.phase === 'cooldown') at = session.blocks.length;
  const blocks = [...session.blocks.slice(0, at), block, ...session.blocks.slice(at)];
  return { ...session, blocks, updatedAt: now };
}
