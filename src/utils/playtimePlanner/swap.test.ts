/**
 * Whole-game player swap: trades two players' ENTIRE timelines (kickoff slots
 * + every sub row) in one action. The Timo/Tapio/Sauli scenarios from the
 * feature request are pinned verbatim.
 */
import {
  giveStintToPlayer,
  placePlayerInSlot,
  stintOccupantBefore,
  swapPlayersInGame,
  tryGiveStintToPlayer,
} from './swap';
import { findSimultaneityConflicts } from './conflicts';
import { toEngineGame } from './adapter';
import { computeSlotSegments } from './minutes';
import { ensureStartingSlots } from './lineup';
import { suggestFairShareLineup } from './suggest';
import type { PlanGame, PlaytimePlan } from './types';

// Real formation preset: '5v5-2-2' yields slots gk + s0..s3 - ensureStartingSlots
// normalizes stored assignments onto exactly these ids.
const baseGame = (over: Partial<PlanGame> = {}): PlanGame => ({
  id: 'g1',
  label: 'Game 1',
  formationId: '5v5-2-2',
  numberOfPeriods: 2,
  periodMinutes: 25,
  included: true,
  startingSlots: [],
  subs: [],
  ...over,
});

describe('swapPlayersInGame', () => {
  // Scenario: Timo starts attacker (slot A), Sauli subs in at 25'.
  // Tapio holds AM (slot B) all game.
  const scenario = (): PlanGame =>
    baseGame({
      startingSlots: [
        { slotId: 'gk', playerId: null },
        { slotId: 's0', playerId: 'timo' },
        { slotId: 's1', playerId: 'tapio' },
        { slotId: 's2', playerId: null },
      ],
      subs: [{ id: 's1', slotId: 's0', timeSeconds: 25 * 60, inPlayerId: 'sauli' }],
    });

  it('swap(Timo, Tapio): Tapio starts attacker and is subbed for Sauli; Timo plays AM all game', () => {
    const out = swapPlayersInGame(scenario(), 'timo', 'tapio');
    expect(out.startingSlots.find((s) => s.slotId === 's0')?.playerId).toBe('tapio');
    expect(out.startingSlots.find((s) => s.slotId === 's1')?.playerId).toBe('timo');
    // The sub row is untouched: Sauli still comes in at 25'.
    expect(out.subs).toEqual([{ id: 's1', slotId: 's0', timeSeconds: 1500, inPlayerId: 'sauli' }]);
  });

  it('swap(Sauli, Tapio): Timo still starts attacker, Tapio subs in at 25\', Sauli plays AM all game', () => {
    const out = swapPlayersInGame(scenario(), 'sauli', 'tapio');
    expect(out.startingSlots.find((s) => s.slotId === 's0')?.playerId).toBe('timo');
    expect(out.startingSlots.find((s) => s.slotId === 's1')?.playerId).toBe('sauli');
    expect(out.subs).toEqual([{ id: 's1', slotId: 's0', timeSeconds: 1500, inPlayerId: 'tapio' }]);
  });

  it('swapping with an unplaced player replaces every appearance (the other ends up unplaced)', () => {
    const out = swapPlayersInGame(scenario(), 'timo', 'pekka');
    expect(out.startingSlots.find((s) => s.slotId === 's0')?.playerId).toBe('pekka');
    // Timo appears nowhere any more.
    expect(out.startingSlots.some((s) => s.playerId === 'timo')).toBe(false);
    expect(out.subs.some((s) => s.inPlayerId === 'timo')).toBe(false);
  });

  it('swaps sub rows in BOTH directions (both players scheduled as incomers)', () => {
    const game = baseGame({
      startingSlots: [
        { slotId: 's0', playerId: 'a' },
        { slotId: 's1', playerId: 'b' },
      ],
      subs: [
        { id: 's1', slotId: 's0', timeSeconds: 600, inPlayerId: 'x' },
        { id: 's2', slotId: 's1', timeSeconds: 900, inPlayerId: 'y' },
      ],
    });
    const out = swapPlayersInGame(game, 'x', 'y');
    expect(out.subs.find((s) => s.id === 's1')?.inPlayerId).toBe('y');
    expect(out.subs.find((s) => s.id === 's2')?.inPlayerId).toBe('x');
  });

  it('is identity for equal ids and never duplicates a starter (permutation)', () => {
    const game = scenario();
    expect(swapPlayersInGame(game, 'timo', 'timo')).toBe(game);
    const out = swapPlayersInGame(game, 'timo', 'tapio');
    const assigned = out.startingSlots.map((s) => s.playerId).filter(Boolean);
    expect(new Set(assigned).size).toBe(assigned.length);
  });
});

