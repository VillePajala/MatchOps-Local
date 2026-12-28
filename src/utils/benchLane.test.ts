/**
 * The match field's layout beside the bench (S1): one pitch rectangle, the
 * order and places of the bench, and names that stay in the lane.
 * @critical every tap on the match field lands through this
 */
import {
  BENCH_LANE_PX, BENCH_UNIT_PX, benchOrder, benchSlotLabels, fitBenchName, heldPlaces, layoutBench, markingDepth,
  matchPitch, type BenchTurn,
} from './benchLane';
import type { Player } from '@/types';

const disc = (id: string, relX: number, relY: number): Player => ({ id, name: id, relX, relY }) as Player;
/** The field area at the four usable sizes of the spec. */
const AREAS: Array<[number, number]> = [[360, 498], [390, 567], [412, 671], [360, 372]];

describe('matchPitch', () => {
  it.each([
    [360, 498, { x: 0, y: 0, w: 304, h: 498 }],
    [390, 567, { x: 0, y: 0, w: 334, h: 567 }],
    [412, 671, { x: 0, y: 24, w: 356, h: 623 }], // too tall: equal grass above and below
    [360, 372, { x: 0, y: 0, w: 304, h: 372 }],
  ])('at %i x %i is as in the spec', (W, H, pitch) => {
    expect(matchPitch(W, H, true)).toEqual(pitch);
  });

  it('takes the whole width without a bench, and is never longer than 1.75 x its width', () => {
    expect(matchPitch(360, 498, false)).toEqual({ x: 0, y: 0, w: 360, h: 498 });
    const tall = matchPitch(360, 900, false);
    expect(tall.h).toBe(630);
    expect(tall.y).toBe(135);
  });

  it('keeps the penalty area a real one: as deep against its width as on 105 x 68 m', () => {
    const deep = (W: number, H: number) => {
      const pitch = matchPitch(W, H, true);
      return (0.18 * markingDepth(pitch) * pitch.h) / pitch.w;
    };
    expect(deep(360, 498)).toBeCloseTo(0.278, 3);
    expect(deep(412, 671)).toBeCloseTo(0.278, 3);
  });
});

describe('the bench', () => {
  const turn = (minute: number): BenchTurn => ({ minute, status: 'planned' });

  it('has who comes on next first and no change last, ties as the plan has them', () => {
    const players = [disc('a', 0.96, 0.2), disc('field', 0.5, 0.5), disc('b', 0.96, 0.3), disc('c', 0.96, 0.1), disc('d', 0.96, 0.05)];
    const turns = new Map([['b', turn(10)], ['field', turn(12)], ['a', turn(12)]]);
    expect(benchOrder(players, turns)).toEqual(['b', 'a', 'd', 'c']);
    expect(benchOrder(players, undefined)).toEqual(['d', 'c', 'a', 'b']);
  });

  it('counts everyone the app counts as a substitute, wherever off the pitch they were stored', () => {
    const players = [disc('left', 0.02, 0.5), disc('right', 1, 0.6), disc('wide', 0.95, 0.5), { ...disc('none', 0, 0), relX: undefined }];
    expect(benchOrder(players, undefined)).toEqual(['left', 'right']);
  });

  it('holds its places while a player is moved; a newcomer takes the one that was left', () => {
    expect(heldPlaces(['a', 'b', 'c'], ['c', 'b', 'a'])).toEqual(['a', 'b', 'c']);
    expect(heldPlaces(['a', 'b', 'c'], ['x', 'a', 'c', 'y'])).toEqual(['a', 'x', 'c', 'y']);
    expect(heldPlaces(['a', 'b'], ['a'])).toEqual(['a', 'b']);
  });

  it('knows the position each one waits for by the slot they are stored in, closest first', () => {
    const slots = [{ relX: 0.96, relY: 0.485, positionLabel: 'LM' }, { relX: 0.96, relY: 0.555, positionLabel: 'RM' }];
    const labels = benchSlotLabels([disc('near', 0.96, 0.49), disc('exact', 0.96, 0.485), disc('nudged', 0.97, 0.6), disc('field', 0.5, 0.485)], slots);
    expect([...labels].sort()).toEqual([['exact', 'LM'], ['nudged', 'RM']]);
  });
});

describe('layoutBench', () => {
  const lay = (count: number, [W, H]: [number, number], place = false) => layoutBench(count, H, matchPitch(W, H, true), place);

  it.each(AREAS)('keeps up to nine apart and inside %i x %i, or scrolls', (W, H) => {
    for (let n = 1; n <= 12; n++) {
      const { tops, scrollMax } = lay(n, [W, H]);
      tops.slice(1).forEach((top, i) => expect(top - tops[i]).toBeGreaterThan(BENCH_UNIT_PX));
      expect(tops[0]).toBeGreaterThanOrEqual(5);
      expect(tops[n - 1] + BENCH_UNIT_PX).toBeLessThanOrEqual(H - 5 + scrollMax + 0.01);
    }
  });

  it('starts at the halfway line and grows upwards; ten scroll on the owner\'s phone, nine do not', () => {
    const phone: [number, number] = [360, 498];
    expect(lay(4, phone).tops[0]).toBe(498 / 2 + 6);
    expect(lay(7, phone).tops[0]).toBeLessThan(498 / 2);
    expect(lay(9, phone).scrollMax).toBe(0);
    expect(lay(10, phone).scrollMax).toBeGreaterThan(0);
  });

  it('finds room for "To bench" without moving anyone', () => {
    for (let n = 1; n <= 12; n++) {
      const phone: [number, number] = [360, 498];
      const bare = lay(n, phone);
      const { tops, placeTop, scrollMax } = lay(n, phone, true);
      expect(tops).toEqual(bare.tops);
      expect(tops.every((top) => Math.abs(top - placeTop!) > BENCH_UNIT_PX)).toBe(true);
      expect(placeTop!).toBeGreaterThanOrEqual(5);
      expect(placeTop! + BENCH_UNIT_PX).toBeLessThanOrEqual(493 + scrollMax + 0.01);
    }
  });
});

describe('fitBenchName', () => {
  /** About what Barlow Condensed measures. */
  const measure = (text: string, size: number) => Array.from(text).length * size * 0.42;

  it('sizes a name like a field disc does, a double name on two lines', () => {
    expect(fitBenchName('Ilma', measure)).toEqual({ lines: ['Ilma'], sizePx: 14 });
    expect(fitBenchName('Sampo-Oskari', measure)).toMatchObject({ lines: ['Sampo-', 'Oskari'] });
    expect(fitBenchName('Jonne K', measure).lines).toEqual(['Jonne K']);
    expect(fitBenchName('Aleksanteri', measure).lines).toEqual(['Aleksanteri']);
  });

  it('never runs out of the lane, whatever the name', () => {
    for (const name of ['Maximilianus', 'Wilhelmiina Hämäläinen', 'Hubertus-Aleksanteri', 'Abcdefghijklmnopqrstu', '-', 'A-', ' ']) {
      const { lines, sizePx } = fitBenchName(name, measure);
      expect(lines.length).toBeLessThanOrEqual(2);
      lines.forEach((line) => expect(measure(line, sizePx)).toBeLessThanOrEqual(BENCH_LANE_PX - 3));
    }
    expect(fitBenchName('Abcdefghijklmnopqrstu', measure).lines[0]).toMatch(/…$/);
  });
});
