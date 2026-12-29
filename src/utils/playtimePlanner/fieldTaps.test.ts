/**
 * Planner field taps (fieldTaps.ts) - every ordered tap pair on realistic
 * games, applied with the same pure functions the planner wires them to.
 *
 * Owner report (2026-12-05): "glitches in the planner disc swapping when
 * positions have multiple subs and I swap players in different ways". These
 * tests tap A then B for EVERY pair of kickoff spots (filled/empty), stints
 * (incl. "?"), bench and coming-on discs, on hand-built 5v5/8v8 games and on
 * seeded random ones, and assert after each pair:
 * - no new simultaneity conflict (a player in two positions at once),
 * - no new duplicate change (two in one position at one minute) and no new
 *   do-nothing change,
 * - nobody on the pitch silently loses all their minutes from pitch taps,
 * - two players on the pitch give the same result in either tap order.
 * @critical
 * @integration
 */
import type { PlanGame, PlanSub } from './types';
import { gameTotalSeconds } from './types';
import { benchPlayerIds, ensureStartingSlots, getGameSlots } from './lineup';
import {
  moveStintToSlot,
  placePlayerInSlot,
  promoteSubToStarter,
  stintOccupantBefore,
  swapPlayersInGame,
  tryGiveStintToPlayer,
} from './swap';
import { findSimultaneityConflicts } from './conflicts';
import { toEngineGame } from './adapter';
import { computeSlotSegments, playerSecondsInGame } from './minutes';
import { resolveFieldTap, type FieldSelection, type FieldTap, type FieldTapAction } from './fieldTaps';

const OPTS = { canSwap: true, canGive: true };

/** Apply an action the way PlaytimePlannerModal does (a refused edit changes nothing). */
const apply = (game: PlanGame, action: FieldTapAction): PlanGame => {
  switch (action.kind) {
    case 'swap':
      return swapPlayersInGame(game, action.playerAId, action.playerBId);
    case 'give':
      return tryGiveStintToPlayer(game, action.subId, action.playerId) ?? game;
    case 'move':
      return moveStintToSlot(game, action.subId, action.slotId) ?? game;
    case 'promote':
      return promoteSubToStarter(game, action.subId) ?? game;
    case 'assign':
      return placePlayerInSlot(game, action.slotId, action.playerId);
    default:
      return game;
  }
};

const firstEmptySlotId = (game: PlanGame): string | null => {
  const held = new Map(ensureStartingSlots(game).map((a) => [a.slotId, a.playerId]));
  const empty = getGameSlots(game.formationId).filter((s) => !held.get(s.slotId));
  return [...empty.filter((s) => !s.isGoalie), ...empty.filter((s) => s.isGoalie)][0]?.slotId ?? null;
};

const tap = (game: PlanGame, selection: FieldSelection | null, t: FieldTap) => {
  const action = resolveFieldTap(game, selection, t, { ...OPTS, firstEmptySlotId: firstEmptySlotId(game) });
  return {
    action,
    game: apply(game, action),
    selection: action.kind === 'select' ? action.selection : action.kind === 'none' ? selection : null,
  };
};

/** The tap targets the field shows for a selection (PlanFieldView's lists). */
const targets = (game: PlanGame, selection: FieldSelection | null, roster: string[]): FieldTap[] => {
  const out: FieldTap[] = getGameSlots(game.formationId).map((s) => ({ kind: 'starter', slotId: s.slotId }));
  game.subs.forEach((s) => out.push({ kind: 'sub', slotId: s.slotId, subId: s.id }));
  const stint = selection?.type === 'sub' ? game.subs.find((s) => s.id === selection.subId) : undefined;
  if (stint) {
    const before = stintOccupantBefore(game, stint.id);
    roster
      .filter((id) => id !== stint.inPlayerId && id !== before)
      .forEach((playerId) => out.push({ kind: 'bench', playerId }));
    return out;
  }
  const total = gameTotalSeconds(game);
  const entering = new Set(game.subs.filter((s) => s.timeSeconds < total).map((s) => s.inPlayerId));
  benchPlayerIds(roster, ensureStartingSlots(game)).forEach((playerId) =>
    out.push({ kind: entering.has(playerId) ? 'comingOn' : 'bench', playerId }),
  );
  return out;
};

