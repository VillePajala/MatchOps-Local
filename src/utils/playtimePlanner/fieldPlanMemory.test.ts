/**
 * What the match field remembers about its plan, per game, on this device.
 */
import { MAX_REMEMBERED_GAMES, readFieldPlanMemory, writeFieldPlanMemory } from './fieldPlanMemory';
import { NO_PROGRESS } from './planLayer';

const progress = { made: { a: 605 }, broughtOn: { b: 700 }, confirmed: { 900: 910 } };

describe('fieldPlanMemory', () => {
  beforeEach(() => localStorage.clear());

  it('remembers each game on its own', () => {
    writeFieldPlanMemory('g1', { hidden: true, progress });
    expect(readFieldPlanMemory('g1')).toEqual({ hidden: true, progress });
    expect(readFieldPlanMemory('g2')).toEqual({ hidden: false, progress: NO_PROGRESS });
    expect(readFieldPlanMemory(null)).toEqual({ hidden: false, progress: NO_PROGRESS });
  });

  it('keeps only the latest games', () => {
    for (let i = 0; i <= MAX_REMEMBERED_GAMES; i++) writeFieldPlanMemory(`g${i}`, { hidden: true, progress });
    expect(readFieldPlanMemory('g0').hidden).toBe(false);
    expect(readFieldPlanMemory(`g${MAX_REMEMBERED_GAMES}`).hidden).toBe(true);
  });

  /** @edge-case */
  it.each(['not json', '[]', '{"g1":7}', '{"g1":{"hidden":"yes","made":{"a":"x"},"confirmed":[1]}}'])(
    'reads damaged storage as nothing remembered: %s',
    (raw) => {
      localStorage.setItem('matchops_field_plan', raw);
      expect(readFieldPlanMemory('g1')).toEqual({ hidden: false, progress: NO_PROGRESS });
    },
  );
});
