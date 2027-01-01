/**
 * The coach's own drill library (harjoitteet) as pure helpers: a new blank
 * drill, a duplicate, the search / category / favourite filter and the order
 * the list is shown in. Used by DrillLibrary and useDrills.
 */

import { DRILL_FOCUS_TAGS, TRAINING_LIMITS, isFixedFocusTag, normalizeAgeRange, withCourt, type Drill, type DrillCategory, type DrillDiagram, type GridSize } from './types';
import type { GameType, Gender } from '@/types/game';
import { ageGroupLabel } from '@/utils/ageGroupLabel';
import { INDOOR_STARTER_IDS, getStarterDrills } from './starterDrills';
import { EIGHTH_LENGTH_M, EIGHTH_WIDTH_M, QUARTER_LENGTH_M, QUARTER_WIDTH_M } from './diagram';

const PITCH_WIDTH_M = 68;
const PITCH_LENGTH_M = 105;

/** A random id with a readable prefix (crypto when there is one). */
export function newTrainingId(prefix: string): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${random}`;
}

/** A blank own drill. Not saved: the editor saves it once it has a name. */
export function newDrill(gameType: GameType = 'soccer', now: string = new Date().toISOString()): Drill {
  return {
    id: newTrainingId('drill'),
    name: '',
    category: 'technical',
    durationMinutes: 10,
    description: '',
    coachingPoints: [],
    equipment: [],
    diagram: null,
    gameType,
    isFavorite: false,
    source: 'own',
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * An own copy of a drill under a new id: "<name> (copy)", not a favourite,
 * never a starter drill (copyStarterDrill builds on it).
 */
export function duplicateDrill(drill: Drill, copySuffix: string, now: string = new Date().toISOString()): Drill {
  const suffix = ` ${copySuffix}`;
  const base = drill.name.slice(0, TRAINING_LIMITS.NAME_MAX - suffix.length);
  return {
    ...drill,
    id: newTrainingId('drill'),
    name: `${base}${suffix}`,
    coachingPoints: [...drill.coachingPoints],
    ...(drill.technicalPoints ? { technicalPoints: [...drill.technicalPoints] } : {}),
    ...(drill.tacticalPoints ? { tacticalPoints: [...drill.tacticalPoints] } : {}),
    ...(drill.focusTags ? { focusTags: [...drill.focusTags] } : {}),
    equipment: drill.equipment.map((e) => ({ ...e })),
    diagram: drill.diagram ? structuredCloneDiagram(drill.diagram) : null,
    isFavorite: false,
    source: 'own',
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * "Kopioi omaksi": an editable own copy of a starter drill under a new id,
 * with the same name (the coach's library does not hold the original). The
 * age range, the Helpota / Vaikeuta notes and the Tekninen / Taktinen sisältö lists come along.
 */
export function copyStarterDrill(drill: Drill, now: string = new Date().toISOString()): Drill {
  return { ...duplicateDrill(drill, '', now), name: drill.name.slice(0, TRAINING_LIMITS.NAME_MAX) };
}

const structuredCloneDiagram = (d: NonNullable<Drill['diagram']>): NonNullable<Drill['diagram']> => ({
  ...d,
  players: d.players.map((p) => ({ ...p })),
  objects: d.objects.map((o) => ({ ...o })),
  arrows: d.arrows.map((a) => ({ ...a, from: [...a.from] as [number, number], to: [...a.to] as [number, number] })),
  zones: d.zones.map((z) => ({ ...z })),
});

export interface DrillFilter {
  query?: string;
  category?: DrillCategory | null;
  favoritesOnly?: boolean;
  /** A focus tag (fixed id or own tag, case-insensitive). */
  tag?: string | null;
  /** Players the coach has: drills whose min-max range holds it (an open end holds anything). */
  players?: number | null;
}

/** Whether the drill suits this many players. A drill without any count does not match a count. */
export function fitsPlayers(drill: Pick<Drill, 'playersMin' | 'playersMax'>, players: number): boolean {
  const { playersMin: min, playersMax: max } = drill;
  if (min === undefined && max === undefined) return false;
  return (min === undefined || players >= min) && (max === undefined || players <= max);
}

const sameTag = (a: string, b: string) => a.toLocaleLowerCase('fi') === b.toLocaleLowerCase('fi');

export const hasTag = (drill: Pick<Drill, 'focusTags'>, tag: string): boolean =>
  (drill.focusTags ?? []).some((t) => sameTag(t, tag));

/**
 * The tags the library uses, for the filter chips: the fixed ones in list order,
 * then own tags A-Z (one spelling per tag, the first seen).
 */
export function tagsIn(drills: readonly Pick<Drill, 'focusTags'>[]): string[] {
  const fixed = new Set<string>();
  const own = new Map<string, string>();
  for (const d of drills) {
    for (const t of d.focusTags ?? []) {
      if (isFixedFocusTag(t)) fixed.add(t);
      else if (!own.has(t.toLocaleLowerCase('fi'))) own.set(t.toLocaleLowerCase('fi'), t);
    }
  }
  return [
    ...DRILL_FOCUS_TAGS.filter((t) => fixed.has(t)),
    ...[...own.values()].sort((a, b) => a.localeCompare(b, 'fi', { sensitivity: 'base' })),
  ];
}

/** Teemat chips shown before "Näytä kaikki" (phase 1 P): the selected ones and this many of the most used. */
export const FOCUS_TAGS_SHOWN = 6;

/**
 * Every theme the editor offers, the most used first (phase 1 P): each fixed
 * theme and each own theme of the given drills, by how many drills have it;
 * ties keep the fixed list's order, then own themes A-Z. Own themes count
 * case-insensitively (the first spelling seen).
 */
export function focusTagRanking(drills: readonly Pick<Drill, 'focusTags'>[]): string[] {
  const counts = new Map<string, number>();
  const spelling = new Map<string, string>();
  for (const tag of DRILL_FOCUS_TAGS) {
    counts.set(tag, 0);
    spelling.set(tag, tag);
  }
  for (const d of drills) {
    for (const tag of new Set(d.focusTags ?? [])) {
      const key = isFixedFocusTag(tag) ? tag : tag.toLocaleLowerCase('fi');
      if (!spelling.has(key)) spelling.set(key, tag);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const fixedOrder = (key: string) => {
    const i = (DRILL_FOCUS_TAGS as readonly string[]).indexOf(key);
    return i < 0 ? DRILL_FOCUS_TAGS.length : i;
  };
  return [...counts.keys()]
    .sort(
      (a, b) =>
        (counts.get(b) ?? 0) - (counts.get(a) ?? 0) ||
        fixedOrder(a) - fixedOrder(b) ||
        (spelling.get(a) ?? a).localeCompare(spelling.get(b) ?? b, 'fi', { sensitivity: 'base' }),
    )
    .map((key) => spelling.get(key) ?? key);
}

/** "4-8", "4+", "-8", or '' when the drill has no count. */
export function playerRangeText(drill: Pick<Drill, 'playersMin' | 'playersMax'>): string {
  const { playersMin: min, playersMax: max } = drill;
  if (min !== undefined && max !== undefined) return min === max ? `${min}` : `${min}\u2013${max}`;
  if (min !== undefined) return `${min}+`;
  if (max !== undefined) return `\u2013${max}`;
  return '';
}

// ---------------------------------------------------------------------------
// Ages (#31): a drill's age range, the practice's age group, the age filter
// ---------------------------------------------------------------------------

/** An age range in whole years; either end may be open. */
export interface AgeRange {
  min?: number;
  max?: number;
}

/**
 * The editor's and the filters' quick choices (owner 2026-12-07): 6-9, 10-12,
 * 13-15 years, and 16+ (phase 1 P, 2026-12-10: open at the top - youth and adults).
 */
export const AGE_PRESETS: readonly (AgeRange & { min: number })[] = [
  { min: 6, max: 9 },
  { min: 10, max: 12 },
  { min: 13, max: 15 },
  { min: 16 },
];

/** "6-9", "13-", "-9": a range as a select value; '' for none. */
export const ageKey = (range: AgeRange | null | undefined): string =>
  range && (range.min !== undefined || range.max !== undefined) ? `${range.min ?? ''}-${range.max ?? ''}` : '';

/** The inverse of ageKey; null for '' or anything else. */
export function parseAgeKey(key: string): AgeRange | null {
  const m = /^(\d{1,2})?-(\d{1,2})?$/.exec(key);
  if (!m || (!m[1] && !m[2])) return null;
  const range = normalizeAgeRange(m[1] ? Number(m[1]) : undefined, m[2] ? Number(m[2]) : undefined);
  return { ...(range.ageMin !== undefined ? { min: range.ageMin } : {}), ...(range.ageMax !== undefined ? { max: range.ageMax } : {}) };
}

/** The drill's range, or null when it has none. */
export function drillAgeRange(drill: Pick<Drill, 'ageMin' | 'ageMax'>): AgeRange | null {
  const { ageMin: min, ageMax: max } = drill;
  if (min === undefined && max === undefined) return null;
  return { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) };
}

/** "6–9", "13+", "–9", or '' (as playerRangeText). */
export function ageRangeText(range: AgeRange | null | undefined): string {
  if (!range) return '';
  return playerRangeText({ playersMin: range.min, playersMax: range.max });
}

/**
 * A team's age group as ages (#31): "U10" (and the Finnish "P10" / "T10", the
 * year the players turn 10) is the 9 and 10 year olds; a plain "10" the same.
 * Anything else (a free text) is not read: null.
 */
export function teamAgeRange(ageGroup: string | undefined | null): Required<AgeRange> | null {
  const m = /^\s*[UuPpTt]?\s*(\d{1,2})\s*$/.exec(ageGroup ?? '');
  if (!m) return null;
  const n = Number(m[1]);
  if (n - 1 < TRAINING_LIMITS.AGE_MIN || n > TRAINING_LIMITS.AGE_MAX) return null;
  return { min: n - 1, max: n };
}

/**
 * The practice's age group (#31; also the shared header's): the practice's own
 * team, else the one age group all the coach's teams share; undefined when
 * neither tells. Derived only: nothing new is stored (no Treenit setting).
 */
export function practiceAgeGroup(
  teams: readonly { id: string; ageGroup?: string }[],
  teamId: string | undefined,
): string | undefined {
  const own = teamId ? teams.find((x) => x.id === teamId)?.ageGroup?.trim() : undefined;
  if (own) return own;
  const all = new Set(teams.map((x) => x.ageGroup?.trim()).filter((a): a is string => !!a));
  return all.size === 1 ? [...all][0] : undefined;
}

/**
 * practiceAgeGroup as it is shown: "P10" / "T10" in Finnish when the team's
 * gender is known (without a team of its own: when all the teams with that age
 * group share one). What is stored stays practiceAgeGroup's "U10".
 */
export function practiceAgeLabel(
  teams: readonly { id: string; ageGroup?: string; gender?: Gender }[],
  teamId: string | undefined,
  language?: string,
): string | undefined {
  const age = practiceAgeGroup(teams, teamId);
  if (!age) return undefined;
  const own = teams.find((x) => x.id === teamId && x.ageGroup?.trim());
  const genders = new Set((own ? [own] : teams.filter((x) => x.ageGroup?.trim())).map((x) => x.gender));
  return ageGroupLabel(age, genders.size === 1 ? [...genders][0] : undefined, language);
}

/**
 * Who the practice is for, in the Practice Card's header (U11): the practice's
 * own team, else the coach's only team, else the one age group all teams share
 * (as the PDF shows). Undefined (the caller says "Whole age group") only when
 * there are several teams with different or no age groups.
 */
export function practiceGroupLabel(
  teams: readonly { id: string; name?: string; ageGroup?: string; gender?: Gender }[],
  teamId: string | undefined,
  language?: string,
): string | undefined {
  return practiceTeamName(teams, teamId) || practiceAgeLabel(teams, teamId, language);
}

/**
 * The team a practice is for, by name (the shared files' header, #8): the
 * practice's own team, else the coach's only team (a whole-age-group practice
 * has no team of its own). Undefined with several teams and none chosen.
 */
export function practiceTeamName(teams: readonly { id: string; name?: string }[], teamId: string | undefined): string | undefined {
  const own = teamId ? teams.find((x) => x.id === teamId) : undefined;
  const one = own ?? (teams.length === 1 ? teams[0] : undefined);
  return one?.name?.trim() || undefined;
}

/** The practice's age group and the ages it means (#31), or null when unknown or not an age ("U10" -> 9-10). */
export function practiceAgeOf(
  teams: readonly { id: string; ageGroup?: string; gender?: Gender }[],
  teamId: string | undefined,
  language?: string,
): { label: string; range: Required<AgeRange> } | null {
  const label = practiceAgeLabel(teams, teamId, language);
  const range = teamAgeRange(label);
  return label && range ? { label, range } : null;
}

/** Whether the drill's range meets the filter's (an open end reaches anything). A drill without a range does not. */
export function fitsAge(drill: Pick<Drill, 'ageMin' | 'ageMax'>, age: AgeRange): boolean {
  if (drill.ageMin === undefined && drill.ageMax === undefined) return false;
  const lo = drill.ageMin ?? -Infinity;
  const hi = drill.ageMax ?? Infinity;
  return lo <= (age.max ?? Infinity) && (age.min ?? -Infinity) <= hi;
}

/** 0 = the drill suits the age, 1 = it has no age range (never hidden), 2 = it is for other ages. */
export function ageRank(drill: Pick<Drill, 'ageMin' | 'ageMax'>, age: AgeRange | null | undefined): 0 | 1 | 2 {
  if (!age) return 0;
  if (drill.ageMin === undefined && drill.ageMax === undefined) return 1;
  return fitsAge(drill, age) ? 0 : 2;
}

/**
 * The age filter (#31): the drills that suit the age first, then those without
 * an age range (each group in the given order); drills for other ages are left
 * out. When that would leave nothing, all the drills come back as given and
 * `fellBack` says so (the screens show a note) - the filter never empties a list.
 */
export function filterByAge<T extends Pick<Drill, 'ageMin' | 'ageMax'>>(
  drills: readonly T[],
  age: AgeRange | null | undefined,
): { drills: T[]; fellBack: boolean } {
  if (!age) return { drills: [...drills], fellBack: false };
  const fits = drills.filter((d) => ageRank(d, age) === 0);
  const open = drills.filter((d) => ageRank(d, age) === 1);
  if (fits.length + open.length === 0 && drills.length > 0) return { drills: [...drills], fellBack: true };
  return { drills: [...fits, ...open], fellBack: false };
}

const fold = (s: string) => s.toLocaleLowerCase('fi').normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Every word of the query appears in the name, description, coaching points or equipment. */
export function matchesDrillQuery(drill: Drill, query: string): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = fold(
    [
      drill.name,
      drill.description,
      ...drill.coachingPoints,
      drill.easier ?? '',
      drill.harder ?? '',
      ...drill.equipment.map((e) => e.type),
      ...(drill.focusTags ?? []).filter((t) => !isFixedFocusTag(t)),
    ].join(' '),
  );
  return words.every((w) => haystack.includes(w));
}

/** Favourites first, then by name (Finnish collation). */
export function compareDrills(a: Drill, b: Drill): number {
  if (a.isFavorite !== b.isFavorite) return a.isFavorite ? -1 : 1;
  return a.name.localeCompare(b.name, 'fi', { sensitivity: 'base' }) || a.id.localeCompare(b.id);
}

export function filterDrills(drills: readonly Drill[], filter: DrillFilter): Drill[] {
  return drills
    .filter(
      (d) =>
        (!filter.category || d.category === filter.category) &&
        (!filter.favoritesOnly || d.isFavorite) &&
        (!filter.tag || hasTag(d, filter.tag)) &&
        (!filter.players || fitsPlayers(d, filter.players)) &&
        matchesDrillQuery(d, filter.query ?? ''),
    )
    .sort(compareDrills);
}

/** The categories the library actually has, in the model's order (for the filter chips). */
export function categoriesIn(drills: readonly Drill[], all: readonly DrillCategory[]): DrillCategory[] {
  const present = new Set(drills.map((d) => d.category));
  return all.filter((c) => present.has(c));
}

/** Coaching points from a textarea: one per line, blanks dropped, capped. */
export function parseCoachingPoints(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.slice(0, TRAINING_LIMITS.SHORT_TEXT_MAX))
    .slice(0, TRAINING_LIMITS.LIST_MAX);
}

/**
 * The coach's main sport (owner r18, futsal in Treenit), from their teams' sport (Team.gameType;
 * none = soccer): the sport most of the teams play (a tie or no teams: soccer) - the default for a
 * new practice without a team and the starter drills under the library's "Kaikki". Every coach sees
 * the sport choice and filter (owner r19), whatever their teams play. Derived only: nothing is stored.
 */
export function coachSports(teams: readonly { gameType?: GameType }[]): { main: GameType } {
  const futsalTeams = teams.filter((x) => x.gameType === 'futsal').length;
  return { main: futsalTeams > teams.length - futsalTeams ? 'futsal' : 'soccer' };
}

/**
 * A practice's sport (owner r18): its team's, else the sport most of its drawings are on (a practice
 * built of futsal drills is a futsal practice), else the coach's main sport. Derived, not stored (a
 * stored sport would need a column: training_sessions has none).
 */
export function practiceSport(
  teams: readonly { id: string; gameType?: GameType }[],
  teamId: string | undefined,
  drawings: readonly ({ court?: 'futsal' } | null | undefined)[],
  main: GameType,
): GameType {
  const team = teamId ? teams.find((x) => x.id === teamId) : undefined;
  if (team) return team.gameType === 'futsal' ? 'futsal' : 'soccer';
  const drawn = drawings.filter((d): d is { court?: 'futsal' } => !!d);
  if (drawn.length > 0) {
    const futsal = drawn.filter((d) => d.court === 'futsal').length;
    if (futsal !== drawn.length - futsal) return futsal > drawn.length - futsal ? 'futsal' : 'soccer';
  }
  return main;
}

/** The library's sport filter (owner r18): every sport, or one. */
export type SportFilter = 'all' | GameType;

/**
 * How wide a futsal starter's Ruutu is (owner r18: the 20 m width of the r18 futsal court). Kept at
 * 20 m when the court's size became settable (owner r20): the starters stay as they were.
 */
const FUTSAL_STARTER_GRID_W_M = 20;

/**
 * A piece of a pitch (metres across x along) as a 20 m wide Ruutu (FUTSAL_STARTER_GRID_W_M), the same shape:
 * eighth 34 x 26.25 -> 20 x 15 (r19: landscape), quarter 34 x 52.5 -> 20 x 31, half 68 x 52.5 ->
 * 20 x 15, full 68 x 105 -> 20 x 31 (no starter is on the half or the whole pitch today).
 */
const futsalGridOf = (acrossM: number, alongM: number): GridSize => ({
  w: FUTSAL_STARTER_GRID_W_M,
  h: Math.round((FUTSAL_STARTER_GRID_W_M * alongM) / acrossM),
});

/**
 * The Ruutu a starter drawing becomes on the futsal floor (owner r18): a piece of the pitch as a
 * Ruutu of the same shape, 20 m wide (the eighth as 20 x 15 m, the quarter as
 * 20 x 31 m); a Ruutu keeps its size. A piece of the pitch (areaPart) means nothing on Ruutu.
 */
const FUTSAL_STARTER_GRID: Partial<Record<DrillDiagram['area'], GridSize>> = {
  eighth: futsalGridOf(EIGHTH_WIDTH_M, EIGHTH_LENGTH_M),
  quarter: futsalGridOf(QUARTER_WIDTH_M, QUARTER_LENGTH_M),
  half: futsalGridOf(PITCH_WIDTH_M, PITCH_LENGTH_M / 2),
  full: futsalGridOf(PITCH_WIDTH_M, PITCH_LENGTH_M),
};

/** A starter drawing on the futsal floor: on Ruutu (nothing of a grass pitch shows), the futsal court's floor and goal. */
function futsalStarterDiagram(d: DrillDiagram): DrillDiagram {
  const { gridSize: _g, lines: _l, areaPart: _p, ...rest } = d;
  const grid = d.area === 'grid' ? d.gridSize : FUTSAL_STARTER_GRID[d.area];
  return withCourt({ ...rest, area: 'grid', ...(grid ? { gridSize: grid } : {}) }, 'futsal');
}

/**
 * A kit line on futsal: every ball word is the futsal ball, wherever it is in the line and whatever its
 * case ("palloa / ryhmä" -> "futsalpalloa / ryhmä", "6 Balls" -> "6 futsal Balls"). A word already
 * saying futsal is left as it is.
 */
export const futsalKit = (text: string): string =>
  text
    .replace(/(^|[\s(/])(pallo)/gi, (_m, pre: string, word: string) => `${pre}${word[0] === 'P' ? 'Futsalpallo' : 'futsalpallo'}${word.slice(5)}`)
    // No lookbehind (older iOS Safari cannot parse one): the word before is checked in the callback.
    .replace(/\b(balls?)\b/gi, (word: string, _w: string, at: number, all: string) => (/futsal\s$/i.test(all.slice(0, at)) ? word : `futsal ${word}`));

/** A starter drill as a futsal coach is offered it (owner r18): futsal, on Ruutu, the futsal ball in its kit. */
export function futsalStarter(drill: Drill): Drill {
  return {
    ...drill,
    gameType: 'futsal',
    diagram: drill.diagram ? futsalStarterDiagram(drill.diagram) : null,
    equipment: drill.equipment.map((e) => ({ ...e, type: futsalKit(e.type) })),
  };
}

const futsalCache = new Map<string, Drill[]>();

/**
 * The starter drills for a sport (owner r18): every one for soccer; for futsal only the indoor ones
 * (StarterDrillDef.indoor), drawn on Ruutu on the futsal floor. A starter keeps its id either way, so
 * a practice's harjoite still finds it.
 */
export function starterDrillsFor(language: string | undefined, sport: GameType): Drill[] {
  const all = getStarterDrills(language);
  if (sport !== 'futsal') return all;
  const key = language?.toLowerCase().startsWith('fi') ? 'fi' : 'en';
  // Made once per language; every caller gets its own array, so sorting or filtering one never touches
  // the next caller's (the drills themselves are read-only, as getStarterDrills' are).
  const hit = futsalCache.get(key);
  if (hit) return [...hit];
  const list = all.filter((d) => INDOOR_STARTER_IDS.has(d.id)).map(futsalStarter);
  futsalCache.set(key, list);
  return [...list];
}