// ── reading a game ──
const chain = (g: PlanGame) => {
  const e = toEngineGame(g);
  return e.slots
    .map((s) => `${s.slotId}:${computeSlotSegments(e, s.slotId).map((x) => `${x.playerId ?? '?'}@${x.startSeconds / 60}`).join('>')}`)
    .join(' | ');
};
const seconds = (g: PlanGame, roster: string[]) => {
  const e = toEngineGame(g);
  return new Map(roster.map((p) => [p, playerSecondsInGame(e, p)]));
};
const sameMinuteRows = (g: PlanGame) => {
  const keys = g.subs.map((s) => `${s.slotId}@${Math.round(s.timeSeconds / 60)}`);
  return keys.length - new Set(keys).size;
};
const noopRows = (g: PlanGame) => {
  let n = 0;
  ensureStartingSlots(g).forEach((slot) => {
    let holder = slot.playerId;
    [...g.subs]
      .filter((s) => s.slotId === slot.slotId)
      .sort((a, b) => a.timeSeconds - b.timeSeconds)
      .forEach((s) => {
        if (s.inPlayerId === holder) n++;
        else holder = s.inPlayerId;
      });
  });
  return n;
};
const describeTap = (g: PlanGame, t: FieldTap): string => {
  if (t.kind === 'starter') return `kickoff ${t.slotId}`;
  if (t.kind === 'sub') {
    const s = g.subs.find((x) => x.id === t.subId)!;
    return `stint ${s.slotId}@${s.timeSeconds / 60}' ${s.inPlayerId ?? '?'}`;
  }
  return `${t.kind} ${t.playerId}`;
};
const playerOf = (g: PlanGame, t: FieldTap): string | null =>
  t.kind === 'starter'
    ? ensureStartingSlots(g).find((s) => s.slotId === t.slotId)?.playerId ?? null
    : t.kind === 'sub'
      ? g.subs.find((s) => s.id === t.subId)?.inPlayerId ?? null
      : t.playerId;
const onPitch = (t: FieldTap) => t.kind === 'starter' || t.kind === 'sub';

/** Every ordered pair (A then B); returns the problems found. */
function checkAllPairs(name: string, game: PlanGame, roster: string[]): string[] {
  const problems: string[] = [];
  const conflictsBefore = findSimultaneityConflicts(game).length;
  const secondsBefore = seconds(game, roster);
  const outcome = new Map<string, string>();
  const key = (a: FieldTap, b: FieldTap) => `${JSON.stringify(a)}|${JSON.stringify(b)}`;
  for (const a of targets(game, null, roster)) {
    if (!onPitch(a)) continue;
    const first = tap(game, null, a);
    if (first.action.kind !== 'select' || !first.selection) continue;
    for (const b of targets(game, first.selection, roster)) {
      const second = tap(game, first.selection, b);
      const next = second.game;
      const label = `${name}: ${describeTap(game, a)} -> ${describeTap(game, b)} (${second.action.kind})`;
      outcome.set(key(a, b), chain(next));
      if (next === game) continue;
      if (findSimultaneityConflicts(next).length > conflictsBefore) problems.push(`conflict: ${label} => ${chain(next)}`);
      if (sameMinuteRows(next) > sameMinuteRows(game)) problems.push(`two changes at one minute: ${label}`);
      if (noopRows(next) > noopRows(game)) problems.push(`do-nothing change: ${label}`);
      if (onPitch(b)) {
        const after = seconds(next, roster);
        const lost = roster.filter((p) => (secondsBefore.get(p) ?? 0) > 0 && !after.get(p));
        if (lost.length) problems.push(`${lost.join()} lost all minutes: ${label} => ${chain(next)}`);
      }
    }
  }
  // Order symmetry: two players on the pitch, either tap order.
  for (const a of targets(game, null, roster)) {
    for (const b of targets(game, null, roster)) {
      if (!onPitch(a) || !onPitch(b)) continue;
      const pa = playerOf(game, a);
      const pb = playerOf(game, b);
      if (!pa || !pb || pa === pb) continue;
      const ab = outcome.get(key(a, b));
      const ba = outcome.get(key(b, a));
      if (ab !== undefined && ba !== undefined && ab !== ba) {
        problems.push(`order matters: ${name}: ${describeTap(game, a)} <-> ${describeTap(game, b)}\n  AB ${ab}\n  BA ${ba}`);
      }
    }
  }
  return problems;
}

