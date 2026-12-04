import { drill } from '../../../tests/fixtures/training';
import {
  fitsPlayers,
  playerRangeText,
  tagsIn,
  categoriesIn,
  compareDrills,
  duplicateDrill,
  filterDrills,
  matchesDrillQuery,
  newDrill,
  parseCoachingPoints,
} from '../drillLibrary';
import { DRILL_CATEGORIES, TRAINING_LIMITS, normalizeDrill, normalizeFocusTags, normalizePlayerRange, validateDrillForSave } from '../types';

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

  it('player count: an open end holds anything, no count matches no number', () => {
    expect(fitsPlayers({ playersMin: 4, playersMax: 8 }, 4)).toBe(true);
    expect(fitsPlayers({ playersMin: 4, playersMax: 8 }, 9)).toBe(false);
    expect(fitsPlayers({ playersMin: 6 }, 20)).toBe(true);
    expect(fitsPlayers({ playersMax: 6 }, 7)).toBe(false);
    expect(fitsPlayers({}, 6)).toBe(false);
    expect(playerRangeText({ playersMin: 4, playersMax: 8 })).toBe('4\u20138');
    expect(playerRangeText({ playersMin: 5, playersMax: 5 })).toBe('5');
    expect(playerRangeText({ playersMin: 6 })).toBe('6+');
    expect(playerRangeText({})).toBe('');
  });

  it('filters by focus tag (case-insensitive) and by player count', () => {
    const list = [
      drill({ id: '1', name: 'A', focusTags: ['passing'], playersMin: 4, playersMax: 8 }),
      drill({ id: '2', name: 'B', focusTags: ['Kolmiot', 'passing'], playersMin: 10 }),
      drill({ id: '3', name: 'C' }),
    ];
    expect(filterDrills(list, { tag: 'passing' }).map((d) => d.id)).toEqual(['1', '2']);
    expect(filterDrills(list, { tag: 'kolmiot' }).map((d) => d.id)).toEqual(['2']);
    expect(filterDrills(list, { players: 6 }).map((d) => d.id)).toEqual(['1']);
    expect(filterDrills(list, { players: 12, tag: 'passing' }).map((d) => d.id)).toEqual(['2']);
    // Own tags are searchable text too.
    expect(filterDrills(list, { query: 'kolmiot' }).map((d) => d.id)).toEqual(['2']);
  });

  it('tags present: fixed ones in list order, then own tags A-Z, one spelling each', () => {
    expect(
      tagsIn([{ focusTags: ['shooting', 'Ö-peli', 'passing'] }, { focusTags: ['kolmiot', 'Kolmiot'] }, {}]),
    ).toEqual(['passing', 'shooting', 'kolmiot', 'Ö-peli']);
  });

  it('a duplicate copies the tags and player count', () => {
    const original = drill({ focusTags: ['passing'], playersMin: 4, playersMax: 8 });
    const copy = duplicateDrill(original, '(copy)', NOW);
    expect(copy).toMatchObject({ focusTags: ['passing'], playersMin: 4, playersMax: 8 });
    copy.focusTags!.push('x');
    expect(original.focusTags).toEqual(['passing']);
  });

  /** @edge-case stored data is normalized, never trusted */
  it('normalizes the player range and tags', () => {
    expect(normalizePlayerRange(8, 4)).toEqual({ playersMin: 4, playersMax: 8 });
    expect(normalizePlayerRange(0, 150)).toEqual({ playersMin: 1, playersMax: 99 });
    expect(normalizePlayerRange('4', null)).toEqual({});
    expect(normalizeFocusTags([' passing ', 'Passing', 'x'.repeat(60), 3, ''])).toEqual(['passing', 'x'.repeat(TRAINING_LIMITS.TAG_MAX)]);
    expect(normalizeFocusTags(Array.from({ length: 30 }, (_, i) => `t${i}`))).toHaveLength(TRAINING_LIMITS.TAGS_MAX);
    const d = normalizeDrill({ ...drill(), playersMin: 3.6, focusTags: [] });
    expect(d).toMatchObject({ playersMin: 4 });
    expect(d).not.toHaveProperty('focusTags');
  });
});
