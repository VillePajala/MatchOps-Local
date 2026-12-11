import { drill, session } from '../../../tests/fixtures/training';
import { NO_FILTERS, activeFilterCount, addTargets, filterLibrary, fitsMinutes, sessionHasDrill, withDrillAdded } from '../libraryActions';
import { drillShareText } from '../shareDrill';
import { stepCount } from '../DrillEditor';
import type { TrainingSession } from '../types';

const label = (x: string) => x;

describe('libraryActions: the library filters (r5 design 5)', () => {
  const own = [drill({ id: 'o1', name: 'Oma', isFavorite: true, durationMinutes: 8 }), drill({ id: 'o2', name: 'Toinen', durationMinutes: 25 })];
  const starters = [drill({ id: 's1', name: 'Perus', source: 'starter', durationMinutes: 15 })];

  it('all shows both lists; own / starter pick one; favourites holds the starred of both (fix C)', () => {
    expect(filterLibrary(own, starters, NO_FILTERS, '', label)).toMatchObject({ own: own, starters: starters });
    expect(filterLibrary(own, starters, { ...NO_FILTERS, source: 'own' }, '', label).starters).toEqual([]);
    expect(filterLibrary(own, starters, { ...NO_FILTERS, source: 'starter' }, '', label).own).toEqual([]);
    const fav = filterLibrary(own, starters, { ...NO_FILTERS, source: 'favorites' }, '', label);
    expect(fav.own.map((d) => d.id)).toEqual(['o1']);
    expect(fav.starters).toEqual([]);
    // A starred starter drill (isFavorite set by the library from the training settings) is a favourite too.
    const starred = [...starters, drill({ id: 's2', name: 'Tähti', source: 'starter', isFavorite: true })];
    expect(filterLibrary(own, starred, { ...NO_FILTERS, source: 'favorites' }, '', label).starters.map((d) => d.id)).toEqual(['s2']);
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
    expect(activeFilterCount({ ...NO_FILTERS, source: 'own', age: '6-9', players: 8, minutes: 'short', shelf: 'games', tag: 'passing' })).toBe(6);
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
  it('name, facts, numbered points, instructions', () => {
    const text = drillShareText(drill({ coachingPoints: ['A', 'B'], description: 'Ohje.' }), ['12 min', '4–8 pel.'], 'Painopisteet');
    expect(text).toBe('Rondo 4v1\n\n12 min · 4–8 pel.\n\nPainopisteet\n1. A\n2. B\n\nOhje.');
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
