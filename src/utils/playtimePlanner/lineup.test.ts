import {
  getGameSlots,
  ensureStartingSlots,
  assignPlayerToSlot,
  benchPlayerIds,
  GK_SLOT,
  clearSlotSchedule,
  clearAllPlacements,
  changeGameFormation,
  autoFillPlacements,
} from './lineup';
import { findSimultaneityConflicts } from './conflicts';
import type { PlanGame, PlanSlotAssignment } from './types';

const makeGame = (formationId: string, startingSlots: PlanSlotAssignment[] = []): PlanGame => ({
  id: 'g1',
  label: 'Game 1',
  formationId,
  numberOfPeriods: 2,
  periodMinutes: 12,
  included: true,
  startingSlots,
  subs: [],
});

describe('getGameSlots', () => {
  it('puts the goalkeeper first, then the formation field positions', () => {
    // 8v8-2-1-2-1-1 has 7 field players -> 8 slots incl. GK.
    const slots = getGameSlots('8v8-2-1-2-1-1');
    expect(slots).toHaveLength(8);
    expect(slots[0]).toEqual({ slotId: 'gk', relX: GK_SLOT.relX, relY: GK_SLOT.relY, isGoalie: true });
    expect(slots.slice(1).map((s) => s.slotId)).toEqual(['s0', 's1', 's2', 's3', 's4', 's5', 's6']);
    expect(slots.slice(1).every((s) => !s.isGoalie)).toBe(true);
  });

  it('returns just the goalkeeper for an unknown formation', () => {
    expect(getGameSlots('nope')).toEqual([
      { slotId: 'gk', relX: GK_SLOT.relX, relY: GK_SLOT.relY, isGoalie: true },
    ]);
  });
});

describe('ensureStartingSlots', () => {
  it('creates a null assignment per slot when none exist', () => {
    const slots = ensureStartingSlots(makeGame('5v5-2-2')); // 4 field + GK = 5
    expect(slots).toHaveLength(5);
    expect(slots.every((s) => s.playerId === null)).toBe(true);
  });

  it('preserves existing assignments by slot id', () => {
    const game = makeGame('5v5-2-2', [
      { slotId: 'gk', playerId: 'keeper' },
      { slotId: 's1', playerId: 'p1' },
    ]);
    const slots = ensureStartingSlots(game);
    expect(slots.find((s) => s.slotId === 'gk')?.playerId).toBe('keeper');
    expect(slots.find((s) => s.slotId === 's1')?.playerId).toBe('p1');
    expect(slots.find((s) => s.slotId === 's0')?.playerId).toBeNull();
  });

  it('drops stale assignments whose slot no longer exists in the formation', () => {
    // 3v3-1-1 has 2 field slots (s0,s1) + GK. A stale s5 must be dropped.
    const game = makeGame('3v3-1-1', [
      { slotId: 's0', playerId: 'p1' },
      { slotId: 's5', playerId: 'ghost' },
    ]);
    const slots = ensureStartingSlots(game);
    expect(slots.map((s) => s.slotId)).toEqual(['gk', 's0', 's1']);
    expect(slots.some((s) => s.playerId === 'ghost')).toBe(false);
  });
});

describe('assignPlayerToSlot', () => {
  const base: PlanSlotAssignment[] = [
    { slotId: 'gk', playerId: null },
    { slotId: 's0', playerId: null },
    { slotId: 's1', playerId: null },
  ];

  it('assigns a player to an empty slot', () => {
    const next = assignPlayerToSlot(base, 's0', 'p1');
    expect(next.find((s) => s.slotId === 's0')?.playerId).toBe('p1');
  });

  it('clears a slot with null', () => {
    const filled = assignPlayerToSlot(base, 's0', 'p1');
    const cleared = assignPlayerToSlot(filled, 's0', null);
    expect(cleared.find((s) => s.slotId === 's0')?.playerId).toBeNull();
  });

  it('moves a player out of their previous slot (one slot per player)', () => {
    const filled = assignPlayerToSlot(base, 's0', 'p1');
    const moved = assignPlayerToSlot(filled, 's1', 'p1');
    expect(moved.find((s) => s.slotId === 's0')?.playerId).toBeNull();
    expect(moved.find((s) => s.slotId === 's1')?.playerId).toBe('p1');
  });

  it('swaps are not implicit: assigning over an occupied slot keeps the displaced player off', () => {
    let slots = assignPlayerToSlot(base, 's0', 'p1');
    slots = assignPlayerToSlot(slots, 's1', 'p2');
    // Put p1 into s1 (occupied by p2): p1 leaves s0, p2 is overwritten (benched).
    slots = assignPlayerToSlot(slots, 's1', 'p1');
    expect(slots.find((s) => s.slotId === 's0')?.playerId).toBeNull();
    expect(slots.find((s) => s.slotId === 's1')?.playerId).toBe('p1');
    expect(slots.some((s) => s.playerId === 'p2')).toBe(false);
  });
});

