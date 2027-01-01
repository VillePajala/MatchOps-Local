import { suggestFairShareLineup } from './suggest';
import { gameKeepers, noteKeeperPick } from './lineup';
import { isEvenEnough } from './evenRotation';
import { planSpread, spreadGapSeconds, subMoments } from './spread';
import { swapPlayersInGame } from './swap';
import { computePlanMinutes } from './minutes';
import { toEnginePlan } from './adapter';
import type { PlaytimePlan, PlanGame } from './types';
import { getGameSlots } from './lineup';
import { getPositionLabelForFormationPosition, getRunningIntensity } from '@/utils/positionLabels';

// 5v5-2-2: GK + 4 outfield = 5 slots.
const game = (id: string, over: Partial<PlanGame> = {}): PlanGame => ({
  id,
  label: id,
  formationId: '5v5-2-2',
  numberOfPeriods: 2,
  periodMinutes: 12,
  included: true,
  startingSlots: [],
  subs: [],
  ...over,
});

const plan = (games: PlanGame[], playerCount = 8): PlaytimePlan => ({
  id: 'p',
  name: 'Plan',
  version: 1,
  createdAt: 'x',
  updatedAt: 'x',
  players: Array.from({ length: playerCount }, (_, i) => ({ id: `p${i}`, name: `Player ${i}` })),
  games,
});

/** The quiet style ("Vain tauolla"): one round of changes, more only when the bench needs them. */
const quiet = (p: PlaytimePlan): PlaytimePlan => ({ ...p, rotation: 'halfTime' });

