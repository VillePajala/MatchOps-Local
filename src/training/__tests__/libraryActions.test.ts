import { drill, session } from '../../../tests/fixtures/training';
import { NO_FILTERS, activeFilterCount, addTargets, clearedFilters, filterLibrary, fitsMinutes, normalizeLibraryFilters, sessionHasDrill, toggleView, withDrillAdded } from '../libraryActions';
import { drillShareText } from '../shareDrill';
import { stepCount } from '../DrillEditor';
import type { TrainingSession } from '../types';

const label = (x: string) => x;

describe('libraryActions: the library filters (r5 design 5)', () => {
  const own = [drill({ id: 'o1', name: 'Oma', isFavorite: true, durationMinutes: 8 }), drill({ id: 'o2', name: 'Toinen', durationMinutes: 25 })];
  const starters = [drill({ id: 's1', name: 'Perus', source: 'starter', durationMinutes: 15 })];

  it('no view chip shows both lists; Omat / Valmiit pick one; Suosikit holds the starred of both (fix C)', () => {
    expect(filterLibrary(own, starters, NO_FILTERS, '', label)).toMatchObject({ own: own, starters: starters });
    expect(filterLibrary(own, starters, { ...NO_FILTERS, views: ['own'] }, '', label).starters).toEqual([]);
    expect(filterLibrary(own, starters, { ...NO_FILTERS, views: ['starter'] }, '', label).own).toEqual([]);
    const fav = filterLibrary(own, starters, { ...NO_FILTERS, views: ['favorites'] }, '', label);
    expect(fav.own.map((d) => d.id)).toEqual(['o1']);
    expect(fav.starters).toEqual([]);
    // A starred starter drill (isFavorite set by the library from the training settings) is a favourite too.
    const starred = [...starters, drill({ id: 's2', name: 'Tähti', source: 'starter', isFavorite: true })];
    expect(filterLibrary(own, starred, { ...NO_FILTERS, views: ['favorites'] }, '', label).starters.map((d) => d.id)).toEqual(['s2']);
  });

  it('view chips add up: Omat + Suosikit = every own drill and the starred starter drills; all three = everything', () => {
    const starred = [...starters, drill({ id: 's2', name: 'Tähti', source: 'starter', isFavorite: true })];
    const both = filterLibrary(own, starred, { ...NO_FILTERS, views: ['own', 'favorites'] }, '', label);
    expect(both.own.map((d) => d.id)).toEqual(['o1', 'o2']);
    expect(both.starters.map((d) => d.id)).toEqual(['s2']);
    const all = filterLibrary(own, starred, { ...NO_FILTERS, views: ['own', 'favorites', 'starter'] }, '', label);
    expect(all.own).toHaveLength(2);
    expect(all.starters).toHaveLength(2);
  });

  it('toggles a view chip (a second tap lets go of it) and keeps the order Omat, Suosikit, Valmiit', () => {
    expect(toggleView([], 'starter')).toEqual(['starter']);
    expect(toggleView(['starter'], 'own')).toEqual(['own', 'starter']);
    expect(toggleView(['own', 'starter'], 'own')).toEqual(['starter']);
  });

  /** The old "Näytä" section (one source) becomes the view chips: nothing is lost on the way. */
  it('reads the old single "source" filter into the view chips', () => {
    expect(normalizeLibraryFilters({ source: 'all' })).toEqual(NO_FILTERS);
    expect(normalizeLibraryFilters({ source: 'own', age: '6-9' })).toEqual({ ...NO_FILTERS, views: ['own'], age: '6-9' });
    expect(normalizeLibraryFilters({ source: 'starter' }).views).toEqual(['starter']);
    expect(normalizeLibraryFilters({ source: 'favorites' }).views).toEqual(['favorites']);
    // Junk and unknown values fall back to nothing chosen; known views are kept in order, once.
    expect(normalizeLibraryFilters({ source: 'nope' } as never).views).toEqual([]);
    expect(normalizeLibraryFilters({ views: ['starter', 'own', 'own', 'x'] } as never).views).toEqual(['own', 'starter']);
    expect(normalizeLibraryFilters(null)).toEqual(NO_FILTERS);
  });

  it('the minutes buckets: up to 10, 11-20, over 20; a drill with no minutes fits none', () => {
    expect(fitsMinutes({ durationMinutes: 10 }, 'short')).toBe(true);
    expect(fitsMinutes({ durationMinutes: 0 }, 'short')).toBe(false);
    expect(fitsMinutes({ durationMinutes: 11 }, 'mid')).toBe(true);
    expect(fitsMinutes({ durationMinutes: 20 }, 'mid')).toBe(true);
    expect(fitsMinutes({ durationMinutes: 21 }, 'long')).toBe(true);
    const mid = filterLibrary(own, starters, { ...NO_FILTERS, minutes: 'mid' }, '', label);
    expect(mid.own).toEqual([]);
    expect(mid.starters.map((d) => d.id)).toEqual(['s1']);
  });

  it('counts the filters that are on (the search is not one)', () => {
    expect(activeFilterCount(NO_FILTERS)).toBe(0);
    // The view chips sit on the library's own row: they are not counted on the filter button.
    expect(activeFilterCount({ ...NO_FILTERS, views: ['own'], age: '6-9', players: 8, minutes: 'short', shelf: 'games', tag: 'passing' })).toBe(5);
  });
});

