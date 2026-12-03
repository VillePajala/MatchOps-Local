/**
 * Property-style invariants of the planner's edit operations (audit follow-up).
 *
 * Starting from suggested (complete, conflict-free) plans, random sequences of
 * the coach's edits must keep every game playable:
 *  - no player is in two positions at the same time,
 *  - every position is filled for the whole game (no "?" minutes),
 *  - each player's planned minutes equal the sum of their stints, and the
 *    stints add up to positions x game length,
 *  - one sub per position per minute,
 *  - nothing creates or deletes a substitution the coach did not ask for.
 * Deterministic: a seeded generator, no timers.
 * @critical
 */
import { swapPlayersInGame, placePlayerInSlot, giveStintToPlayer, promoteSubToStarter } from './swap';
import { addOrReplaceSub, fitSubsToLength, makeSub } from './subs';
import { ensureStartingSlots, getGameSlots, changeGameFormation } from './lineup';
import { findSimultaneityConflicts } from './conflicts';
import { toEngineGame } from './adapter';
import { computeSlotSegments, computePlanMinutes } from './minutes';
import { suggestFairShareLineup } from './suggest';
import { gameTotalSeconds, type PlanGame, type PlaytimePlan } from './types';

const FORMATION = '8v8-3-3-1';
const rng = (seed: number) => () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
const pickOf = <T,>(r: () => number, arr: T[]): T => arr[Math.floor(r() * arr.length)];