let rowId = 0;
const sub = (slotId: string, minute: number, inPlayerId: string | null): PlanSub => ({
  id: `r${++rowId}`,
  slotId,
  timeSeconds: minute * 60,
  inPlayerId,
});
const makeGame = (
  formationId: string,
  periodMinutes: number,
  starts: Record<string, string | null>,
  subs: PlanSub[],
): PlanGame => ({
  id: 'g',
  label: 'Game',
  formationId,
  numberOfPeriods: 2,
  periodMinutes,
  included: true,
  startingSlots: Object.entries(starts).map(([slotId, playerId]) => ({ slotId, playerId })),
  subs,
});

const handBuilt: Record<string, { game: PlanGame; roster: string[] }> = {
  // 5v5 2x20: rotations, a re-entry, a player starting in one position and
  // coming on in another, a "?" change.
  '5v5 rotations': {
    game: makeGame('5v5-2-2', 20, { gk: 'G', s0: 'P1', s1: 'P2', s2: 'P3', s3: 'P4' }, [
      sub('s0', 10, 'B1'),
      sub('s0', 25, 'P1'),
      sub('s1', 15, 'B2'),
      sub('s1', 30, 'P3'),
      sub('s2', 25, 'B1'),
      sub('s3', 30, null),
    ]),
    roster: ['G', 'P1', 'P2', 'P3', 'P4', 'B1', 'B2', 'X'],
  },
  // 5v5 with an empty kickoff spot whose position has changes.
  '5v5 empty kickoff': {
    game: makeGame('5v5-2-2', 20, { gk: 'G', s0: 'P1', s1: 'P2', s2: 'P3', s3: null }, [
      sub('s3', 10, 'B1'),
      sub('s3', 25, 'P1'),
      sub('s0', 20, 'B2'),
      sub('s0', 30, 'B3'),
      sub('s1', 25, 'P3'),
      sub('s2', 25, 'B1'),
    ]),
    roster: ['G', 'P1', 'P2', 'P3', 'B1', 'B2', 'B3', 'X'],
  },
  // 8v8 2x25: three positions with three changes each.
  '8v8 chains': {
    game: makeGame('8v8-3-3-1', 25, { gk: 'G', s0: 'A', s1: 'B', s2: 'C', s3: 'D', s4: 'E', s5: 'F', s6: 'H' }, [
      sub('s0', 10, 'J'),
      sub('s0', 20, 'K'),
      sub('s0', 35, 'A'),
      sub('s3', 12, 'L'),
      sub('s3', 25, 'D'),
      sub('s3', 40, 'J'),
      sub('s6', 15, 'M'),
      sub('s6', 35, 'B'),
      sub('s6', 40, null),
      sub('s1', 35, 'K'),
    ]),
    roster: ['G', 'A', 'B', 'C', 'D', 'E', 'F', 'H', 'J', 'K', 'L', 'M', 'N'],
  },
};

/** Deterministic PRNG (mulberry32). */
const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
};

/** Seeded random 5v5/8v8 games with 0-3 changes per position, no conflicts to start with. */
function randomGames(count: number, seed: number): { game: PlanGame; roster: string[] }[] {
  const r = rng(seed);
  const out: { game: PlanGame; roster: string[] }[] = [];
  while (out.length < count) {
    const five = r() < 0.5;
    const formationId = five ? '5v5-2-2' : '8v8-3-3-1';
    const half = five ? 20 : 25;
    const slotIds = getGameSlots(formationId).map((s) => s.slotId);
    const roster = Array.from({ length: slotIds.length + 3 }, (_, i) => `p${i}`);
    const order = [...roster];
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    const starts: Record<string, string | null> = {};
    slotIds.forEach((id, i) => {
      starts[id] = r() < 0.1 ? null : order[i];
    });
    const subs: PlanSub[] = [];
    slotIds.forEach((id) => {
      const changes = r() < 0.4 ? 0 : 1 + Math.floor(r() * 3);
      const minutes = new Set<number>();
      while (minutes.size < changes) minutes.add(1 + Math.floor(r() * (2 * half - 2)));
      minutes.forEach((m) => subs.push(sub(id, m, r() < 0.08 ? null : roster[Math.floor(r() * roster.length)])));
    });
    const game = makeGame(formationId, half, starts, subs);
    if (findSimultaneityConflicts(game).length === 0 && noopRows(game) === 0) out.push({ game, roster });
  }
  return out;
}

describe('planner field: every ordered tap pair', () => {
  it.each(Object.entries(handBuilt))('%s', (name, { game, roster }) => {
    expect(findSimultaneityConflicts(game)).toEqual([]);
    expect(checkAllPairs(name, game, roster)).toEqual([]);
  });

  it('seeded random 5v5 / 8v8 games', () => {
    const problems = randomGames(150, 20261205).flatMap(({ game, roster }, i) =>
      checkAllPairs(`random #${i}`, game, roster),
    );
    expect(problems.slice(0, 10)).toEqual([]);
  });
});