describe('suggestFairShareLineup', () => {
  it('half time only: fills every slot and pairs every bench player as a half-time sub', () => {
    const result = suggestFairShareLineup(quiet(plan([game('g1')])));
    const g = result.games[0];
    // 5 slots filled, 3 bench players (8 - 5) all come on at half-time (12').
    expect(g.startingSlots).toHaveLength(5);
    expect(g.startingSlots.every((a) => a.playerId !== null)).toBe(true);
    expect(g.subs).toHaveLength(3);
    expect(g.subs.every((s) => s.timeSeconds === 12 * 60)).toBe(true);
    // No duplicate players anywhere in the game.
    const ids = [...g.startingSlots.map((a) => a.playerId), ...g.subs.map((s) => s.inPlayerId)];
    expect(new Set(ids).size).toBe(ids.length);
  });

  /**
   * @critical - the owner's own formation and the order they coach to. The
   * running-load table ranks the striker top, and the test above is right to
   * assert that for a formation with no wide midfielders - but where RM and LM
   * exist they come first, because wide mids cover the most ground repeatedly
   * where a striker's work is intermittent.
   */
  it('relieves RM, then LM, then ST when the formation has wide midfielders', () => {
    const labelBySlot = new Map(
      getGameSlots('8v8-2-1-2-1-1').map((s) => [
        s.slotId,
        s.isGoalie ? 'GK' : getPositionLabelForFormationPosition(s.relX, s.relY).label,
      ]),
    );

    // 11 players against 8 slots leaves a bench of 3 - enough to see all three.
    const three = suggestFairShareLineup(
      quiet(plan([game('g1', { formationId: '8v8-2-1-2-1-1' })], 11)),
    ).games[0];
    expect(three.subs.map((s) => labelBySlot.get(s.slotId))).toEqual(['RM', 'LM', 'ST']);

    // Two subs must take the first two, not the striker.
    const two = suggestFairShareLineup(
      quiet(plan([game('g2', { formationId: '8v8-2-1-2-1-1' })], 10)),
    ).games[0];
    expect(two.subs.map((s) => labelBySlot.get(s.slotId))).toEqual(['RM', 'LM']);
  });

  it('targets the HIGHEST-running positions for subs (wingers/striker first)', () => {
    // 8v8-3-3-1 (GK + 3 def + 3 mid + 1 att) with 2 bench players: the two
    // half-time changes must land on the two highest-running outfield slots -
    // never on the defence while attack/midfield roles exist.
    const result = suggestFairShareLineup(quiet(plan([game('g1', { formationId: '8v8-3-3-1' })], 10)));
    const g = result.games[0];
    const intensityBySlot = new Map(
      getGameSlots('8v8-3-3-1').map((s) => [
        s.slotId,
        s.isGoalie ? -1 : getRunningIntensity(getPositionLabelForFormationPosition(s.relX, s.relY).label),
      ]),
    );
    expect(g.subs).toHaveLength(2);
    const subbed = g.subs.map((s) => intensityBySlot.get(s.slotId) ?? -99).sort((a, b) => b - a);
    const notSubbed = getGameSlots('8v8-3-3-1')
      .filter((s) => !s.isGoalie && !g.subs.some((sub) => sub.slotId === s.slotId))
      .map((s) => intensityBySlot.get(s.slotId) ?? -99);
    // Every subbed slot runs at least as much as every non-subbed one.
    expect(Math.min(...subbed)).toBeGreaterThanOrEqual(Math.max(...notSubbed));
    // And the single attack-zone slot (the striker) is always among them.
    expect(Math.max(...subbed)).toBe(5);
  });

  it('gives the least-played starters the LOW-running slots (they stay the full game)', () => {
    // First game from a cold accumulator: roster order breaks ties, so p1
    // (least-played after GK p0) must land in the lowest-running slot.
    const result = suggestFairShareLineup(quiet(plan([game('g1', { formationId: '8v8-3-3-1' })], 10)));
    const g = result.games[0];
    const intensityBySlot = new Map(
      getGameSlots('8v8-3-3-1').map((s) => [
        s.slotId,
        s.isGoalie ? -1 : getRunningIntensity(getPositionLabelForFormationPosition(s.relX, s.relY).label),
      ]),
    );
    const outfield = g.startingSlots.filter((a) => !getGameSlots('8v8-3-3-1').find((s) => s.slotId === a.slotId)?.isGoalie);
    const lowest = outfield.reduce((min, a) =>
      (intensityBySlot.get(a.slotId) ?? 99) < (intensityBySlot.get(min.slotId) ?? 99) ? a : min,
    );
    expect(lowest.playerId).toBe('p1');
  });

  it('never subs the goalkeeper', () => {
    const result = suggestFairShareLineup(plan([game('g1'), game('g2'), game('g3')]));
    for (const g of result.games) {
      const gkSlotId = 'gk';
      expect(g.subs.some((s) => s.slotId === gkSlotId)).toBe(false);
      expect(g.startingSlots.find((a) => a.slotId === gkSlotId)?.playerId).toBeTruthy();
    }
  });

  it('rotates goal duty across games (the accumulator pushes the keeper down)', () => {
    const result = suggestFairShareLineup(plan([game('g1'), game('g2'), game('g3')]));
    const keepers = result.games.map(
      (g) => g.startingSlots.find((a) => a.slotId === 'gk')!.playerId,
    );
    expect(new Set(keepers).size).toBeGreaterThan(1);
  });

  it('produces a near-fair spread across a whole tournament', () => {
    // 5 games × 24 min × 5 on field = 600 player-minutes over 8 kids = 75' fair share.
    const result = suggestFairShareLineup(
      plan([game('g1'), game('g2'), game('g3'), game('g4'), game('g5')]),
    );
    const m = computePlanMinutes(toEnginePlan(result));
    const totals = m.players.map((p) => Math.round(p.totalSeconds / 60));
    const spread = Math.max(...totals) - Math.min(...totals);
    // Greedy half-time-granularity rotation: everyone within one half (12') of
    // each other.
    expect(spread).toBeLessThanOrEqual(12);
    expect(totals.every((t) => t > 0)).toBe(true);
  });

  it('leaves excluded games untouched and is deterministic', () => {
    const keep = game('g2', {
      included: false,
      startingSlots: [{ slotId: 'gk', playerId: 'p7' }],
      subs: [],
    });
    const input = plan([game('g1'), keep]);
    const a = suggestFairShareLineup(input);
    const b = suggestFairShareLineup(input);
    expect(a.games[1]).toBe(keep); // same reference: untouched
    // Determinism: identical output for identical input (ignoring generated sub ids).
    const strip = (p: PlaytimePlan) =>
      JSON.stringify(p.games.map((g) => ({ s: g.startingSlots, subs: g.subs.map(({ slotId, timeSeconds, inPlayerId }) => ({ slotId, timeSeconds, inPlayerId })) })));
    expect(strip(a)).toBe(strip(b));
  });

  it('returns the SAME reference when nothing is included (no phantom edit)', () => {
    const allExcluded = plan([game('g1', { included: false })]);
    expect(suggestFairShareLineup(allExcluded)).toBe(allExcluded);
    const noPlayers = plan([game('g1')], 0);
    expect(suggestFairShareLineup(noPlayers)).toBe(noPlayers);
  });

  it('handles a roster smaller than the formation (empty slots, no subs)', () => {
    const result = suggestFairShareLineup(plan([game('g1')], 3));
    const g = result.games[0];
    expect(g.startingSlots.filter((a) => a.playerId !== null)).toHaveLength(3);
    expect(g.subs).toHaveLength(0);
  });
});

