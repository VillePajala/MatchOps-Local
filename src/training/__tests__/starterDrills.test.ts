import { copyStarterDrill, filterDrills } from '../drillLibrary';
import { STARTER_AGE_GROUPS, STARTER_DRILL_DEFS, filterByAgeGroup, getStarterDrills, isStarterDrill } from '../starterDrills';
import { DRILL_FOCUS_TAGS, normalizeDrill, validateDrillForSave } from '../types';
import { ValidationError } from '@/interfaces/DataStoreErrors';

/**
 * MatchOps-perusharjoitteet (plan Q5 / A6c): the shipped starter drills.
 * @critical
 */
describe('starter drills', () => {
  it('ships 15-25 drills with unique, stable starter ids', () => {
    expect(STARTER_DRILL_DEFS.length).toBeGreaterThanOrEqual(15);
    expect(STARTER_DRILL_DEFS.length).toBeLessThanOrEqual(25);
    const ids = STARTER_DRILL_DEFS.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    ids.forEach((id) => expect(id).toMatch(/^starter_[a-z0-9_]+$/));
  });

  it('every age group has drills, and of more than one kind', () => {
    for (const age of STARTER_AGE_GROUPS) {
      const list = filterByAgeGroup(getStarterDrills('fi'), age);
      expect(list.length).toBeGreaterThanOrEqual(6);
      expect(new Set(list.map((d) => d.category)).size).toBeGreaterThanOrEqual(3);
    }
    expect(filterByAgeGroup(getStarterDrills('fi'), null)).toHaveLength(STARTER_DRILL_DEFS.length);
  });

  it.each(['fi', 'en'])('in %s: complete content that survives the storage normalizer unchanged', (lang) => {
    for (const d of getStarterDrills(lang)) {
      expect(d.source).toBe('starter');
      expect(d.name.length).toBeGreaterThan(2);
      expect(d.description.length).toBeGreaterThan(80);
      expect(d.coachingPoints.length).toBeGreaterThanOrEqual(2);
      expect(d.durationMinutes).toBeGreaterThan(0);
      expect(d.playersMin).toBeLessThanOrEqual(d.playersMax as number);
      expect(d.focusTags?.length).toBeGreaterThan(0);
      d.focusTags?.forEach((tag) => expect(DRILL_FOCUS_TAGS).toContain(tag));
      expect(d.diagram?.players.length).toBeGreaterThan(0);
      // Coordinates on the board, no item dropped: the diagram is valid stored data.
      expect(normalizeDrill(d)).toEqual(d);
    }
  });

  /** #11: warm-ups and ball routines ship with a picture and several paragraphs of instructions. */
  it('ships warm-up drills with diagrams and paragraph instructions', () => {
    const ids = ['starter_ball_routines_pairs', 'starter_dribbling_routines_area', 'starter_agility_course'];
    const warmups = getStarterDrills('fi').filter((d) => ids.includes(d.id));
    expect(warmups).toHaveLength(3);
    for (const d of warmups) {
      expect(d.category).toBe('warmup');
      expect(d.diagram?.v).toBe(2);
      expect(d.description.split(/\n\s*\n/).length).toBeGreaterThanOrEqual(2);
    }
  });

  it('Finnish and English are the same drills in two languages', () => {
    const fi = getStarterDrills('fi-FI');
    const en = getStarterDrills('en');
    expect(fi.map((d) => d.id)).toEqual(en.map((d) => d.id));
    expect(fi.map((d) => d.durationMinutes)).toEqual(en.map((d) => d.durationMinutes));
    expect(fi.map((d) => d.coachingPoints.length)).toEqual(en.map((d) => d.coachingPoints.length));
    expect(fi[0].name).not.toBe(en[0].name);
    // An unknown language falls back to English.
    expect(getStarterDrills(undefined)).toBe(en);
  });

  it('are read-only: saving one as is is refused', () => {
    const [first] = getStarterDrills('fi');
    expect(isStarterDrill(first)).toBe(true);
    expect(() => validateDrillForSave(first)).toThrow(ValidationError);
  });

  it('"Kopioi omaksi" makes an own, saveable copy with the same name and content', () => {
    const [first] = getStarterDrills('fi');
    const copy = copyStarterDrill(first, '2026-12-05T08:00:00.000Z');
    expect(copy.id).not.toBe(first.id);
    expect(copy).toMatchObject({
      name: first.name,
      source: 'own',
      isFavorite: false,
      description: first.description,
      coachingPoints: first.coachingPoints,
      ageGroups: first.ageGroups,
      createdAt: '2026-12-05T08:00:00.000Z',
    });
    expect(copy.diagram).toEqual(first.diagram);
    expect(copy.diagram).not.toBe(first.diagram);
    expect(() => validateDrillForSave(copy)).not.toThrow();
  });

  it('the library search and focus filter work on them', () => {
    const fi = getStarterDrills('fi');
    expect(filterDrills(fi, { query: 'rondo' }).map((d) => d.id)).toEqual(['starter_rondo_4v1', 'starter_rondo_5v2']);
    expect(filterDrills(fi, { tag: 'shooting' }).length).toBeGreaterThanOrEqual(3);
    expect(filterDrills(fi, { players: 6 }).length).toBeGreaterThan(10);
  });
});
