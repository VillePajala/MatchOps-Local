/**
 * Editing and removing ONE planned change (the sub sheet's edit mode).
 * @critical - an edit must never lose or duplicate another change silently
 */
import { editPlannedSub, openingMinute, removePlannedSub } from './editSub';
import { findSimultaneityConflicts } from './conflicts';
import type { PlanGame, PlanSub } from './types';

const sub = (id: string, slotId: string, minute: number, inPlayerId: string | null): PlanSub => ({
  id,
  slotId,
  timeSeconds: minute * 60,
  inPlayerId,
});

/** 2 x 25 min; s0 Elias, s1 Leo, s2 Vilho start; Sampo and Aino come on in s0. */
const game = (subs: PlanSub[], over: Partial<PlanGame> = {}): PlanGame => ({
  id: 'g1',
  label: 'Peli 1',
  formationId: '5v5-2-2',
  numberOfPeriods: 2,
  periodMinutes: 25,
  included: true,
  startingSlots: [
    { slotId: 'gk', playerId: 'lumi' },
    { slotId: 's0', playerId: 'elias' },
    { slotId: 's1', playerId: 'leo' },
    { slotId: 's2', playerId: 'vilho' },
    { slotId: 's3', playerId: 'eemil' },
  ],
  subs,
  ...over,
});
const chain = [sub('a', 's0', 15, 'sampo'), sub('b', 's0', 35, 'aino')];
const shape = (g: PlanGame) =>
  [...g.subs]
    .sort((x, y) => x.timeSeconds - y.timeSeconds)
    .map((s) => `${s.id}:${s.slotId}:${s.timeSeconds / 60}:${s.inPlayerId}`);

