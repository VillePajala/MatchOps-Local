/**
 * Harjoitteet (r5 design 5): the library's filters and "Lisää
 * harjoitustapahtumaan" as pure helpers. The filter sheet holds one
 * LibraryFilters for own and starter drills alike; a drill read in the library
 * goes into an upcoming practice session as a harjoite copy (the session
 * keeps its own copy, as everywhere else).
 */

import { activityFromDrill, splitSessions } from './sessionBuilder';
import { filterByAge, filterDrills, fitsPlayers, hasTag, parseAgeKey, type SportFilter } from './drillLibraryLogic';
import { DRILL_SHELVES, matchesPickerQuery, shelfOf, type DrillShelf } from './drillBrowse';
import type { Drill, TrainingSession } from './types';

/**
 * Which drills the library shows (owner r13, library option A2): the view chips on the library's
 * own row, Omat · Suosikit · Valmiit, as toggles. None chosen = everything; chosen ones add up
 * (Omat + Valmiit = both lists). Suosikit = the starred own drills and the starred starter drills.
 */
export const LIBRARY_VIEWS = ['own', 'favorites', 'starter'] as const;
export type LibraryView = (typeof LIBRARY_VIEWS)[number];

/** The old "Näytä" choice (one of these, in the filter sheet before r13): read into the view chips. */
type LegacySource = 'all' | 'own' | 'starter' | 'favorites';

/** The chips with `view` tapped: on when it was off, off when it was on; always in the row's order. */
export function toggleView(views: readonly LibraryView[], view: LibraryView): LibraryView[] {
  const on = views.includes(view);
  return LIBRARY_VIEWS.filter((v) => (v === view ? !on : views.includes(v)));
}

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
  /** The view chips that are on ([] = everything). */
  views: LibraryView[];
  /** An ageKey ('' = all ages). */
  age: string;
  players: number | null;
  minutes: MinuteBucket | null;
  shelf: DrillShelf | null;
  /** A focus tag (Teemat): a fixed id or an own tag. */
  tag: string | null;
  /** "Laji" (owner r18): every sport, or one (r19: shown to every coach, in view on the library's main view). */
  sport: SportFilter;
}

export const NO_FILTERS: LibraryFilters = { views: [], age: '', players: null, minutes: null, shelf: null, tag: null, sport: 'all' };

/**
 * Filters from anything that held them before (r13): the old single `source` ("Näytä": all / own /
 * starter / favorites) becomes the matching view chip; unknown or broken values fall back to
 * nothing chosen, so an old state never hides drills by surprise.
 */
export function normalizeLibraryFilters(input: (Partial<LibraryFilters> & { source?: LegacySource }) | null | undefined): LibraryFilters {
  if (!input || typeof input !== 'object') return NO_FILTERS;
  const { source, views, ...rest } = input;
  let next: LibraryView[] = [];
  if (Array.isArray(views)) next = LIBRARY_VIEWS.filter((v) => views.includes(v));
  else if (source && source !== 'all' && (LIBRARY_VIEWS as readonly string[]).includes(source)) next = [source as LibraryView];
  return {
    ...NO_FILTERS,
    views: next,
    age: typeof rest.age === 'string' ? rest.age : '',
    players: typeof rest.players === 'number' && rest.players > 0 ? rest.players : null,
    minutes: rest.minutes && (MINUTE_BUCKETS as readonly string[]).includes(rest.minutes) ? rest.minutes : null,
    shelf: rest.shelf && (DRILL_SHELVES as readonly string[]).includes(rest.shelf) ? rest.shelf : null,
    tag: typeof rest.tag === 'string' && rest.tag ? rest.tag : null,
    sport: rest.sport === 'soccer' || rest.sport === 'futsal' ? rest.sport : 'all',
  };
}

/**
 * How many filters are on (the "Suodata" button's count). Not the search, the view chips nor the sport
 * (owner r19): those are in view on the library itself, so the count is what the sheet hides.
 */
export const activeFilterCount = (f: LibraryFilters): number =>
  (f.age ? 1 : 0) + (f.players ? 1 : 0) + (f.minutes ? 1 : 0) + (f.shelf ? 1 : 0) + (f.tag ? 1 : 0);

/** The filters cleared ("Tyhjennä", the summary's x): what is in view on the library (the view chips, the sport) stays. */
export const clearedFilters = (f: LibraryFilters): LibraryFilters => ({ ...NO_FILTERS, views: f.views, sport: f.sport });

/** What the view chips show: which lists, and whether a list holds only its starred drills. */
export function libraryViewOf(views: readonly LibraryView[]): {
  showOwn: boolean;
  showStarters: boolean;
  ownFavoritesOnly: boolean;
  starterFavoritesOnly: boolean;
} {
  const any = views.length === 0;
  const own = views.includes('own');
  const starter = views.includes('starter');
  const fav = views.includes('favorites');
  return {
    showOwn: any || own || fav,
    showStarters: any || starter || fav,
    ownFavoritesOnly: !any && !own && fav,
    starterFavoritesOnly: !any && !starter && fav,
  };
}

export interface FilteredLibrary {
  own: Drill[];
  starters: Drill[];
  /** Nothing suited the age: the age was let go (never an empty library because of the age, #31). */
  ageFellBack: boolean;
}

/**
 * The library's two lists under the same filters. Search, type, theme,
 * players and minutes narrow both; the age keeps the drills that suit it
 * first and falls back to all when none does; the view chips decide which lists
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
    (filters.sport === 'all' || d.gameType === filters.sport) &&
    (!filters.tag || hasTag(d, filters.tag)) &&
    (!filters.players || fitsPlayers(d, filters.players)) &&
    (!filters.shelf || shelfOf(d) === filters.shelf) &&
    (!filters.minutes || fitsMinutes(d, filters.minutes)) &&
    matchesPickerQuery(d, query, tagLabel);
  const v = libraryViewOf(filters.views);
  // The own drills in the library's order (favourites first); the starter drills keep their curated order.
  const narrowOwn = () => filterByAge(filterDrills(own, { favoritesOnly: v.ownFavoritesOnly }).filter(keep), age);
  const narrowStarters = () => filterByAge(starters.filter((d) => keep(d) && (!v.starterFavoritesOnly || d.isFavorite)), age);
  const ownResult = v.showOwn ? narrowOwn() : { drills: [], fellBack: false };
  const starterResult = v.showStarters ? narrowStarters() : { drills: [], fellBack: false };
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