const mkPlan = (n: number): PlaytimePlan => ({
  id: 'plan',
  name: 'x',
  version: 1,
  createdAt: '',
  updatedAt: '',
  players: Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}` })),
  games: [
    {
      id: 'g0',
      label: 'g0',
      formationId: FORMATION,
      numberOfPeriods: 2,
      periodMinutes: 20,
      included: true,
      startingSlots: [],
      subs: [],
    },
  ],
});

const segments = (g: PlanGame) => {
  const e = toEngineGame(g);
  return e.slots.flatMap((s) => computeSlotSegments(e, s.slotId));
};

/** Players with nothing planned in the game (the field view's bench). */
const trueBench = (g: PlanGame, ids: string[]): string[] => {
  const total = gameTotalSeconds(g);
  const busy = new Set<string>();
  ensureStartingSlots(g).forEach((s) => s.playerId && busy.add(s.playerId));
  g.subs.forEach((s) => s.inPlayerId && s.timeSeconds < total && busy.add(s.inPlayerId));
  return ids.filter((id) => !busy.has(id));
};

const checkInvariants = (g: PlanGame, ids: string[], where: string): string[] => {
  const problems: string[] = [];
  if (findSimultaneityConflicts(g).length > 0) problems.push(`${where}: player in two positions`);
  const segs = segments(g);
  if (segs.some((s) => s.playerId === null)) problems.push(`${where}: empty position minutes`);
  const starters = ensureStartingSlots(g).map((s) => s.playerId).filter(Boolean);
  if (new Set(starters).size !== starters.length) problems.push(`${where}: duplicate starter`);
  const slotMinutes = g.subs.map((s) => `${s.slotId}@${Math.round(s.timeSeconds / 60)}`);
  if (new Set(slotMinutes).size !== slotMinutes.length) problems.push(`${where}: two subs in one position at one minute`);
  const bySegments = new Map<string, number>();
  segs.forEach((s) => s.playerId && bySegments.set(s.playerId, (bySegments.get(s.playerId) ?? 0) + s.endSeconds - s.startSeconds));
  const minutes = computePlanMinutes({ playerIds: ids, games: [toEngineGame(g)] });
  minutes.players.forEach((p) => {
    if (p.totalSeconds !== (bySegments.get(p.playerId) ?? 0)) problems.push(`${where}: minutes != stints for ${p.playerId}`);
  });
  const sum = minutes.players.reduce((a, p) => a + p.totalSeconds, 0);
  if (sum !== gameTotalSeconds(g) * getGameSlots(g.formationId).length) problems.push(`${where}: stints do not fill the game`);
  return problems;
};

type Op = { name: string; run: (g: PlanGame) => PlanGame; subDelta: (before: PlanGame, after: PlanGame) => boolean };

const sameCount = (b: PlanGame, a: PlanGame) => a.subs.length === b.subs.length;

const operations = (r: () => number, ids: string[]): Op[] => [
  {
    name: 'swap',
    run: (g) => swapPlayersInGame(g, pickOf(r, ids), pickOf(r, ids)),
    subDelta: sameCount,
  },
  {
    name: 'place',
    // Every kickoff spot is held, so placing is a whole-game swap.
    run: (g) => placePlayerInSlot(g, pickOf(r, getGameSlots(g.formationId)).slotId, pickOf(r, ids)),
    subDelta: sameCount,
  },
  {
    name: 'refill',
    // Clear one kickoff spot then fill it from the true bench (Auto-fill).
    run: (g) => {
      const bench = trueBench(g, ids);
      if (bench.length === 0) return g;
      const slotId = pickOf(r, getGameSlots(g.formationId)).slotId;
      const cleared = { ...g, startingSlots: ensureStartingSlots(g).map((s) => (s.slotId === slotId ? { ...s, playerId: null } : s)) };
      return placePlayerInSlot(cleared, slotId, bench[0]);
    },
    subDelta: sameCount,
  },
  {
    name: 'subSheet',
    // "Sub…" with a bench player at a random minute: adds, or replaces at that minute.
    run: (g) => {
      const bench = trueBench(g, ids);
      if (bench.length === 0) return g;
      // Half the time aim at a minute that already has a change there.
      const existing = g.subs.length > 0 && r() < 0.5 ? pickOf(r, g.subs) : null;
      const minute = existing ? Math.round(existing.timeSeconds / 60) : 1 + Math.floor(r() * (gameTotalSeconds(g) / 60 - 1));
      const slotId = existing ? existing.slotId : pickOf(r, getGameSlots(g.formationId)).slotId;
      return { ...g, subs: addOrReplaceSub(g.subs, makeSub(slotId, pickOf(r, bench), minute * 60)) };
    },
    subDelta: (b, a) => a.subs.length - b.subs.length <= 1 && a.subs.length >= b.subs.length,
  },
  {
    name: 'giveStint',
    run: (g) => {
      const bench = trueBench(g, ids);
      if (bench.length === 0 || g.subs.length === 0) return g;
      return giveStintToPlayer(g, pickOf(r, g.subs).id, pickOf(r, bench));
    },
    subDelta: sameCount,
  },
  {
    name: 'promote',
    run: (g) => (g.subs.length === 0 ? g : promoteSubToStarter(g, pickOf(r, g.subs).id) ?? g),
    subDelta: sameCount, // a held kickoff spot: entries trade, none removed
  },
  {
    name: 'length',
    run: (g) => {
      const next = { numberOfPeriods: pickOf(r, [1, 2]), periodMinutes: pickOf(r, [8, 10, 12, 15, 20, 25]) };
      return { ...g, ...next, subs: fitSubsToLength(g, next) };
    },
    subDelta: sameCount,
  },
];

describe('planner edit invariants (random operations)', () => {
  it('keeps every game playable and never adds or drops subs on its own', () => {
    const problems: string[] = [];
    for (const n of [10, 12, 13]) {
      for (let seed = 1; seed <= 120; seed++) {
        const r = rng(seed * 31 + n);
        const plan = suggestFairShareLineup(mkPlan(n));
        // Two extra roster players the suggestion did not use: a true bench,
        // so the bench-driven edits (refill, Sub…, stint hand-over) run.
        const ids = [...plan.players.map((p) => p.id), 'x0', 'x1'];
        let g = plan.games[0];
        problems.push(...checkInvariants(g, ids, `suggest n${n} s${seed}`));
        const ops = operations(r, ids);
        for (let step = 0; step < 12; step++) {
          const op = pickOf(r, ops);
          const next = op.run(g);
          const where = `${op.name} n${n} s${seed} step${step}`;
          problems.push(...checkInvariants(next, ids, where));
          if (!op.subDelta(g, next)) problems.push(`${where}: sub count ${g.subs.length} -> ${next.subs.length}`);
          g = next;
        }
      }
    }
    expect([...new Set(problems)].slice(0, 10)).toEqual([]);
  });

  it('changing formation never creates overlaps or duplicate starters', () => {
    const problems: string[] = [];
    for (let seed = 1; seed <= 60; seed++) {
      const r = rng(seed);
      const plan = suggestFairShareLineup(mkPlan(12));
      let g = plan.games[0];
      for (const fid of [pickOf(r, ['5v5-2-2', '8v8-2-3-2', '11v11-4-3-3']), FORMATION]) {
        g = changeGameFormation(g, fid);
        if (findSimultaneityConflicts(g).length > 0) problems.push(`conflict ${fid} s${seed}`);
        const starters = ensureStartingSlots(g).map((s) => s.playerId).filter(Boolean);
        if (new Set(starters).size !== starters.length) problems.push(`duplicate ${fid} s${seed}`);
        const slotIds = new Set(getGameSlots(fid).map((s) => s.slotId));
        if (g.subs.some((s) => !slotIds.has(s.slotId))) problems.push(`orphan sub ${fid} s${seed}`);
      }
    }
    expect(problems).toEqual([]);
  });
});