describe('editPlannedSub', () => {
  it('changes minute and player as one step, keeping the id and every other change', () => {
    const g = game(chain);
    const r = editPlannedSub(g, 'a', { minute: 20, playerId: 'hilla' })!;
    expect(r).toMatchObject({ block: null, swap: null, leavesOpen: null, dropped: [], overlap: null });
    expect(shape(r.game)).toEqual(['a:s0:20:hilla', 'b:s0:35:aino']);
    expect(r.game.startingSlots).toEqual(g.startingSlots);
  });

  it('returns the SAME game when nothing changed (no undo step)', () => {
    const g = game(chain);
    expect(editPlannedSub(g, 'a', { minute: 15, playerId: 'sampo' })!.game).toBe(g);
  });

  it('keeps the exact seconds of an imported time while only the player changes', () => {
    const g = game([{ ...chain[0], timeSeconds: 15 * 60 + 10 }, chain[1]]);
    const r = editPlannedSub(g, 'a', { minute: 15, playerId: 'hilla' })!;
    expect(r.game.subs[0]).toEqual({ ...chain[0], timeSeconds: 910, inPlayerId: 'hilla' });
  });

  it('is null for a change that is not there any more', () => {
    expect(editPlannedSub(game([]), 'a', { minute: 15, playerId: 'sampo' })).toBeNull();
  });

  it('never replaces: a minute the position already uses is blocked and named', () => {
    const g = game(chain);
    const r = editPlannedSub(g, 'a', { minute: 35, playerId: 'sampo' })!;
    expect(r.block).toEqual({ reason: 'minuteTaken', by: chain[1] });
    expect(r.game).toBe(g);
    // The same minute in ANOTHER position is fine.
    const other = game([...chain, sub('c', 's1', 20, 'hilla')]);
    expect(editPlannedSub(other, 'a', { minute: 20, playerId: 'sampo' })!.block).toBeNull();
  });

  it('moves past a later change: that one keeps its minute, only the order turns', () => {
    const r = editPlannedSub(game(chain), 'a', { minute: 38, playerId: 'sampo' })!;
    expect(r.dropped).toEqual([]);
    expect(shape(r.game)).toEqual(['b:s0:35:aino', 'a:s0:38:sampo']);
  });

  it('names a later return that would do nothing after the move', () => {
    // Elias -> 15' Sampo -> 35' Elias back. Sampo moved to 40': Elias never left at 35'.
    const back = sub('b', 's0', 35, 'elias');
    const r = editPlannedSub(game([chain[0], back]), 'a', { minute: 40, playerId: 'sampo' })!;
    expect(r.dropped).toEqual([back]);
    expect(shape(r.game)).toEqual(['a:s0:40:sampo']);
  });

  it('blocks a change that would bring on whoever is there', () => {
    // The return at 35' cannot be moved to 10', where Elias still plays.
    const g = game([chain[0], sub('b', 's0', 35, 'elias')]);
    expect(editPlannedSub(g, 'b', { minute: 10, playerId: 'elias' })!.block).toEqual({
      reason: 'alreadyHere',
      playerId: 'elias',
    });
    // Same for two "nobody" changes in a row.
    const open = game([sub('a', 's0', 15, null), sub('b', 's0', 35, null)]);
    expect(editPlannedSub(open, 'b', { minute: 36, playerId: null })!.block).toEqual({
      reason: 'alreadyHere',
      playerId: null,
    });
  });

  it('swaps whole games with a player who is on elsewhere, and says so', () => {
    const r = editPlannedSub(game(chain), 'a', { minute: 15, playerId: 'leo' })!;
    expect(r.swap).toEqual({ playerId: 'leo', otherId: 'sampo', laterMinute: null });
    expect(r.game.startingSlots.find((s) => s.slotId === 's1')?.playerId).toBe('sampo');
    expect(shape(r.game)).toEqual(['a:s0:15:leo', 'b:s0:35:aino']);
  });

  it('says so also when only another CHANGE is swapped, with the minute they come on', () => {
    const g = game([chain[0], sub('c', 's1', 30, 'hilla')]);
    const r = editPlannedSub(g, 'a', { minute: 15, playerId: 'hilla' })!;
    expect(r.swap).toEqual({ playerId: 'hilla', otherId: 'sampo', laterMinute: 30 });
    expect(shape(r.game)).toEqual(['a:s0:15:hilla', 'c:s1:30:sampo']);
    expect(findSimultaneityConflicts(r.game)).toEqual([]);
  });

  it('a starter who has already come off just comes on, no swap', () => {
    const g = game([sub('c', 's1', 10, 'hilla'), chain[0]]);
    const r = editPlannedSub(g, 'a', { minute: 15, playerId: 'leo' })!;
    expect(r.swap).toBeNull();
    expect(shape(r.game)).toEqual(['c:s1:10:hilla', 'a:s0:15:leo']);
  });

  it('warns about two places at once but lets it be saved (moving two linked changes)', () => {
    // Elias goes s0 -> s1 at 15'. Moving the s0 change later leaves him in both.
    const g = game([chain[0], sub('c', 's1', 15, 'elias')]);
    const r = editPlannedSub(g, 'a', { minute: 20, playerId: 'sampo' })!;
    expect(r.block).toBeNull();
    expect(r.overlap).toMatchObject({ playerId: 'elias', overlapStartSeconds: 900, overlapEndSeconds: 1200 });
    // The second linked change then clears it.
    const fixed = editPlannedSub(r.game, 'c', { minute: 20, playerId: 'elias' })!;
    expect(fixed.overlap).toBeNull();
    expect(shape(fixed.game).sort()).toEqual(['a:s0:20:sampo', 'c:s1:20:elias']);
  });

  it('an empty change given to a player from the field says the old position is left open', () => {
    const g = game([sub('a', 's0', 15, null)]);
    const r = editPlannedSub(g, 'a', { minute: 15, playerId: 'leo' })!;
    expect(r.leavesOpen).toBe('leo');
    expect(r.swap).toBeNull();
    expect(r.game.subs.filter((s) => s.slotId === 's1')).toEqual([
      expect.objectContaining({ timeSeconds: 900, inPlayerId: null }),
    ]);
  });

  it('refuses what the planner refuses', () => {
    // Leo comes on in s1's place later (s2 at 30'): an empty change cannot swap with anyone.
    const g = game([sub('a', 's0', 15, null), sub('c', 's2', 30, 'hilla')]);
    const r = editPlannedSub(g, 'a', { minute: 15, playerId: 'hilla' })!;
    // ... so the reason says when she comes on, not to swap.
    expect(r.block).toEqual({
      reason: 'refused',
      refusal: { reason: 'comesOnLater', minute: 30, playerId: 'hilla' },
    });
    expect(r.game).toBe(g);
  });

  it('a change at or past the final whistle must come inside the game', () => {
    const g = game([sub('a', 's0', 55, 'sampo')]);
    expect(editPlannedSub(g, 'a', { minute: 55, playerId: 'sampo' })!.block).toEqual({ reason: 'afterEnd', endMinute: 50 });
    expect(editPlannedSub(g, 'a', { minute: 50, playerId: 'sampo' })!.block?.reason).toBe('afterEnd');
    expect(shape(editPlannedSub(g, 'a', { minute: 49, playerId: 'sampo' })!.game)).toEqual(['a:s0:49:sampo']);
  });

  it('half-time and the minutes beside it are ordinary minutes', () => {
    for (const minute of [24, 25, 26]) {
      expect(shape(editPlannedSub(game(chain), 'a', { minute, playerId: 'sampo' })!.game)).toEqual([
        `a:s0:${minute}:sampo`,
        'b:s0:35:aino',
      ]);
    }
  });

  /** Random plans, every minute and player: nothing else is ever lost, moved or doubled unsaid. */
  it('property: other changes keep id, position and minute; every loss is named; no new overlap goes unsaid', () => {
    let seed = 7;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    const names = ['lumi', 'elias', 'leo', 'vilho', 'eemil', 'sampo', 'aino', 'hilla'];
    let saved = 0;
    for (let round = 0; round < 1500; round++) {
      const used = new Set<string>();
      const subs: PlanSub[] = [];
      for (let i = 0; i < 1 + rnd(5); i++) {
        const slotId = `s${rnd(4)}`;
        const minute = 1 + rnd(49);
        if (used.has(slotId + minute)) continue;
        used.add(slotId + minute);
        subs.push(sub(`x${i}`, slotId, minute, rnd(8) === 0 ? null : names[rnd(names.length)]));
      }
      const g = game(subs);
      const target = subs[rnd(subs.length)];
      const edit = { minute: 1 + rnd(49), playerId: rnd(2) ? target.inPlayerId : names[rnd(names.length)] };
      const r = editPlannedSub(g, target.id, edit)!;
      if (r.block) {
        expect(r.game).toBe(g);
        continue;
      }
      saved += 1;
      const after = new Map(r.game.subs.map((s) => [s.id, s]));
      expect(after.size).toBe(r.game.subs.length);
      expect(after.get(target.id)).toEqual({
        ...target,
        timeSeconds: edit.minute * 60,
        inPlayerId: edit.playerId,
      });
      const dropped = new Set(r.dropped.map((s) => s.id));
      for (const s of subs) {
        if (s.id === target.id) continue;
        const now = after.get(s.id);
        expect(now === undefined).toBe(dropped.has(s.id));
        if (!now) continue;
        expect([now.slotId, now.timeSeconds]).toEqual([s.slotId, s.timeSeconds]);
        if (now.inPlayerId !== s.inPlayerId) expect(r.swap ?? r.leavesOpen).not.toBeNull();
      }
      // A new row appears only for the position an empty change took its player from.
      if (r.game.subs.some((s) => !subs.some((o) => o.id === s.id))) expect(r.leavesOpen).not.toBeNull();
      if (JSON.stringify(r.game.startingSlots) !== JSON.stringify(g.startingSlots)) expect(r.swap).not.toBeNull();
      if (findSimultaneityConflicts(r.game).length > findSimultaneityConflicts(g).length) expect(r.overlap).not.toBeNull();
      const minutes = r.game.subs.map((s) => `${s.slotId}@${s.timeSeconds}`);
      expect(new Set(minutes).size).toBe(minutes.length);
    }
    expect(saved).toBeGreaterThan(500);
  });
});