describe('suggestFairShareLineup with absences', () => {
  it('never places or subs an absent player in that game', () => {
    const input = plan([
      game('g1', { absentIds: ['p0', 'p1'] }),
      game('g2'),
    ]);
    const result = suggestFairShareLineup(input);
    const g1 = result.games[0];
    const used = new Set([
      ...g1.startingSlots.map((a) => a.playerId),
      ...g1.subs.map((s) => s.inPlayerId),
    ]);
    expect(used.has('p0')).toBe(false);
    expect(used.has('p1')).toBe(false);
    // In game 2 they are back in the pool - and being least-played, they start.
    const g2 = result.games[1];
    const g2Starters = new Set(g2.startingSlots.map((a) => a.playerId));
    expect(g2Starters.has('p0') || g2.subs.some((s) => s.inPlayerId === 'p0')).toBe(true);
  });
});

describe('half time only, with a bench bigger than one round of subs', () => {
  /** Planned seconds per player for a one-game plan. */
  const minutesOf = (p: PlaytimePlan): Map<string, number> =>
    new Map(computePlanMinutes(toEnginePlan(p)).players.map((x) => [x.playerId, x.totalSeconds]));
  const gkSlotIdOf = (formationId: string) => getGameSlots(formationId).find((s) => s.isGoalie)!.slotId;
  const subTimes = (g: PlanGame) => [...new Set(g.subs.map((s) => s.timeSeconds))].sort((a, b) => a - b);

  const cases = [
    { name: '10 in 5v5', formationId: '5v5-2-2', players: 10, k: 2 },
    { name: '12 in 5v5', formationId: '5v5-2-2', players: 12, k: 2 },
    { name: '14 in 5v5', formationId: '5v5-2-2', players: 14, k: 3 },
    { name: '16 in 8v8', formationId: '8v8-2-1-2-1-1', players: 16, k: 2 },
  ];

  /**
   * @critical - owner rule: in junior games every selected player plays, also
   * when the bench is bigger than one round of subs.
   */
  it.each(cases)('$name: every player gets time, GK stays, at most k sub moments incl. half time', ({ formationId, players, k }) => {
    const result = suggestFairShareLineup(
      quiet(plan([game('g1', { formationId, numberOfPeriods: 2, periodMinutes: 25 })], players)),
    );
    const g = result.games[0];
    const mins = minutesOf(result);
    expect(mins.size).toBe(players);
    expect([...mins.values()].every((s) => s > 0)).toBe(true);
    expect(g.subs.some((s) => s.slotId === gkSlotIdOf(formationId))).toBe(false);
    const times = subTimes(g);
    expect(times.length).toBeLessThanOrEqual(k);
    expect(times).toContain(25 * 60);
    // Every bench player comes on exactly once.
    const ins = g.subs.map((s) => s.inPlayerId);
    expect(new Set(ins).size).toBe(ins.length);
    expect(ins).toHaveLength(players - getGameSlots(formationId).length);
  });

  /**
   * @critical - the onboarding plan's acceptance case: 16 players, 8v8,
   * 2 x 25. Sub moments rounded to the clock: 10:00 and half time; every
   * outfield player 10:00-25:00.
   */
  it('16 in 8v8: subs at 10:00 and 25:00, outfield minutes 10:00 to 25:00', () => {
    const formationId = '8v8-2-1-2-1-1';
    const result = suggestFairShareLineup(
      quiet(plan([game('g1', { formationId, numberOfPeriods: 2, periodMinutes: 25 })], 16)),
    );
    const g = result.games[0];
    expect(subTimes(g)).toEqual([600, 1500]);
    const gk = g.startingSlots.find((a) => a.slotId === gkSlotIdOf(formationId))!.playerId!;
    const mins = minutesOf(result);
    expect(mins.get(gk)).toBe(50 * 60);
    for (const [id, s] of mins) {
      if (id === gk) continue;
      expect(s).toBeGreaterThanOrEqual(600);
      expect(s).toBeLessThanOrEqual(1500);
    }
  });

  /**
   * Owner rule: suggested sub moments are coach-friendly clock times - whole
   * minutes, on the 5-minute grid when it fits, half time always included in a
   * two-period game, ties away from the middle of the game.
   */
  it.each([
    { name: '2 x 20, k = 3', numberOfPeriods: 2, periodMinutes: 20, players: 14, expected: [600, 1200, 1800] },
    { name: '2 x 20, k = 2', numberOfPeriods: 2, periodMinutes: 20, players: 12, expected: [600, 1200] },
    { name: '2 x 25, k = 3 (symmetric tie)', numberOfPeriods: 2, periodMinutes: 25, players: 14, expected: [600, 1500, 2400] },
    { name: '1 x 25, k = 2', numberOfPeriods: 1, periodMinutes: 25, players: 12, expected: [600, 900] },
    // 5-minute grid would skew the windows (5/15/25): whole minutes instead.
    { name: '2 x 15, k = 3', numberOfPeriods: 2, periodMinutes: 15, players: 14, expected: [420, 900, 1380] },
    { name: '2 x 8, k = 3', numberOfPeriods: 2, periodMinutes: 8, players: 14, expected: [240, 480, 720] },
    // Period breaks stay put in a three-period game.
    { name: '3 x 12, k = 2', numberOfPeriods: 3, periodMinutes: 12, players: 12, expected: [720, 1440] },
  ])('round sub moments: $name', ({ numberOfPeriods, periodMinutes, players, expected }) => {
    const result = suggestFairShareLineup(quiet(plan([game('g1', { numberOfPeriods, periodMinutes })], players)));
    expect(subTimes(result.games[0])).toEqual(expected);
    expect([...minutesOf(result).values()].every((s) => s > 0)).toBe(true);
  });

  /** @edge-case - every realistic game length gives whole-minute moments incl. half time. */
  it('every realistic game length gives whole-minute moments, half time included', () => {
    for (const numberOfPeriods of [1, 2, 3]) {
      for (let periodMinutes = 4; periodMinutes <= 45; periodMinutes++) {
        for (const [players, style] of [10, 12, 14, 17].flatMap((n) => [[n, quiet], [n, (p: PlaytimePlan) => p]] as const)) {
          const result = suggestFairShareLineup(style(plan([game('g1', { numberOfPeriods, periodMinutes })], players)));
          const times = subTimes(result.games[0]);
          const total = numberOfPeriods * periodMinutes * 60;
          expect(times.every((t) => t % 60 === 0 && t > 0 && t < total)).toBe(true);
          if (numberOfPeriods === 2) expect(times).toContain(periodMinutes * 60);
          expect([...minutesOf(result).values()].every((s) => s > 0)).toBe(true);
        }
      }
    }
  });

  it('14 in 8v8 still fits one round: all subs at half time, as before', () => {
    const result = suggestFairShareLineup(
      quiet(plan([game('g1', { formationId: '8v8-2-1-2-1-1', numberOfPeriods: 2, periodMinutes: 25 })], 14)),
    );
    expect(subTimes(result.games[0])).toEqual([1500]);
    expect(result.games[0].subs).toHaveLength(6);
  });

  it('spreads moments evenly in a one-period game', () => {
    // 1 x 30, 12 in 5v5: bench 7 over 4 outfield slots -> k = 2 -> 10:00 and 20:00.
    const result = suggestFairShareLineup(
      quiet(plan([game('g1', { numberOfPeriods: 1, periodMinutes: 30 })], 12)),
    );
    expect(subTimes(result.games[0])).toEqual([600, 1200]);
    expect([...minutesOf(result).values()].every((s) => s > 0)).toBe(true);
  });

  it('absentees still get nothing; everyone attending plays', () => {
    const result = suggestFairShareLineup(
      plan([game('g1', { numberOfPeriods: 2, periodMinutes: 20, absentIds: ['p0', 'p1'] })], 14),
    );
    const g = result.games[0];
    const used = new Set([...g.startingSlots.map((a) => a.playerId), ...g.subs.map((s) => s.inPlayerId)]);
    expect(used.has('p0') || used.has('p1')).toBe(false);
    const mins = minutesOf(result);
    for (let i = 2; i < 14; i++) expect(mins.get(`p${i}`)).toBeGreaterThan(0);
  });

  it('balances a multi-game plan using the real minutes of each game', () => {
    // 3 games x 2 x 20 in 5v5 with 12 players: everyone plays every game and the
    // plan-wide spread stays within one 10-minute window.
    const games = ['g1', 'g2', 'g3'].map((id) => game(id, { numberOfPeriods: 2, periodMinutes: 20 }));
    const result = suggestFairShareLineup(plan(games, 12));
    const m = computePlanMinutes(toEnginePlan(result));
    for (const p of m.players) expect(p.perGameSeconds.every((s) => s > 0)).toBe(true);
    const totals = m.players.map((p) => p.totalSeconds);
    const outfield = totals.sort((a, b) => a - b).slice(0, -3); // drop the three keepers' full games
    expect(Math.max(...outfield) - Math.min(...outfield)).toBeLessThanOrEqual(20 * 60);
  });

  /** @edge-case - three periods: two sub moments land on the period breaks. */
  it('3 periods: the sub moments fall on the period breaks', () => {
    const result = suggestFairShareLineup(
      plan([game('g1', { numberOfPeriods: 3, periodMinutes: 15 })], 12),
    );
    expect(subTimes(result.games[0])).toEqual([15 * 60, 30 * 60]);
    expect([...minutesOf(result).values()].every((s) => s > 0)).toBe(true);
  });

  /** @edge-case - the shortest real game still fits every sub moment. */
  it('2 x 1 min with 16 in 8v8: nobody is left on zero', () => {
    const result = suggestFairShareLineup(
      plan([game('g1', { formationId: '8v8-2-1-2-1-1', numberOfPeriods: 2, periodMinutes: 1 })], 16),
    );
    expect(subTimes(result.games[0])).toEqual([30, 60]);
    expect([...minutesOf(result).values()].every((s) => s > 0)).toBe(true);
  });
});

