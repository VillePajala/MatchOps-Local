import { PRESETS_BY_SIZE } from '@/config/formationPresets';
import { fillOrder } from './fillOrder';
import { autoFillPlacements } from './lineup';
import type { PlanGame, PlaytimePlan } from './types';

const game = (id: string, included = true) => ({
  id,
  label: id,
  formationId: PRESETS_BY_SIZE['5v5'][0].id,
  numberOfPeriods: 2,
  periodMinutes: 20,
  startingSlots: [],
  subs: [],
  included,
}) as unknown as PlanGame;

const plan = (games: PlanGame[]): PlaytimePlan => ({
  id: 'p', name: 'P', createdAt: '', updatedAt: '',
  players: Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, name: `P${i}` })),
  games,
} as unknown as PlaytimePlan);

/** What the button does: every open position of the game filled. */
const fill = (p: PlaytimePlan, gameId: string): PlaytimePlan => ({
  ...p,
  games: p.games.map((g) =>
    g.id === gameId ? { ...g, startingSlots: autoFillPlacements(g, fillOrder(p, gameId)) } : g),
});
const starters = (p: PlaytimePlan, i: number) => p.games[i].startingSlots.map((s) => s.playerId).sort();

/** It used to start the same five in every match of a tournament. @critical */
describe('fillOrder', () => {
  it('filling match after match gives everybody the same number of starts', () => {
    const filled = ['a', 'b', 'c', 'd'].reduce(fill, plan([game('a'), game('b'), game('c'), game('d')]));
    expect(starters(filled, 0)).toEqual(['p0', 'p1', 'p2', 'p3', 'p4']);
    expect(starters(filled, 1)).toEqual(['p5', 'p6', 'p7', 'p8', 'p9']);
    const starts = filled.players.map((pl) => filled.games.filter((g) => g.startingSlots.some((s) => s.playerId === pl.id)).length);
    expect(new Set(starts)).toEqual(new Set([2]));
  });

  it('keeps roster order in a plan of one match, and leaves out matches that do not count', () => {
    const one = plan([game('a')]);
    expect(fillOrder(one, 'a')).toEqual(one.players.map((p) => p.id));
    const withExcluded = fill(plan([game('a', false), game('b')]), 'a');
    expect(fillOrder(withExcluded, 'b')).toEqual(one.players.map((p) => p.id));
  });
});