describe('a refused "?" change', () => {
  it('never tells to swap players: the player comes on elsewhere later, or is in two places already', () => {
    const names = ['lumi', 'elias', 'leo', 'vilho', 'eemil', 'sampo', 'aino', 'hilla'];
    let refused = 0;
    // One "?" change against every pair of changes elsewhere, for every player.
    for (const [m1, m2] of [[10, 30], [20, 30], [30, 40], [20, 20], [5, 45]]) {
      for (const p1 of names) {
        for (const p2 of names) {
          const g = game([sub('a', 's0', 20, null), sub('b', 's1', m1, p1), sub('c', 's2', m2, p2)]);
          for (const playerId of names) {
            const block = editPlannedSub(g, 'a', { minute: 20, playerId })!.block;
            if (block?.reason !== 'refused') continue;
            refused += 1;
            expect(['comesOnLater', 'inTwoPlaces']).toContain(block.refusal.reason);
          }
        }
      }
    }
    expect(refused).toBeGreaterThan(50);
  });
});

describe('removePlannedSub', () => {
  it('takes out the one change and leaves the rest', () => {
    const r = removePlannedSub(game(chain), 'a');
    expect(r.removed).toEqual([chain[0]]);
    expect(shape(r.game)).toEqual(['b:s0:35:aino']);
  });

  it('names the later change that goes with it', () => {
    const back = sub('b', 's0', 35, 'elias');
    const r = removePlannedSub(game([chain[0], back]), 'a');
    expect(r.removed).toEqual([chain[0], back]);
    expect(r.game.subs).toEqual([]);
  });

  it('does nothing for an unknown id', () => {
    const g = game(chain);
    expect(removePlannedSub(g, 'zz')).toEqual({ game: g, removed: [] });
  });
});

describe('openingMinute', () => {
  it('is the usual minute while it is free, else 5 min after the last change', () => {
    expect(openingMinute(game([]), 's0', 25, 49)).toBe(25);
    expect(openingMinute(game([sub('a', 's0', 25, 'sampo')]), 's0', 25, 49)).toBe(30);
    expect(openingMinute(game([sub('a', 's0', 25, 'sampo'), sub('b', 's0', 35, 'aino')]), 's0', 25, 49)).toBe(40);
    // Another position's change does not count.
    expect(openingMinute(game([sub('a', 's1', 25, 'sampo')]), 's0', 25, 49)).toBe(25);
  });

  it('takes the nearest free minute at the end of the game', () => {
    expect(openingMinute(game([sub('a', 's0', 25, 'sampo'), sub('b', 's0', 49, 'aino')]), 's0', 25, 49)).toBe(48);
  });
});