describe('libraryActions: "Lisää harjoitustapahtumaan"', () => {
  const blocks = (s: TrainingSession) => s.blocks.map((b) => (b.type === 'activity' ? b.drillId ?? b.phase : 'groups'));

  it('only planned sessions from today on, soonest first', () => {
    const list = [
      session({ id: 'late', date: '2026-12-20' }),
      session({ id: 'soon', date: '2026-12-12' }),
      session({ id: 'past', date: '2026-12-01' }),
      session({ id: 'done', date: '2026-12-13', status: 'done' }),
      session({ id: 'off', date: '2026-12-14', status: 'cancelled' }),
    ];
    expect(addTargets(list, '2026-12-11').map((s) => s.id)).toEqual(['soon', 'late']);
  });

  it('knows a session that already has the drill (a harjoite or a part of a groups block)', () => {
    expect(sessionHasDrill(session(), 'drill_1')).toBe(true);
    expect(sessionHasDrill(session(), 'nope')).toBe(false);
  });

  it('adds a copy before a closing cool-down, else at the end', () => {
    const base = session({
      blocks: [
        { id: 'w', type: 'activity', phase: 'warmup', minutes: 10, drillId: null },
        { id: 'c', type: 'activity', phase: 'cooldown', minutes: 5, drillId: null },
      ],
    });
    const added = withDrillAdded(base, drill({ id: 'new' }), '2026-12-11T10:00:00.000Z');
    expect(blocks(added)).toEqual(['warmup', 'new', 'cooldown']);
    expect(added.updatedAt).toBe('2026-12-11T10:00:00.000Z');
    expect(blocks(withDrillAdded(base, drill({ id: 'cd', category: 'cooldown' })))).toEqual(['warmup', 'cooldown', 'cd']);
    expect(base.blocks).toHaveLength(2);
  });
});

describe('the drill share text and the player stepper', () => {
  const label = (kind: string) => ({ goals: 'Painopisteet', technical: 'Tekninen sisältö', tactical: 'Taktinen sisältö' })[kind] ?? kind;

  it('name, facts, numbered points, instructions', () => {
    const text = drillShareText(drill({ coachingPoints: ['A', 'B'], description: 'Ohje.' }), ['12 min', '4–8 pel.'], label);
    expect(text).toBe('Rondo 4v1\n\n12 min · 4–8 pel.\n\nPainopisteet\n1. A\n2. B\n\nOhje.');
  });

  /** O10: Tekninen / Taktinen sisältö are lists of their own, each under its heading; an empty one is left out. */
  it('each filled list under its own heading, in order; empty lists left out', () => {
    const text = drillShareText(drill({ coachingPoints: [], technicalPoints: ['T1'], tacticalPoints: ['K1', 'K2'], description: '' }), [], label);
    expect(text).toBe('Rondo 4v1\n\nTekninen sisältö\n1. T1\n\nTaktinen sisältö\n1. K1\n2. K2');
  });

  it('stepCount: an open end starts at the other end or 4; below 1 opens it; capped', () => {
    expect(stepCount('', 1)).toBe('4');
    expect(stepCount('', 1, '7')).toBe('7');
    expect(stepCount('', -1)).toBe('');
    expect(stepCount('1', -1)).toBe('');
    expect(stepCount('5', 1)).toBe('6');
    expect(stepCount('99', 1)).toBe('99');
  });
});

describe('libraryActions: the sport filter (owner r18)', () => {
  const soccer = drill({ id: 's1', name: 'Rondo', gameType: 'soccer' });
  const futsal = drill({ id: 'f1', name: 'Futsal rondo', gameType: 'futsal' });

  it('"Kaikki" shows both; a sport shows only its drills, in view so not in the Suodata count (r19)', () => {
    const all = filterLibrary([soccer, futsal], [], NO_FILTERS, '', (x) => x);
    expect(all.own.map((d) => d.id)).toEqual(expect.arrayContaining(['s1', 'f1']));
    const onlyFutsal = { ...NO_FILTERS, sport: 'futsal' as const };
    expect(filterLibrary([soccer, futsal], [], onlyFutsal, '', (x) => x).own.map((d) => d.id)).toEqual(['f1']);
    expect(activeFilterCount(onlyFutsal)).toBe(0);
    expect(activeFilterCount({ ...onlyFutsal, age: '7-9' })).toBe(1);
    expect(activeFilterCount(NO_FILTERS)).toBe(0);
  });

  it('clearing the filters keeps what is in view on the library: the view chips and the sport (r19)', () => {
    const on = { ...NO_FILTERS, views: ['own' as const], sport: 'futsal' as const, age: '7-9', players: 8 };
    expect(clearedFilters(on)).toEqual({ ...NO_FILTERS, views: ['own'], sport: 'futsal' });
  });

  it('an older or broken stored filter reads as every sport', () => {
    expect(normalizeLibraryFilters({}).sport).toBe('all');
    expect(normalizeLibraryFilters({ sport: 'hockey' as never }).sport).toBe('all');
    expect(normalizeLibraryFilters({ sport: 'futsal' }).sport).toBe('futsal');
  });
});
