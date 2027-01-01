import { PRESETS_BY_SIZE } from '@/config/formationPresets';
import { planWithAbsences } from '@/services/attendance';
import { changePlanKeepers } from '@/services/nextGamePair';
import { evenOutOffer } from './evenOut';
import { gameKeepers } from './lineup';
import { planSpread, spreadGapSeconds, subMoments } from './spread';
import { suggestAroundLineup, suggestFairShareLineup } from './suggest';
import { makeSub } from './subs';
import type { PlanGame, PlaytimePlan } from './types';

const onePlan = (size: '5v5' | '8v8' | '11v11', players: number, periodMinutes: number): PlaytimePlan => {
  const game = {
    id: 'g1',
    label: 'G1',
    formationId: PRESETS_BY_SIZE[size][0].id,
    numberOfPeriods: 2,
    periodMinutes,
    startingSlots: [],
    subs: [],
    included: true,
  } as unknown as PlanGame;
  return suggestFairShareLineup({
    id: 'p1',
    name: 'P',
    players: Array.from({ length: players }, (_, i) => ({ id: `p${i}`, name: `P${i}` })),
    games: [game],
    createdAt: '',
    updatedAt: '',
  } as unknown as PlaytimePlan);
};
const gap = (plan: PlaytimePlan) => spreadGapSeconds(planSpread(plan));
const starters = (plan: PlaytimePlan) => Object.fromEntries(plan.games[0].startingSlots.map((s) => [s.slotId, s.playerId]));
const everybodyPlays = (plan: PlaytimePlan) => (planSpread(plan).outfield?.minSeconds ?? 1) > 0;

/** The coach swaps two starters and one of them falls ill. */
const disturbed = (plan: PlaytimePlan): PlaytimePlan => {
  const [, a, b] = plan.games[0].startingSlots;
  const swapped: PlaytimePlan = {
    ...plan,
    games: [{
      ...plan.games[0],
      startingSlots: plan.games[0].startingSlots.map((s) =>
        s.slotId === a.slotId ? { ...s, playerId: b.playerId } : s.slotId === b.slotId ? { ...s, playerId: a.playerId } : s),
    }],
  };
  return planWithAbsences(swapped, 'g1', [a.playerId!]);
};

/**
 * "Tasaa peliajat": the minutes are made even again and the coach's line-up stays.
 * @critical
 */
describe('suggestAroundLineup', () => {
  it.each([
    ['5v5', 8, 20], ['5v5', 10, 20], ['5v5', 11, 15],
    ['8v8', 11, 30], ['8v8', 14, 30], ['8v8', 16, 25],
    ['11v11', 15, 35], ['11v11', 18, 40],
  ] as const)('%s with %i players, 2 x %i: same starters in the same places, as even as a new suggestion', (size, players, minutes) => {
    const before = disturbed(onePlan(size, players, minutes));
    for (const rotation of ['even', 'halfTime'] as const) {
      const after = suggestAroundLineup({ ...before, rotation });
      const fresh = suggestFairShareLineup({ ...before, rotation, games: [{ ...before.games[0], suggestedKeepers: [] }] });
      expect(starters(after)).toEqual(starters(before));
      expect(gameKeepers(after.games[0])).toEqual(gameKeepers(before.games[0]));
      expect(gap(after)).toBe(gap(fresh));
      expect(subMoments(after.games[0])).toEqual(subMoments(fresh.games[0]));
      expect(everybodyPlays(after)).toBe(true);
      expect(after.rotation).toBe(rotation);
    }
  });

  it('puts nobody in two places at once', () => {
    const after = suggestAroundLineup(disturbed(onePlan('8v8', 14, 30)));
    const game = after.games[0];
    for (const time of [0, ...subMoments(game)]) {
      const on = game.startingSlots.map(({ slotId, playerId }) => {
        const last = game.subs.filter((s) => s.slotId === slotId && s.timeSeconds <= time).sort((a, b) => b.timeSeconds - a.timeSeconds)[0];
        return last ? last.inPlayerId : playerId;
      });
      expect(new Set(on).size).toBe(on.length);
      expect(on).not.toContain(null);
    }
  });

  it('keeps the goalkeeper change at half time', () => {
    const plan = onePlan('5v5', 10, 20);
    const keeper = gameKeepers(plan.games[0])[0];
    const second = plan.players.find((p) => !Object.values(starters(plan)).includes(p.id))!.id;
    const twoKeepers: PlaytimePlan = {
      ...plan,
      games: [{ ...plan.games[0], suggestedKeepers: [], subs: [makeSub('gk', second, 20 * 60)] }],
    };
    const after = suggestAroundLineup(twoKeepers);
    expect(gameKeepers(after.games[0])).toEqual([keeper, second]);
    expect(everybodyPlays(after)).toBe(true);
  });

  /** The evening out is offered with "only the substitutions change": with two keepers it moved a starter. */
  it.each([['5v5', 8, 15], ['5v5', 10, 20], ['8v8', 12, 25], ['11v11', 15, 30]] as const)(
    '%s with %i players, 2 x %i: with two goalkeepers and somebody away, every offer keeps all starters',
    (size, players, minutes) => {
      const base = onePlan(size, players, minutes);
      let offers = 0;
      for (let second = 1; second < players; second++) {
        const plan = changePlanKeepers(base, 'g1', ['p0', `p${second}`]);
        for (let away = 1; away < players; away++) {
          if (away === second) continue;
          const now = planWithAbsences(plan, 'g1', [`p${away}`]);
          const around = suggestAroundLineup(now);
          expect(starters(around)).toEqual(starters(now));
          expect(gameKeepers(around.games[0])).toEqual(gameKeepers(now.games[0]));
          if (evenOutOffer(now)) offers += 1;
        }
      }
      expect(offers).toBeGreaterThan(0);
    },
  );

  it('an empty goal or a third keeper: evening out is not offered, as it would change the line-up', () => {
    const plan = onePlan('5v5', 10, 20);
    const game = plan.games[0];
    const noKeeper = { ...plan, games: [{ ...game, subs: [], startingSlots: game.startingSlots.map((s) => (s.slotId === 'gk' ? { ...s, playerId: null } : s)) }] };
    expect(evenOutOffer(noKeeper)).toBeNull();
    const bench = plan.players.map((p) => p.id).filter((id) => !Object.values(starters(plan)).includes(id));
    const three = { ...plan, games: [{ ...game, subs: [makeSub('gk', bench[0], 10 * 60), makeSub('gk', bench[1], 30 * 60)] }] };
    expect(evenOutOffer(three)).toBeNull();
    // The same plan with its one keeper is offered.
    expect(evenOutOffer({ ...plan, games: [{ ...game, subs: [] }] })).not.toBeNull();
  });

  it('makes a plain suggestion when there is no line-up to keep', () => {
    const plan = onePlan('5v5', 9, 20);
    const empty: PlaytimePlan = { ...plan, games: [{ ...plan.games[0], startingSlots: [], subs: [] }] };
    expect(everybodyPlays(suggestAroundLineup(empty))).toBe(true);
  });
});