/** One regression per review repro (2026-12-05), 5v5 2-2, 2x20. */
describe('planner field: review repros', () => {
  const pair = (g: PlanGame, a: FieldTap, b: FieldTap) => {
    const first = tap(g, null, a);
    return tap(g, first.selection, b);
  };
  const stintTap = (g: PlanGame, slotId: string, minute: number): FieldTap => ({
    kind: 'sub',
    slotId,
    subId: g.subs.find((s) => s.slotId === slotId && s.timeSeconds === minute * 60)!.id,
  });

  it('#1 a stint moved to an empty spot leaves "?" behind: the player who goes off still goes off', () => {
    // P1 off at 10' (B1 on), P1 back on in s1 at 20'; s3 has nobody.
    const g = makeGame('5v5-2-2', 20, { gk: 'G', s0: 'P1', s1: 'P2', s2: 'P3', s3: null }, [
      sub('s0', 10, 'B1'),
      sub('s1', 20, 'P1'),
    ]);
    const out = pair(g, stintTap(g, 's0', 10), { kind: 'starter', slotId: 's3' });
    expect(out.action.kind).toBe('move');
    expect(chain(out.game)).toBe('gk:G@0 | s0:P1@0>?@10 | s1:P2@0>P1@20 | s2:P3@0 | s3:?@0>B1@10');
    expect(findSimultaneityConflicts(out.game)).toEqual([]);
  });

  it('#1 a stint moved where a change already brings a player on at that minute is refused, never replacing it', () => {
    const g = makeGame('5v5-2-2', 20, { gk: 'G', s0: 'P1', s1: 'P2', s2: 'P3', s3: null }, [
      sub('s0', 20, 'B1'),
      sub('s3', 20, 'B2'),
    ]);
    // B2 would lose his only minutes: refused.
    expect(moveStintToSlot(g, g.subs[0].id, 's3')).toBeNull();
    // Also when B2 plays elsewhere too and would keep some minutes.
    const g2 = { ...g, subs: [...g.subs, sub('s2', 30, 'B2')] };
    expect(moveStintToSlot(g2, g2.subs[0].id, 's3')).toBeNull();
    // A "?" change there is waiting for a player: it is filled.
    const g3 = { ...g, subs: [g.subs[0], sub('s3', 20, null)] };
    expect(chain(moveStintToSlot(g3, g3.subs[0].id, 's3')!)).toBe(
      'gk:G@0 | s0:P1@0>?@20 | s1:P2@0 | s2:P3@0 | s3:?@0>B1@20',
    );
  });

  it('#1 a move that would put the player in two places is refused', () => {
    // B1 on in s0 at 10'; s3 gets its next change only at 30', but B1 is due in s1 at 20'.
    const g = makeGame('5v5-2-2', 20, { gk: 'G', s0: 'P1', s1: 'P2', s2: 'P3', s3: null }, [
      sub('s0', 10, 'B1'),
      sub('s0', 15, 'P1'),
      sub('s1', 20, 'B1'),
    ]);
    expect(moveStintToSlot(g, g.subs[0].id, 's3')).toBeNull();
  });

  it('#2 a "?" stint given to a player due on elsewhere at that minute: he moves, that change goes "?"', () => {
    const g = makeGame('5v5-2-2', 20, { gk: 'G', s0: 'P1', s1: 'P2', s2: 'P3', s3: 'B2' }, [
      sub('s2', 20, 'B1'),
      sub('s1', 30, 'P3'),
      sub('s0', 30, null),
    ]);
    const out = pair(g, stintTap(g, 's0', 30), { kind: 'starter', slotId: 's2' });
    expect(out.action.kind).toBe('give');
    expect(chain(out.game)).toBe('gk:G@0 | s0:P1@0>P3@30 | s1:P2@0>?@30 | s2:P3@0>B1@20 | s3:B2@0');
    expect(findSimultaneityConflicts(out.game)).toEqual([]);
  });

  it('#3 a starter moved to an empty spot: his return change goes "?", nobody overstays', () => {
    // P1 off at 10' (B1), back at 25'; B1 also due on in s2 at 30'.
    const g = makeGame('5v5-2-2', 20, { gk: 'G', s0: 'P1', s1: 'P2', s2: 'P3', s3: null }, [
      sub('s0', 10, 'B1'),
      sub('s0', 25, 'P1'),
      sub('s2', 30, 'B1'),
    ]);
    const out = pair(g, { kind: 'starter', slotId: 's0' }, { kind: 'starter', slotId: 's3' });
    expect(out.action.kind).toBe('assign');
    expect(chain(out.game)).toBe('gk:G@0 | s0:?@0>B1@10>?@25 | s1:P2@0 | s2:P3@0>B1@30 | s3:P1@0');
    expect(findSimultaneityConflicts(out.game)).toEqual([]);
  });

  it('#4 a stint and a field player swap whole games in either order; nobody drops out', () => {
    // P1 off 10'-30'; B1 on in s1 15'-25'.
    const g = makeGame('5v5-2-2', 20, { gk: 'G', s0: 'P1', s1: 'P2', s2: 'P3', s3: 'B2' }, [
      sub('s0', 10, 'X'),
      sub('s0', 30, 'P1'),
      sub('s1', 15, 'B1'),
      sub('s1', 25, 'P2'),
    ]);
    const ab = pair(g, stintTap(g, 's1', 15), { kind: 'starter', slotId: 's0' });
    const ba = pair(g, { kind: 'starter', slotId: 's0' }, stintTap(g, 's1', 15));
    expect(ab.action).toEqual({ kind: 'swap', playerAId: 'B1', playerBId: 'P1' });
    expect(chain(ab.game)).toBe(chain(ba.game));
    expect(chain(ab.game)).toBe('gk:G@0 | s0:B1@0>X@10>B1@30 | s1:P2@0>P1@15>P2@25 | s2:P3@0 | s3:B2@0');
  });

  it('#5 a selection reads the live stint: after Sub… changes its player, a swap uses the new one', () => {
    const g = makeGame('5v5-2-2', 20, { gk: 'G', s0: 'P1', s1: 'P2', s2: 'P3', s3: 'B2' }, [
      sub('s0', 10, 'B1'),
      sub('s1', 20, 'X'),
    ]);
    const selected = tap(g, null, stintTap(g, 's0', 10)).selection;
    const edited = { ...g, subs: g.subs.map((s) => (s.slotId === 's0' ? { ...s, inPlayerId: 'B2x' } : s)) };
    expect(resolveFieldTap(edited, selected, stintTap(edited, 's1', 20), { ...OPTS, firstEmptySlotId: null })).toEqual({
      kind: 'swap',
      playerAId: 'B2x',
      playerBId: 'X',
    });
    // A stint removed meanwhile (undo) selects nothing: the next tap only selects.
    const removed = { ...g, subs: g.subs.filter((s) => s.slotId !== 's0') };
    expect(resolveFieldTap(removed, selected, { kind: 'starter', slotId: 's2' }, { ...OPTS, firstEmptySlotId: null })).toEqual({
      kind: 'select',
      selection: { type: 'slot', slotId: 's2' },
    });
  });

  it('#6 giving a stint to a player who comes back later in that position merges the do-nothing change', () => {
    // From the bench strip ("Already in this game"): X's 20' change goes to P1, who returns at 30'.
    const g = makeGame('5v5-2-2', 20, { gk: 'G', s0: 'P1', s1: 'P2', s2: 'P3', s3: 'B2' }, [
      sub('s0', 10, 'B1'),
      sub('s0', 20, 'X'),
      sub('s0', 30, 'P1'),
    ]);
    const out = pair(g, stintTap(g, 's0', 20), { kind: 'bench', playerId: 'P1' });
    expect(out.action.kind).toBe('give');
    expect(chain(out.game)).toBe('gk:G@0 | s0:P1@0>B1@10>P1@20 | s1:P2@0 | s2:P3@0 | s3:B2@0');
    expect(out.game.subs).toHaveLength(2);
  });

  it('a field player then a "?" stint fills it, like the other order', () => {
    const g = makeGame('5v5-2-2', 20, { gk: 'G', s0: 'P1', s1: 'P2', s2: 'P3', s3: 'B2' }, [
      sub('s2', 20, 'B1'),
      sub('s0', 30, null),
    ]);
    const ab = pair(g, stintTap(g, 's0', 30), { kind: 'starter', slotId: 's2' });
    const ba = pair(g, { kind: 'starter', slotId: 's2' }, stintTap(g, 's0', 30));
    expect(ba.action).toEqual({ kind: 'give', subId: g.subs[1].id, playerId: 'P3' });
    expect(chain(ba.game)).toBe(chain(ab.game));
  });
});
