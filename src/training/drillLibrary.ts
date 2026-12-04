/**
 * The coach's own drill library (harjoitteet) as pure helpers: a new blank
 * drill, a duplicate, the search / category / favourite filter and the order
 * the list is shown in. Used by DrillLibrary and useDrills.
 */

import { TRAINING_LIMITS, type Drill, type DrillCategory } from './types';
import type { GameType } from '@/types/game';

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
 * never a starter drill (a starter copy is how "Kopioi omaksi" will work too).
 */
export function duplicateDrill(drill: Drill, copySuffix: string, now: string = new Date().toISOString()): Drill {
  const suffix = ` ${copySuffix}`;
  const base = drill.name.slice(0, TRAINING_LIMITS.NAME_MAX - suffix.length);
  return {
    ...drill,
    id: newTrainingId('drill'),
    name: `${base}${suffix}`,
    coachingPoints: [...drill.coachingPoints],
    equipment: drill.equipment.map((e) => ({ ...e })),
    diagram: drill.diagram ? structuredCloneDiagram(drill.diagram) : null,
    isFavorite: false,
    source: 'own',
    createdAt: now,
    updatedAt: now,
  };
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
}

const fold = (s: string) => s.toLocaleLowerCase('fi').normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Every word of the query appears in the name, description, coaching points or equipment. */
export function matchesDrillQuery(drill: Drill, query: string): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = fold(
    [drill.name, drill.description, ...drill.coachingPoints, ...drill.equipment.map((e) => e.type)].join(' '),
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