/**
 * The default style: as even as it can be with few stops (owner, 2027-01-01).
 * @critical
 */
describe('even playing times', () => {
  const suggest = (formationId: string, players: number, periodMinutes: number, games = 1, numberOfPeriods = 2) =>
    suggestFairShareLineup(
      plan(Array.from({ length: games }, (_, i) => game(`g${i}`, { formationId, numberOfPeriods, periodMinutes })), players),
    );
  const moments = (g: PlanGame) => subMoments(g).map((t) => t / 60);
  /** Outfield minutes as "how many players x how many minutes". */
  const shared = (p: PlaytimePlan) => {
    const keepers = new Set(planSpread(p).fullTimeKeepers.map((k) => k.playerId));
    const out: Record<number, number> = {};
    computePlanMinutes(toEnginePlan(p)).players.forEach((x) => {
      if (!keepers.has(x.playerId)) out[x.totalSeconds / 60] = (out[x.totalSeconds / 60] ?? 0) + 1;
    });
    return out;
  };

  it.each([
    // The three teams the test coaches complained about.
    { formationId: '5v5-2-2', players: 10, half: 20, at: [10, 20, 25], minutes: { 15: 4, 20: 5 }, subs: 6 },
    { formationId: '8v8-3-3-1', players: 12, half: 25, at: [15, 25, 35], minutes: { 25: 2, 30: 3, 35: 6 }, subs: 7 },
    { formationId: '8v8-3-3-1', players: 14, half: 30, at: [20, 30, 40], minutes: { 30: 10, 40: 3 }, subs: 7 },
    // Two moments are enough: no third.
    { formationId: '5v5-2-2', players: 8, half: 20, at: [10, 20], minutes: { 20: 5, 30: 2 }, subs: 4 },
    // Half time alone is even: nothing is added.
    { formationId: '5v5-2-2', players: 9, half: 20, at: [20], minutes: { 20: 8 }, subs: 4 },
    // Once it is even enough, fewer substitutions win over a smaller gap (15 would give 50 and 55).
    { formationId: '11v11-4-3-3', players: 16, half: 40, at: [20, 40, 50], minutes: { 50: 10, 60: 5 }, subs: 11 },
    // Ten minutes is out of reach with three moments: the smallest gap there is.
    { formationId: '8v8-3-3-1', players: 10, half: 30, at: [15, 30, 45], minutes: { 45: 8, 60: 1 }, subs: 6 },
  ])('$players players, $formationId, 2 x $half', ({ formationId, players, half, at, minutes, subs }) => {
    const result = suggest(formationId, players, half);
    expect(moments(result.games[0])).toEqual(at);
    expect(shared(result)).toEqual(minutes);
    expect(result.games[0].subs).toHaveLength(subs);
    expect(result.rotation).toBe('even');
  });

  it('a tournament day that evens out by itself gets no extra stops', () => {
    const day = suggest('5v5-2-2', 9, 15, 4, 1);
    expect(day.games.map((g) => subMoments(g))).toEqual([[450], [450], [450], [450]]);
    expect(spreadGapSeconds(planSpread(day))).toBeLessThanOrEqual(10 * 60);
    const quietDay = suggestFairShareLineup(quiet(day));
    expect(quietDay.games.map((g) => g.subs.length)).toEqual(day.games.map((g) => g.subs.length));
  });

  it('a day that stays uneven gets a stop only in the games where it helps', () => {
    // 2 games x 2 x 30, 8v8, 12 players: one round each leaves 30 minutes between the ends.
    const quietDay = suggestFairShareLineup(quiet(suggest('8v8-3-3-1', 10, 30, 2)));
    const day = suggest('8v8-3-3-1', 10, 30, 2);
    const stops = (p: PlaytimePlan) => p.games.reduce((n, g) => n + subMoments(g).length, 0);
    expect(spreadGapSeconds(planSpread(quietDay))).toBe(30 * 60);
    expect(spreadGapSeconds(planSpread(day))).toBeLessThan(30 * 60);
    expect(stops(day)).toBeLessThan(6);
  });

  it('the positions to relieve first change most, and a player who stays on keeps the position', () => {
    const labels = new Map(
      getGameSlots('8v8-2-1-2-1-1').map((s) => [s.slotId, getPositionLabelForFormationPosition(s.relX, s.relY).label]),
    );
    const g = suggest('8v8-2-1-2-1-1', 14, 30).games[0];
    const changes = (label: string) => g.subs.filter((s) => labels.get(s.slotId) === label).length;
    expect(changes('RM')).toBe(Math.max(...[...labels.values()].map(changes)));
    expect(changes('RM')).toBeGreaterThanOrEqual(changes('LM'));
    expect(changes('LM')).toBeGreaterThanOrEqual(changes('ST'));
    const last = new Map(g.startingSlots.map((s) => [s.slotId, s.playerId]));
    [...g.subs].sort((a, b) => a.timeSeconds - b.timeSeconds).forEach((s) => {
      expect([...last.values()]).not.toContain(s.inPlayerId); // comes from the bench, not from another position
      last.set(s.slotId, s.inPlayerId);
    });
  });

  it('gives the longest turns to those who have played least so far', () => {
    const two = suggest('8v8-3-3-1', 12, 25, 2);
    const first = computePlanMinutes(toEnginePlan({ ...two, games: [two.games[0]] })).players;
    const second = computePlanMinutes(toEnginePlan({ ...two, games: [two.games[1]] })).players;
    const least = first.reduce((a, b) => (b.totalSeconds < a.totalSeconds ? b : a)).playerId;
    const keeper = two.games[1].startingSlots.find((s) => s.slotId === 'gk')!.playerId;
    expect(second.find((p) => p.playerId === least)!.totalSeconds).toBeGreaterThan(25 * 60 - 1);
    expect(first.find((p) => p.playerId === keeper)!.totalSeconds).toBeLessThan(50 * 60);
  });
});