/** No player holds two slots at the same moment. */
const doubleBooked = (game: PlanGame): string[] => {
  const engine = toEngineGame(game);
  const segs = engine.slots.flatMap((slot) => computeSlotSegments(engine, slot.slotId)).filter((s) => s.playerId);
  const out = new Set<string>();
  segs.forEach((a, i) =>
    segs.forEach((b, j) => {
      if (i < j && a.playerId === b.playerId && a.startSeconds < b.endSeconds && b.startSeconds < a.endSeconds) {
        out.add(a.playerId!);
      }
    }),
  );
  return [...out];
};

describe('placePlayerInSlot', () => {
  // 2 x 15: Otso starts #1 (s0), Onni starts #5 (s3); Aatos comes on for Onni at 15'.
  const repro = (): PlanGame =>
    baseGame({
      numberOfPeriods: 2,
      periodMinutes: 15,
      startingSlots: [
        { slotId: 'gk', playerId: 'toivo' },
        { slotId: 's0', playerId: 'otso' },
        { slotId: 's1', playerId: 'eino' },
        { slotId: 's2', playerId: null },
        { slotId: 's3', playerId: 'onni' },
      ],
      subs: [{ id: 'x', slotId: 's3', timeSeconds: 15 * 60, inPlayerId: 'aatos' }],
    });

  /**
   * @critical - live repro h3-10: tap the starter Otso, then the bench player
   * Aatos who comes on at 15'. Aatos must not end up in #1 AND #5.
   */
  it('a bench player placed onto a held position swaps games with its holder', () => {
    const out = placePlayerInSlot(repro(), 's0', 'aatos');
    expect(doubleBooked(out)).toEqual([]);
    expect(out.startingSlots.find((s) => s.slotId === 's0')?.playerId).toBe('aatos');
    // Otso takes Aatos's planned change: on for Onni at 15'.
    expect(out.subs).toEqual([{ id: 'x', slotId: 's3', timeSeconds: 15 * 60, inPlayerId: 'otso' }]);
  });

  /**
   * @critical - onto an empty spot: starts there, and the overlapping change
   * brings nobody on ("?") - Onni still comes off at 15', #5 is left open.
   */
  it('a player with a planned change placed onto an empty position is never in two places', () => {
    const out = placePlayerInSlot(repro(), 's2', 'aatos');
    expect(doubleBooked(out)).toEqual([]);
    expect(out.startingSlots.find((s) => s.slotId === 's2')?.playerId).toBe('aatos');
    expect(out.subs).toEqual([{ id: 'x', slotId: 's3', timeSeconds: 15 * 60, inPlayerId: null }]);
  });

  it('keeps a later return that does not overlap', () => {
    const game = baseGame({
      startingSlots: [
        { slotId: 'gk', playerId: 'toivo' },
        { slotId: 's0', playerId: 'otso' },
        { slotId: 's1', playerId: null },
        { slotId: 's2', playerId: 'eino' },
        { slotId: 's3', playerId: 'onni' },
      ],
      subs: [
        // Elias comes on into the empty s1 at 10', ending Aatos's stint there...
        { id: 'a', slotId: 's1', timeSeconds: 10 * 60, inPlayerId: 'elias' },
        // ...and Aatos returns into s3 at 40', after his own stint in s1 ends at 10'.
        { id: 'b', slotId: 's3', timeSeconds: 40 * 60, inPlayerId: 'aatos' },
      ],
    });
    const out = placePlayerInSlot(game, 's1', 'aatos');
    expect(doubleBooked(out)).toEqual([]);
    expect(out.subs.map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('clears a position with null and is a no-op for the same player', () => {
    const game = repro();
    expect(placePlayerInSlot(game, 's0', 'otso')).toBe(game);
    expect(placePlayerInSlot(game, 's0', null).startingSlots.find((s) => s.slotId === 's0')?.playerId).toBeNull();
  });
});

describe('giveStintToPlayer (a planned change handed to ANY player)', () => {
  // Otso starts #1 (s0), Aatos starts #2 (s1); at 20' Eino is planned on for Otso.
  const game = (subs: PlanGame['subs'] = [{ id: 'x1', slotId: 's0', timeSeconds: 20 * 60, inPlayerId: 'eino' }]) =>
    baseGame({
      startingSlots: [
        { slotId: 'gk', playerId: 'gk1' },
        { slotId: 's0', playerId: 'otso' },
        { slotId: 's1', playerId: 'aatos' },
      ],
      subs,
    });
  const at = (g: PlanGame, slotId: string, minute: number) =>
    computeSlotSegments(toEngineGame(g), slotId).find(
      (seg) => seg.startSeconds <= minute * 60 && minute * 60 < seg.endSeconds,
    )?.playerId ?? null;

  it('a bench player: only the stint changes', () => {
    const out = giveStintToPlayer(game(), 'x1', 'kai');
    expect(out.subs).toEqual([{ id: 'x1', slotId: 's0', timeSeconds: 1200, inPlayerId: 'kai' }]);
    expect(out.startingSlots).toEqual(game().startingSlots);
  });

  /**
   * Owner's live repro: Toor on at LM at 20', Petrus plays CDM all game. The
   * coach picks Toor's 20' change and taps Petrus: LM must read
   * "Roope | 20' Petrus" and CDM "Toor" all game - not "Petrus | 20' Toor".
   * @critical
   */
  it('a player still on elsewhere SWAPS entries with the planned incomer; the change keeps its slot and minute', () => {
    const out = giveStintToPlayer(game(), 'x1', 'aatos');
    // The stint itself: same id, slot and minute - only the player differs.
    expect(out.subs).toEqual([{ id: 'x1', slotId: 's0', timeSeconds: 1200, inPlayerId: 'aatos' }]);
    // Eino takes Aatos's whole game in #2 - no new substitution anywhere.
    expect(out.startingSlots.find((s) => s.slotId === 's1')?.playerId).toBe('eino');
    expect(at(out, 's0', 10)).toBe('otso');
    expect(at(out, 's0', 25)).toBe('aatos');
    expect(at(out, 's1', 10)).toBe('eino');
    expect(at(out, 's1', 45)).toBe('eino');
    expect(findSimultaneityConflicts(out)).toEqual([]);
  });

  it('a player coming on elsewhere at the same minute swaps the two changes (slots and minutes stay)', () => {
    const subs = [
      { id: 'x1', slotId: 's0', timeSeconds: 20 * 60, inPlayerId: 'eino' },
      { id: 'x2', slotId: 's1', timeSeconds: 20 * 60, inPlayerId: 'kai' },
    ];
    const out = giveStintToPlayer(game(subs), 'x1', 'kai');
    expect(out.subs).toEqual([
      { id: 'x1', slotId: 's0', timeSeconds: 1200, inPlayerId: 'kai' },
      { id: 'x2', slotId: 's1', timeSeconds: 1200, inPlayerId: 'eino' },
    ]);
    expect(findSimultaneityConflicts(out)).toEqual([]);
  });

  it('a stint that brought nobody on leaves the vacated position open', () => {
    const out = giveStintToPlayer(
      game([{ id: 'x1', slotId: 's0', timeSeconds: 20 * 60, inPlayerId: null }]),
      'x1',
      'aatos',
    );
    expect(at(out, 's0', 25)).toBe('aatos');
    expect(at(out, 's1', 25)).toBeNull();
    expect(findSimultaneityConflicts(out)).toEqual([]);
  });

  it('a stint that brought nobody on, for a player due on elsewhere later, is refused', () => {
    const subs = [
      { id: 'x1', slotId: 's0', timeSeconds: 20 * 60, inPlayerId: null },
      { id: 'x2', slotId: 's1', timeSeconds: 30 * 60, inPlayerId: 'kai' },
    ];
    const g = game(subs);
    expect(tryGiveStintToPlayer(g, 'x1', 'kai')).toBeNull();
    expect(giveStintToPlayer(g, 'x1', 'kai')).toBe(g);
  });

  /**
   * Review repro (2026-12-05): a "?" change at 30' handed to P3, who is due on
   * in another position at that same minute - P3 was in both from 30'.
   * @critical
   */
  it('a stint that brought nobody on, for a player due on elsewhere at the SAME minute: they move, that change goes "?"', () => {
    const subs = [
      { id: 'x1', slotId: 's0', timeSeconds: 30 * 60, inPlayerId: null },
      { id: 'x2', slotId: 's1', timeSeconds: 30 * 60, inPlayerId: 'kai' },
    ];
    const out = giveStintToPlayer(game(subs), 'x1', 'kai');
    expect(out.subs).toEqual([
      { id: 'x1', slotId: 's0', timeSeconds: 1800, inPlayerId: 'kai' },
      { id: 'x2', slotId: 's1', timeSeconds: 1800, inPlayerId: null },
    ]);
    expect(findSimultaneityConflicts(out)).toEqual([]);
  });

  it('a starter who already came off re-enters with no other change', () => {
    // Aatos goes off at 10' (Kai on); at 20' he takes the #1 stint.
    const subs = [
      { id: 'x0', slotId: 's1', timeSeconds: 10 * 60, inPlayerId: 'kai' },
      { id: 'x1', slotId: 's0', timeSeconds: 20 * 60, inPlayerId: 'eino' },
    ];
    const out = giveStintToPlayer(game(subs), 'x1', 'aatos');
    expect(out.subs).toHaveLength(2);
    expect(at(out, 's0', 25)).toBe('aatos');
    expect(at(out, 's1', 25)).toBe('kai');
  });

  it('a clash that starts later also swaps, so nobody is in two places at once', () => {
    // Kai is due on in #2 at 30' while he would still hold #1 from 20'.
    const subs = [
      { id: 'x1', slotId: 's0', timeSeconds: 20 * 60, inPlayerId: 'eino' },
      { id: 'x2', slotId: 's1', timeSeconds: 30 * 60, inPlayerId: 'kai' },
    ];
    const out = giveStintToPlayer(game(subs), 'x1', 'kai');
    expect(out.subs).toEqual([
      { id: 'x1', slotId: 's0', timeSeconds: 1200, inPlayerId: 'kai' },
      { id: 'x2', slotId: 's1', timeSeconds: 1800, inPlayerId: 'eino' },
    ]);
    expect(findSimultaneityConflicts(out)).toEqual([]);
  });

  it('the same player or an unknown stint is a no-op', () => {
    const g = game();
    expect(giveStintToPlayer(g, 'x1', 'eino')).toBe(g);
    expect(giveStintToPlayer(g, 'nope', 'kai')).toBe(g);
  });
});

/**
 * Owner's live repros on a real 8v8 2x20 field (2026-12). Replacing WHO comes
 * on at a planned change keeps that change's slot and minute; when the new
 * player is already in the game the two players swap their entries.
 * @critical
 */
describe('giveStintToPlayer on an 8v8 2x20 game (owner repros)', () => {
  const ids = ['gk1', 'a', 'b', 'c', 'roope', 'petrus', 'd', 'e'];
  // LM (s3) Roope 0-20', then Toor 20-40'; CDM (s4) Petrus all game.
  const base = (subs: PlanGame['subs'] = [{ id: 'sT', slotId: 's3', timeSeconds: 1200, inPlayerId: 'toor' }]) => {
    const g = baseGame({ formationId: '8v8-3-3-1', periodMinutes: 20, subs });
    return { ...g, startingSlots: ensureStartingSlots(g).map((s, i) => ({ ...s, playerId: ids[i] })) };
  };
  const chain = (g: PlanGame, slotId: string) =>
    computeSlotSegments(toEngineGame(g), slotId).map((x) => `${x.startSeconds / 60}' ${x.playerId}`);
  const minutes = (g: PlanGame) => {
    const e = toEngineGame(g);
    const m: Record<string, number> = {};
    e.slots
      .flatMap((s) => computeSlotSegments(e, s.slotId))
      .forEach((x) => {
        if (x.playerId) m[x.playerId] = (m[x.playerId] ?? 0) + (x.endSeconds - x.startSeconds) / 60;
      });
    return m;
  };

  it("Toor's 20' LM change given to Petrus (CDM all game): LM 'Roope | 20' Petrus', CDM 'Toor' all game", () => {
    const g = base();
    expect(chain(g, 's3')).toEqual(["0' roope", "20' toor"]);
    expect(chain(g, 's4')).toEqual(["0' petrus"]);
    const out = giveStintToPlayer(g, 'sT', 'petrus');
    expect(chain(out, 's3')).toEqual(["0' roope", "20' petrus"]);
    expect(chain(out, 's4')).toEqual(["0' toor"]);
    expect(out.subs).toEqual([{ id: 'sT', slotId: 's3', timeSeconds: 1200, inPlayerId: 'petrus' }]);
    expect(minutes(out)).toMatchObject({ toor: 40, petrus: 20, roope: 20 });
    expect(findSimultaneityConflicts(out)).toEqual([]);
  });

  it("two half-time incomers (Toor at #2, Niilo at #5, both 20'): giving Toor's change to Niilo swaps them", () => {
    const g = base([
      { id: 'sT', slotId: 's1', timeSeconds: 1200, inPlayerId: 'toor' },
      { id: 'sN', slotId: 's4', timeSeconds: 1200, inPlayerId: 'niilo' },
    ]);
    const out = giveStintToPlayer(g, 'sT', 'niilo');
    expect(out.subs).toEqual([
      { id: 'sT', slotId: 's1', timeSeconds: 1200, inPlayerId: 'niilo' },
      { id: 'sN', slotId: 's4', timeSeconds: 1200, inPlayerId: 'toor' },
    ]);
    expect(minutes(out)).toMatchObject({ toor: 20, niilo: 20 });
    expect(findSimultaneityConflicts(out)).toEqual([]);
  });

  it('a true bench player only replaces the incomer (nothing else moves)', () => {
    const out = giveStintToPlayer(base(), 'sT', 'kai');
    expect(chain(out, 's3')).toEqual(["0' roope", "20' kai"]);
    expect(out.startingSlots).toEqual(base().startingSlots);
    expect(minutes(out).toor).toBeUndefined();
  });
});

describe('giveStintToPlayer on suggested plans (invariants)', () => {
  const rng = (seed: number) => () => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const players = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));
  const plan = (n: number): PlaytimePlan => ({
    id: 'plan', name: 'x', version: 1, createdAt: '', updatedAt: '', players: players(n),
    games: [baseGame({ formationId: '8v8-3-3-1', periodMinutes: 20 })],
  });

  it('never adds a conflict, keeps every change at its slot and minute (only do-nothing changes go)', () => {
    const problems: string[] = [];
    for (const n of [12, 13]) {
      for (let seed = 1; seed <= 100; seed++) {
        const r = rng(seed);
        const g = suggestFairShareLineup(plan(n)).games[0];
        if (!g.subs.length) continue;
        const sub = g.subs[Math.floor(r() * g.subs.length)];
        const p = `p${Math.floor(r() * n)}`;
        const next = giveStintToPlayer(g, sub.id, p);
        if (findSimultaneityConflicts(next).length > findSimultaneityConflicts(g).length) problems.push(`conflict ${n}/${seed}`);
        const shape = (x: PlanGame) => x.subs.map((s) => `${s.id}:${s.slotId}@${s.timeSeconds}`);
        const before = new Set(shape(g));
        if (shape(next).some((row) => !before.has(row))) problems.push(`moved ${n}/${seed}`);
        // Whoever is already on just before the change: handing it to them is a no-op.
        const noop = p === sub.inPlayerId || p === stintOccupantBefore(g, sub.id);
        if (noop && next !== g) problems.push(`no-op changed ${n}/${seed}`);
        if (!noop && next.subs.find((s) => s.id === sub.id)?.inPlayerId !== p) problems.push(`not given ${n}/${seed}`);
      }
    }
    expect(problems).toEqual([]);
  });
});