describe('benchPlayerIds', () => {
  it('returns roster players not holding a slot', () => {
    const slots: PlanSlotAssignment[] = [
      { slotId: 'gk', playerId: 'p1' },
      { slotId: 's0', playerId: null },
      { slotId: 's1', playerId: 'p3' },
    ];
    expect(benchPlayerIds(['p1', 'p2', 'p3', 'p4'], slots)).toEqual(['p2', 'p4']);
  });

  it('returns the whole roster when nothing is assigned', () => {
    const slots: PlanSlotAssignment[] = [{ slotId: 'gk', playerId: null }];
    expect(benchPlayerIds(['a', 'b'], slots)).toEqual(['a', 'b']);
  });
});

describe('clearSlotSchedule / clearAllPlacements (empty a position / the field)', () => {
  const game = {
    id: 'g1',
    label: 'Game 1',
    formationId: '5v5-2-2',
    numberOfPeriods: 2,
    periodMinutes: 12,
    included: true,
    startingSlots: [
      { slotId: 'gk', playerId: 'a' },
      { slotId: 's0', playerId: 'b' },
    ],
    subs: [
      { id: 'x1', slotId: 'gk', timeSeconds: 300, inPlayerId: 'c' },
      { id: 'x2', slotId: 's0', timeSeconds: 600, inPlayerId: 'd' },
    ],
  };

  it('empties ONE position: its starter and its scheduled subs only', () => {
    const { startingSlots, subs } = clearSlotSchedule(game, 'gk');
    expect(startingSlots.find((s) => s.slotId === 'gk')?.playerId).toBeNull();
    expect(startingSlots.find((s) => s.slotId === 's0')?.playerId).toBe('b');
    expect(subs).toEqual([{ id: 'x2', slotId: 's0', timeSeconds: 600, inPlayerId: 'd' }]);
  });

  it('empties EVERY position and the whole sub schedule', () => {
    const { startingSlots, subs } = clearAllPlacements(game);
    expect(startingSlots.every((s) => s.playerId === null)).toBe(true);
    expect(startingSlots.length).toBeGreaterThan(0); // slots themselves remain
    expect(subs).toEqual([]);
  });
});

describe('changeGameFormation keeps a valid plan', () => {
  const base: PlanGame = {
    id: 'g', label: 'G', formationId: '8v8-3-3-1', numberOfPeriods: 2, periodMinutes: 20, included: true,
    startingSlots: ['gk', 's0', 's1', 's2', 's3', 's4', 's5', 's6'].map((slotId, i) => ({ slotId, playerId: `p${i}` })),
    subs: [
      { id: 'a', slotId: 's6', timeSeconds: 1200, inPlayerId: 'p8' },
      { id: 'b', slotId: 's1', timeSeconds: 1200, inPlayerId: 'p7' }, // p7 moves from s6 at half time
      { id: 'c', slotId: 's2', timeSeconds: 600, inPlayerId: 'p9' },
    ],
  };

  it.each(['3v3-1-1', '5v5-2-2', '8v8-2-3-2', '11v11-4-4-2'])('-> %s: every slot and sub exists, no duplicates or overlaps', (fid) => {
    expect(findSimultaneityConflicts(base)).toEqual([]);
    const out = changeGameFormation(base, fid);
    const slotIds = new Set(getGameSlots(fid).map((s) => s.slotId));
    expect(out.formationId).toBe(fid);
    expect(out.startingSlots.map((s) => s.slotId)).toEqual([...slotIds]);
    expect(out.subs.every((s) => slotIds.has(s.slotId))).toBe(true);
    const starters = out.startingSlots.map((s) => s.playerId).filter(Boolean);
    expect(new Set(starters).size).toBe(starters.length);
    expect(findSimultaneityConflicts(out)).toEqual([]);
  });
});

describe('autoFillPlacements', () => {
  const roster = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  // gk + s0..s3; s1 is taken.
  const base = makeGame('5v5-2-2', [{ slotId: 's1', playerId: 'b' }]);

  it('fills the open positions in order, the goalkeeper last', () => {
    expect(autoFillPlacements(base, roster)).toEqual([
      { slotId: 's0', playerId: 'a' },
      { slotId: 's2', playerId: 'c' },
      { slotId: 's3', playerId: 'd' },
      { slotId: 'gk', playerId: 'e' },
    ]);
  });

  it('skips the absent and anyone due to come on, but not a change at the final whistle', () => {
    const game: PlanGame = {
      ...base,
      absentIds: ['a'],
      subs: [
        { id: 'x', slotId: 's1', timeSeconds: 600, inPlayerId: 'c' },
        { id: 'y', slotId: 's1', timeSeconds: 24 * 60, inPlayerId: 'd' },
      ],
    };
    expect(autoFillPlacements(game, roster).map((p) => p.playerId)).toEqual(['d', 'e', 'f', 'g']);
  });

  it('places as many as there are, and nothing when there is nobody or no room', () => {
    expect(autoFillPlacements(base, ['a', 'b'])).toEqual([{ slotId: 's0', playerId: 'a' }]);
    expect(autoFillPlacements(base, ['b'])).toEqual([]);
    const full = makeGame('5v5-2-2', ['gk', 's0', 's1', 's2', 's3'].map((slotId, i) => ({ slotId, playerId: roster[i] })));
    expect(autoFillPlacements(full, roster)).toEqual([]);
  });
});