/**
 * Several matches: each match's keeper plays a whole match, so the day is even
 * only when they play less outfield in the other matches.
 * @critical
 */
describe('a day of several matches', () => {
  const dayOf = (matches: number, over: Partial<PlanGame> = {}, players = 14) =>
    plan(
      Array.from({ length: matches }, (_, i) => game(`g${i}`, { formationId: '8v8-3-3-1', periodMinutes: 30, ...over })),
      players,
    );
  const range = (p: PlaytimePlan) => {
    const { outfield } = planSpread(p, 'fullAttendance');
    return outfield!;
  };

  it.each([2, 3])('%i matches, 14 players, 8v8, 2 x 30: 30 minutes apart becomes 10', (matches) => {
    const before = range(suggestFairShareLineup(quiet(dayOf(matches))));
    expect(before.maxSeconds - before.minSeconds).toBe(30 * 60);
    const day = suggestFairShareLineup(dayOf(matches));
    const after = range(day);
    expect(isEvenEnough(after.minSeconds, after.maxSeconds)).toBe(true);

    const rows = computePlanMinutes(toEnginePlan(day)).players;
    const keepers = day.games.map((g) => gameKeepers(g)[0]);
    expect(new Set(keepers).size).toBe(matches);
    rows.forEach((p) => {
      // Everybody plays a fifth of every match at least.
      p.perGameSeconds.forEach((s) => expect(s).toBeGreaterThanOrEqual(12 * 60));
    });
    // The first match's keeper plays less than the others in the second one.
    const inSecond = rows.map((p) => p.perGameSeconds[1]).sort((a, b) => a - b);
    expect(rows.find((p) => p.playerId === keepers[0])!.perGameSeconds[1]).toBeLessThanOrEqual(inSecond[3]);
  });

  it('a long tournament is planned in a moment, and always the same', () => {
    const tournament = dayOf(20, { formationId: '11v11-4-3-3', periodMinutes: 45 }, 18);
    const started = performance.now();
    const first = suggestFairShareLineup(tournament);
    // About 50 ms on a laptop; 4 seconds before. Room for a slow test machine.
    expect(performance.now() - started).toBeLessThan(1500);
    const who = (p: PlaytimePlan) => p.games.map((g) => [g.startingSlots, g.subs.map((s) => [s.slotId, s.timeSeconds, s.inPlayerId])]);
    expect(who(suggestFairShareLineup(tournament))).toEqual(who(first));
    const { minSeconds, maxSeconds } = range(first);
    expect(maxSeconds - minSeconds).toBeLessThanOrEqual(45 * 60);
  });
});

