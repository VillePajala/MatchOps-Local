import { drill } from '../../../tests/fixtures/training';
import {
  categoriesIn,
  compareDrills,
  duplicateDrill,
  filterDrills,
  matchesDrillQuery,
  newDrill,
  parseCoachingPoints,
} from '../drillLibrary';
import { DRILL_CATEGORIES, TRAINING_LIMITS, validateDrillForSave } from '../types';

const NOW = '2026-12-04T12:00:00.000Z';

describe('drill library helpers', () => {
  it('a new drill is an own, blank, unsaved drill with a unique id', () => {
    const a = newDrill('futsal', NOW);
    const b = newDrill('soccer', NOW);
    expect(a).toMatchObject({ name: '', source: 'own', gameType: 'futsal', diagram: null, createdAt: NOW, updatedAt: NOW });
    expect(a.id).toMatch(/^drill_/);
    expect(a.id).not.toBe(b.id);
    // Not saveable until it has a name.
    expect(() => validateDrillForSave(a)).toThrow('Drill name cannot be empty');
  });

  it('a duplicate is a deep, own, non-favourite copy under a new id', () => {
    const original = drill({ isFavorite: true });
    const copy = duplicateDrill(original, '(kopio)', NOW);
    expect(copy.id).not.toBe(original.id);
    expect(copy).toMatchObject({ name: 'Rondo 4v1 (kopio)', isFavorite: false, source: 'own', createdAt: NOW });
    expect(copy.diagram).toEqual(original.diagram);
    copy.diagram!.players[0].x = 99;
    copy.diagram!.arrows[0].from[0] = 99;
    copy.coachingPoints.push('x');
    expect(original.diagram!.players[0].x).toBe(10);
    expect(original.diagram!.arrows[0].from[0]).toBe(10);
    expect(original.coachingPoints).toHaveLength(2);
  });

  /** @edge-case */
  it('a duplicate of a starter drill becomes own, and a long name stays inside the limit', () => {
    const copy = duplicateDrill(drill({ source: 'starter', name: 'x'.repeat(TRAINING_LIMITS.NAME_MAX) }), '(copy)', NOW);
    expect(copy.source).toBe('own');
    expect(copy.name.length).toBe(TRAINING_LIMITS.NAME_MAX);
    expect(copy.name.endsWith(' (copy)')).toBe(true);
    expect(() => validateDrillForSave(copy)).not.toThrow();
  });

  it('search: every word, any of name / description / points / equipment, accents and case folded', () => {
    const d = drill({ name: 'Pään yli', description: 'Pallo ilmassa', coachingPoints: ['Katse ylös'], equipment: [{ type: 'liivit', quantity: 8 }] });
    expect(matchesDrillQuery(d, '')).toBe(true);
    expect(matchesDrillQuery(d, 'paan')).toBe(true);
    expect(matchesDrillQuery(d, 'KATSE liivit')).toBe(true);
    expect(matchesDrillQuery(d, 'katse kartio')).toBe(false);
  });

  it('filters by type and favourites; favourites first, then by name', () => {
    const list = [
      drill({ id: '1', name: 'Öljy', category: 'rondo' }),
      drill({ id: '2', name: 'Aalto', category: 'technical' }),
      drill({ id: '3', name: 'Zeta', category: 'rondo', isFavorite: true }),
      drill({ id: '4', name: 'Bee', category: 'rondo' }),
    ];
    expect(filterDrills(list, {}).map((d) => d.id)).toEqual(['3', '2', '4', '1']);
    expect(filterDrills(list, { category: 'rondo' }).map((d) => d.id)).toEqual(['3', '4', '1']);
    expect(filterDrills(list, { favoritesOnly: true }).map((d) => d.id)).toEqual(['3']);
    expect(compareDrills(list[0], list[0])).toBe(0);
  });

  it('categories present, in the model order', () => {
    const list = [drill({ category: 'other' }), drill({ category: 'warmup' }), drill({ category: 'other' })];
    expect(categoriesIn(list, DRILL_CATEGORIES)).toEqual(['warmup', 'other']);
  });

  it('coaching points: one per line, blanks dropped, trimmed', () => {
    expect(parseCoachingPoints('  Katse ylös \n\n Avaa vartalo\n')).toEqual(['Katse ylös', 'Avaa vartalo']);
    expect(parseCoachingPoints('a\n'.repeat(TRAINING_LIMITS.LIST_MAX + 5))).toHaveLength(TRAINING_LIMITS.LIST_MAX);
  });
});
