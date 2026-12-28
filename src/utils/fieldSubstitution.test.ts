import {
  applyPlannedPairs,
  benchSwapChange,
  freeBenchSpot,
  joinNames,
  placeOnOccupiedSpot,
  plannedChangeMessage,
  positionsKey,
  revertChange,
} from './fieldSubstitution';
import { createInstance } from 'i18next';
import fi from '../../public/locales/fi/common.json';
import type { Player } from '@/types';
import type { SubSlot } from './formations';

const p = (id: string, relX?: number, relY?: number, extra: Partial<Player> = {}): Player => ({
  id,
  name: id,
  ...(relX !== undefined ? { relX } : {}),
  ...(relY !== undefined ? { relY } : {}),
  ...extra,
});

const SLOTS: SubSlot[] = [
  { relX: 0.96, relY: 0.3, positionLabel: 'ST' },
  { relX: 0.96, relY: 0.5, positionLabel: 'CM' },
  { relX: 0.96, relY: 0.7, positionLabel: 'CB' },
];

const pos = (players: Player[], id: string) => {
  const found = players.find((x) => x.id === id);
  return found ? { relX: found.relX, relY: found.relY } : undefined;
};

describe('fieldSubstitution', () => {
  describe('joinNames', () => {
    it('joins Finnish-style with the given "and"', () => {
      expect(joinNames([], 'ja')).toBe('');
      expect(joinNames(['Aino'], 'ja')).toBe('Aino');
      expect(joinNames(['Aino', 'Veeti'], 'ja')).toBe('Aino ja Veeti');
      expect(joinNames(['Aino', 'Veeti', 'Iida'], 'and')).toBe('Aino, Veeti and Iida');
    });
  });

  describe('freeBenchSpot', () => {
    it('takes the first free sub slot from the top', () => {
      const players = [p('a', 0.96, 0.3)];
      expect(freeBenchSpot(players, SLOTS)).toEqual({ relX: 0.96, relY: 0.5 });
    });

    it('falls back to a free place on the sideline when every slot is taken', () => {
      const players = SLOTS.map((s, i) => p(`s${i}`, s.relX, s.relY));
      const spot = freeBenchSpot(players, SLOTS);
      expect(spot.relX).toBeGreaterThan(0.955);
      expect(players.some((x) => Math.abs((x.relY ?? 0) - spot.relY) < 0.04)).toBe(false);
    });
  });

  describe('benchSwapChange (C9)', () => {
    /** @critical */
    it('describes a bench <-> field swap with the bench player as "in", whichever was tapped first', () => {
      const players = [p('field', 0.5, 0.5), p('bench', 0.96, 0.3)];
      for (const [a, b] of [['bench', 'field'], ['field', 'bench']]) {
        const change = benchSwapChange(players, a, b);
        expect(change).not.toBeNull();
        expect(change!.inIds).toEqual(['bench']);
        expect(change!.outIds).toEqual(['field']);
        expect(change!.after).toEqual([
          { id: 'bench', relX: 0.5, relY: 0.5 },
          { id: 'field', relX: 0.96, relY: 0.3 },
        ]);
      }
    });

    it('is no sub when both are on the pitch or both on the bench', () => {
      expect(benchSwapChange([p('a', 0.3, 0.5), p('b', 0.6, 0.5)], 'a', 'b')).toBeNull();
      expect(benchSwapChange([p('a', 0.96, 0.3), p('b', 0.96, 0.5)], 'a', 'b')).toBeNull();
      expect(benchSwapChange([p('a', 0.96, 0.3)], 'a', 'missing')).toBeNull();
    });
  });

  describe('placeOnOccupiedSpot (C10)', () => {
    /** @critical */
    it('puts a bench player in the occupant\'s spot and the occupant in the bench player\'s slot', () => {
      const players = [p('onni', 0.75, 0.5), p('iida', 0.96, 0.7)];
      const result = placeOnOccupiedSpot(players, p('iida'), { relX: 0.75, relY: 0.5 }, SLOTS);
      expect(result).not.toBeNull();
      expect(pos(result!.players, 'iida')).toEqual({ relX: 0.75, relY: 0.5 });
      expect(pos(result!.players, 'onni')).toEqual({ relX: 0.96, relY: 0.7 });
      expect(result!.change).toMatchObject({ inIds: ['iida'], outIds: ['onni'] });
    });

    it('sends the occupant to a free bench slot when the placed player was not on the field yet', () => {
      const players = [p('onni', 0.75, 0.5), p('aino', 0.96, 0.3)];
      const result = placeOnOccupiedSpot(players, p('iida'), { relX: 0.75, relY: 0.5 }, SLOTS);
      expect(pos(result!.players, 'iida')).toEqual({ relX: 0.75, relY: 0.5 });
      expect(pos(result!.players, 'onni')).toEqual({ relX: 0.96, relY: 0.5 });
      expect(result!.players).toHaveLength(3);
      expect(result!.change!.before).toContainEqual({ id: 'iida', absent: true });
    });

    it('swaps two pitch players without calling it a sub', () => {
      const players = [p('onni', 0.75, 0.5), p('helmi', 0.25, 0.5)];
      const result = placeOnOccupiedSpot(players, p('helmi'), { relX: 0.75, relY: 0.5 }, SLOTS);
      expect(pos(result!.players, 'helmi')).toEqual({ relX: 0.75, relY: 0.5 });
      expect(pos(result!.players, 'onni')).toEqual({ relX: 0.25, relY: 0.5 });
      expect(result!.change).toBeNull();
    });

    it('is not an occupied spot when nobody on the pitch stands exactly there', () => {
      const players = [p('onni', 0.75, 0.5)];
      expect(placeOnOccupiedSpot(players, p('iida'), { relX: 0.7, relY: 0.5 }, SLOTS)).toBeNull();
      // A bench slot is not a pitch spot.
      expect(placeOnOccupiedSpot([p('x', 0.96, 0.3)], p('iida'), { relX: 0.96, relY: 0.3 }, SLOTS)).toBeNull();
    });
  });

  describe('applyPlannedPairs (C5)', () => {
    const lineup = ['gk', 'eetu', 'helmi', 'aino', 'veeti', 'iida'];

    /** @critical */
    it('puts each in-player on the out-player\'s spot and the out-players on the bench', () => {
      const players = [
        p('gk', 0.5, 0.95), p('eetu', 0.5, 0.75), p('helmi', 0.25, 0.5),
        p('aino', 0.96, 0.3), p('veeti', 0.96, 0.5),
      ];
      const result = applyPlannedPairs(players, [
        { inPlayerId: 'aino', outPlayerId: 'eetu' },
        { inPlayerId: 'veeti', outPlayerId: 'helmi' },
      ], lineup, SLOTS);
      expect(result).not.toBeNull();
      expect(pos(result!.players, 'aino')).toEqual({ relX: 0.5, relY: 0.75 });
      expect(pos(result!.players, 'veeti')).toEqual({ relX: 0.25, relY: 0.5 });
      expect(pos(result!.players, 'eetu')).toEqual({ relX: 0.96, relY: 0.3 });
      expect(pos(result!.players, 'helmi')).toEqual({ relX: 0.96, relY: 0.5 });
      expect(result!.change.inIds).toEqual(['aino', 'veeti']);
      expect(result!.change.outIds).toEqual(['eetu', 'helmi']);
    });

    it('skips a pair whose in-player is absent or whose out-player left the pitch', () => {
      const players = [p('eetu', 0.5, 0.75), p('helmi', 0.25, 0.5), p('aino', 0.96, 0.3), p('veeti', 0.96, 0.5)];
      const result = applyPlannedPairs(players, [
        { inPlayerId: 'ghost', outPlayerId: 'eetu' }, // not in the lineup
        { inPlayerId: 'aino', outPlayerId: 'veeti' }, // out-player is on the bench
        { inPlayerId: 'veeti', outPlayerId: 'eetu' }, // applies
      ], [...lineup], SLOTS);
      expect(result!.change.inIds).toEqual(['veeti']);
      expect(pos(result!.players, 'veeti')).toEqual({ relX: 0.5, relY: 0.75 });
      expect(pos(result!.players, 'eetu')).toEqual({ relX: 0.96, relY: 0.5 });
      expect(pos(result!.players, 'helmi')).toEqual({ relX: 0.25, relY: 0.5 });
    });

    /** @critical - "Make the sub" used to do nothing for a planned position swap. */
    it('carries out a pure position swap: both move, nobody comes on or goes off, and it can be undone', () => {
      const players = [p('eetu', 0.25, 0.75), p('helmi', 0.75, 0.75), p('aino', 0.96, 0.3)];
      const result = applyPlannedPairs(players, [
        { inPlayerId: 'helmi', outPlayerId: 'eetu' },
        { inPlayerId: 'eetu', outPlayerId: 'helmi' },
      ], lineup, SLOTS)!;
      expect(pos(result.players, 'helmi')).toEqual({ relX: 0.25, relY: 0.75 });
      expect(pos(result.players, 'eetu')).toEqual({ relX: 0.75, relY: 0.75 });
      expect(result.change).toMatchObject({ inIds: [], outIds: [] });
      expect(revertChange(result.players, result.change)).toEqual(players);
    });

    it('fills the empty place a pair names', () => {
      const players = [p('eetu', 0.25, 0.75), p('aino', 0.96, 0.3)];
      const result = applyPlannedPairs(players, [
        { inPlayerId: 'aino', outPlayerId: null, spot: { relX: 0.5, relY: 0.5 } },
      ], lineup, SLOTS)!;
      expect(pos(result.players, 'aino')).toEqual({ relX: 0.5, relY: 0.5 });
      expect(result.change).toMatchObject({ inIds: ['aino'], outIds: [] });
    });

    it('returns null when nothing would move', () => {
      const players = [p('eetu', 0.96, 0.75), p('aino', 0.96, 0.3)];
      expect(applyPlannedPairs(players, [{ inPlayerId: 'aino', outPlayerId: 'eetu' }], lineup, SLOTS)).toBeNull();
      expect(applyPlannedPairs(players, [{ inPlayerId: 'veeti', outPlayerId: null }], lineup, SLOTS)).toBeNull();
    });

    it('brings on an in-player who was not on the field at all', () => {
      const players = [p('eetu', 0.5, 0.75)];
      const result = applyPlannedPairs(players, [{ inPlayerId: 'aino', outPlayerId: 'eetu' }], lineup, SLOTS, [p('aino')]);
      expect(pos(result!.players, 'aino')).toEqual({ relX: 0.5, relY: 0.75 });
      expect(pos(result!.players, 'eetu')).toEqual({ relX: 0.96, relY: 0.3 });
    });

    it('carries out a chain whatever order its rows come in', () => {
      // A (bench) on for B at LM, B on for C at RM.
      const players = [p('b', 0.25, 0.5), p('c', 0.75, 0.5), p('a', 0.96, 0.5)];
      const result = applyPlannedPairs(players, [
        { inPlayerId: 'b', outPlayerId: 'c' },
        { inPlayerId: 'a', outPlayerId: 'b' },
      ], ['a', 'b', 'c'], SLOTS);
      expect(pos(result!.players, 'a')).toEqual({ relX: 0.25, relY: 0.5 });
      expect(pos(result!.players, 'b')).toEqual({ relX: 0.75, relY: 0.5 });
      expect(pos(result!.players, 'c')).toEqual({ relX: 0.96, relY: 0.5 });
      expect(result!.change.inIds).toEqual(['a']);
    });
  });

  describe('revertChange (Kumoa)', () => {
    /** @critical */
    it('restores only the positions the change moved', () => {
      const before = [p('field', 0.5, 0.5), p('bench', 0.96, 0.3), p('other', 0.2, 0.2)];
      const change = benchSwapChange(before, 'bench', 'field')!;
      const after = [p('field', 0.96, 0.3), p('bench', 0.5, 0.5), p('other', 0.3, 0.3)];
      const reverted = revertChange(after, change)!;
      expect(pos(reverted, 'field')).toEqual({ relX: 0.5, relY: 0.5 });
      expect(pos(reverted, 'bench')).toEqual({ relX: 0.96, relY: 0.3 });
      expect(pos(reverted, 'other')).toEqual({ relX: 0.3, relY: 0.3 });
    });

    it('takes a player who was not on the field back off it', () => {
      const players = [p('onni', 0.75, 0.5)];
      const { players: after, change } = placeOnOccupiedSpot(players, p('iida'), { relX: 0.75, relY: 0.5 }, SLOTS)!;
      const reverted = revertChange(after, change!)!;
      expect(reverted.map((x) => x.id)).toEqual(['onni']);
      expect(pos(reverted, 'onni')).toEqual({ relX: 0.75, relY: 0.5 });
    });

    it('returns null when nothing is left to restore', () => {
      const before = [p('field', 0.5, 0.5), p('bench', 0.96, 0.3)];
      const change = benchSwapChange(before, 'bench', 'field')!;
      expect(revertChange(before, change)).toBeNull();
    });
  });

  it('positionsKey ignores everything but who stands where', () => {
    const a = [p('x', 0.1, 0.2, { isGoalie: true }), p('y', 0.3, 0.4)];
    const b = [p('y', 0.3, 0.4), p('x', 0.1, 0.2, { name: 'renamed' })];
    expect(positionsKey(a)).toBe(positionsKey(b));
    expect(positionsKey(a)).not.toBe(positionsKey([p('x', 0.1, 0.2), p('y', 0.3, 0.5)]));
  });
});

describe('plannedChangeMessage', () => {
  it('names who came on and who only changed position, in the owner\'s wording', async () => {
    const i18n = createInstance();
    await i18n.init({ lng: 'fi', resources: { fi: { translation: fi } }, interpolation: { escapeValue: false } });
    const say = (cameOn: string[], moved: string[]) => plannedChangeMessage(i18n.t, cameOn, moved);
    expect(say(['Iivari'], [])).toBe('Vaihto tehty: Iivari kentälle');
    expect(say(['Iivari'], ['Bertta'])).toBe('Vaihto tehty: Iivari kentälle, Bertta uuteen paikkaan');
    expect(say(['Iivari', 'Kaapo'], ['Bertta', 'Aino', 'Leo'])).toBe(
      'Vaihto tehty: Iivari ja Kaapo kentälle, Bertta, Aino ja Leo uuteen paikkaan',
    );
    expect(say([], ['Bertta', 'Aino'])).toBe('Paikanvaihto tehty: Bertta ja Aino');
  });
});