describe('even enough', () => {
  it.each([
    [20, 30, true], // ten minutes, two thirds
    [10, 20, false], // ten minutes, but half of the others
    [15, 25, true], // exactly 60 %
    [14, 24, false],
    [30, 41, false], // more than ten minutes
  ])('%i and %i minutes: %s', (min, max, expected) => {
    expect(isEvenEnough(min * 60, max * 60)).toBe(expected);
  });
});

describe('planSpread', () => {
  it('a keeper who misses another match is still a keeper, not an outfield player', () => {
    const lineup = ['gk', 's0', 's1', 's2', 's3'].map((slotId, i) => ({ slotId, playerId: `p${i}` }));
    const day = plan(
      [
        game('g1', { startingSlots: lineup }),
        game('g2', {
          startingSlots: lineup.map((s, i) => ({ ...s, playerId: `p${i + 1}` })),
          absentIds: ['p0'],
        }),
      ],
      6,
    );
    expect(planSpread(day).fullTimeKeepers).toEqual([{ playerId: 'p0', seconds: 24 * 60 }]);
  });
});

/** Who is in goal: the coach's choice stays, the suggestion's own may change. */
describe('goalkeepers in a new suggestion', () => {
  const start = () => suggestFairShareLineup(plan([game('g1', { formationId: '8v8-3-3-1', periodMinutes: 30 })], 12));
  const putInGoal = (p: PlaytimePlan, first: string, second?: string): PlaytimePlan => ({
    ...p,
    games: p.games.map((g) => ({
      ...swapPlayersInGame(g, g.startingSlots.find((s) => s.slotId === 'gk')!.playerId!, first),
    })).map((g) => (second ? { ...g, subs: [...g.subs, { id: 'k', slotId: 'gk', timeSeconds: 1800, inPlayerId: second }] } : g)),
  });

  it('marks its own keeper, and may choose another one later', () => {
    const first = start();
    expect(first.games[0].suggestedKeepers).toEqual(gameKeepers(first.games[0]));
    const reversed = suggestFairShareLineup({ ...first, players: [...first.players].reverse() });
    expect(gameKeepers(reversed.games[0])).not.toEqual(gameKeepers(first.games[0]));
  });

  it('keeps a keeper chosen by hand, again and again and in both styles', () => {
    const once = suggestFairShareLineup(putInGoal(start(), 'p7'));
    expect(gameKeepers(once.games[0])).toEqual(['p7']);
    expect(gameKeepers(suggestFairShareLineup(once).games[0])).toEqual(['p7']);
    expect(gameKeepers(suggestFairShareLineup(quiet(once)).games[0])).toEqual(['p7']);
  });

  it('two keepers swap at half time, both play outfield too, and everybody is even', () => {
    const result = suggestFairShareLineup(putInGoal(start(), 'p7', 'p3'));
    const g = result.games[0];
    expect(gameKeepers(g)).toEqual(['p7', 'p3']);
    expect(g.subs.filter((s) => s.slotId === 'gk').map((s) => s.timeSeconds)).toEqual([1800]);
    const mins = new Map(computePlanMinutes(toEnginePlan(result)).players.map((p) => [p.playerId, p.totalSeconds / 60]));
    expect([...new Set(mins.values())]).toEqual([40]); // 12 players share 8 places for an hour
  });

  it.each([
    { name: '1 x 25', numberOfPeriods: 1, periodMinutes: 25, half: 750 },
    { name: '3 x 12', numberOfPeriods: 3, periodMinutes: 12, half: 1080 },
    { name: '3 x 15', numberOfPeriods: 3, periodMinutes: 15, half: 1350 },
  ])('two keepers and a big bench, $name: everybody plays', ({ numberOfPeriods, periodMinutes, half }) => {
    for (const players of [11, 12]) {
      for (const style of [quiet, (p: PlaytimePlan) => p]) {
        const result = suggestFairShareLineup(
          style(
            plan(
              [
                game('g1', {
                  numberOfPeriods,
                  periodMinutes,
                  startingSlots: [{ slotId: 'gk', playerId: 'p7' }],
                  subs: [{ id: 'k', slotId: 'gk', timeSeconds: half, inPlayerId: 'p3' }],
                }),
              ],
              players,
            ),
          ),
        );
        expect(gameKeepers(result.games[0])).toEqual(['p7', 'p3']);
        // Nobody is left out, and nobody comes on for a couple of minutes only.
        const least = Math.min(...computePlanMinutes(toEnginePlan(result)).players.map((p) => p.totalSeconds));
        expect(least).toBeGreaterThanOrEqual(5 * 60);
      }
    }
  });

  it('a keeper picked by hand stays hand-picked when it is the one the suggestion had chosen', () => {
    const first = start();
    const keeper = gameKeepers(first.games[0])[0];
    const away = noteKeeperPick(first.games[0], swapPlayersInGame(first.games[0], keeper, 'p7'));
    const back = noteKeeperPick(away, swapPlayersInGame(away, 'p7', keeper));
    expect(gameKeepers(back)).toEqual([keeper]);
    const reversed = { ...first, players: [...first.players].reverse(), games: [back] };
    expect(gameKeepers(suggestFairShareLineup(reversed).games[0])).toEqual([keeper]);
  });

  it('two keepers in the quiet style: changes at half time only', () => {
    const g = suggestFairShareLineup(quiet(putInGoal(start(), 'p7', 'p3'))).games[0];
    expect(gameKeepers(g)).toEqual(['p7', 'p3']);
    expect(subMoments(g)).toEqual([1800]);
  });

  it('a keeper who is not coming is not kept', () => {
    const p = putInGoal(start(), 'p7');
    const result = suggestFairShareLineup({ ...p, games: p.games.map((g) => ({ ...g, absentIds: ['p7'] })) });
    expect(gameKeepers(result.games[0])).not.toContain('p7');
    expect(gameKeepers(result.games[0])).toHaveLength(1);
  });

  it('a plan that does not say who chose the keeper keeps them', () => {
    const p = putInGoal(start(), 'p7');
    const old: PlaytimePlan = { ...p, games: p.games.map(({ suggestedKeepers: _own, ...g }) => g) };
    expect(gameKeepers(suggestFairShareLineup(old).games[0])).toEqual(['p7']);
  });
});
