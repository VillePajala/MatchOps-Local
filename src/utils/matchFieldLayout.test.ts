/**
 * Where the match field draws the players and the subs, and what a point on
 * the canvas is stored as.
 *
 * @critical what is pressed has to be what is painted, and nothing that is
 * stored may change because of how it is drawn.
 */
import {
  assignRailSlots,
  computeSubRail,
  fieldX,
  fitSubName,
  formationWidth,
  isOnBench,
  looseSubSpots,
  SUB_RAIL_RADIUS,
  SUB_ZONE_PX,
} from './matchFieldLayout';
import { FORMATION_PRESETS, getPresetById } from '@/config/formationPresets';
import { generateSubSlots, type SubSlot } from '@/utils/formations';
import { isSidelinePosition } from '@/utils/positionLabels';
import type { Player } from '@/types';

const widthOf = (id: string) => formationWidth(getPresetById(id)!.positions);
const rightmost = (id: string) => Math.max(...getPresetById(id)!.positions.map((p) => p.relX));
/** The subs' amber ring, outside the disc. */
const RING = 1.5 + 0.75;
const player = (id: string, relX: number, relY: number): Player => ({ id, name: id, relX, relY });

describe('fieldX', () => {
  it('is the plain field while nobody is on the bench', () => {
    const xs = fieldX(360, false, widthOf('11v11-4-4-2'));
    for (const relX of [0, 0.18, 0.5, 0.93, 1]) {
      expect(xs.toX(relX)).toBe(relX * 360);
      expect(xs.toRel(relX * 360)).toBeCloseTo(relX);
    }
  });

  /** The widths the owner approved on their phone. */
  it.each([['8v8-2-1-2-1-1', 264], ['5v5-2-2', 264], ['8v8-3-2-2', 264], ['8v8-3-3-1', 264], ['11v11-4-4-2', 272], ['11v11-4-3-3', 272], ['11v11-3-5-2', 280]])(
    '%s: the outermost player is at %i px on a 360 px phone', (id, x) => {
      expect(fieldX(360, true, widthOf(id)).toX(rightmost(id))).toBeCloseTo(x);
    },
  );

  it.each(FORMATION_PRESETS.map((p) => p.id))('%s: is never drawn wider than it is, on any screen', (id) => {
    for (const W of [320, 360, 390, 412, 600, 1024]) {
      const xs = fieldX(W, true, widthOf(id));
      const x = xs.toX(rightmost(id));
      expect(x).toBeLessThanOrEqual(rightmost(id) * W + 1e-9);
      expect(x).toBeGreaterThanOrEqual(W / 2);
      // The same on both sides of the centre line.
      expect(xs.toX(1 - rightmost(id))).toBeCloseTo(W - x);
      expect(xs.toX(0.5)).toBeCloseTo(W / 2);
    }
  });

  /** @critical a dropped player is drawn where the finger let go, and can be picked up again. */
  it.each([320, 360, 412, 600])('stores a point so that it is drawn right there (%i px wide)', (W) => {
    const xs = fieldX(W, true, widthOf('11v11-4-3-3'));
    let last = -1;
    for (let x = 0; x <= W - 82; x += 1) {
      const relX = xs.toRel(x);
      expect(isSidelinePosition(relX)).toBe(false);
      expect(xs.toX(relX)).toBeCloseTo(x);
      expect(relX).toBeGreaterThanOrEqual(last);
      last = relX;
    }
    // Between the pitch and the subs: still on the pitch, clear of them.
    for (let x = W - 82; x < W - SUB_ZONE_PX; x += 1) {
      expect(isSidelinePosition(xs.toRel(x))).toBe(false);
      expect(xs.toX(xs.toRel(x))).toBeLessThanOrEqual(W - 80);
    }
    // Among the subs: the bench, and the dragged disc stays under the finger.
    for (let x = W - SUB_ZONE_PX; x <= W; x += 1) {
      expect(isSidelinePosition(xs.toRel(x))).toBe(true);
      expect(xs.dragX(xs.toRel(x))).toBeCloseTo(x);
    }
  });

  /**
   * @critical no player on the pitch reaches the subs, in any formation, on any
   * screen, wherever they are stored.
   */
  it.each(FORMATION_PRESETS.map((p) => p.id))('%s: keeps every stored place in order and clear of the subs', (id) => {
    const { positions } = getPresetById(id)!;
    for (const W of [320, 360, 375, 390, 412, 430, 600, 1024]) {
      const xs = fieldX(W, true, formationWidth(positions));
      const [sub] = computeSubRail(generateSubSlots(positions), W, 498);
      const subsLeft = sub.x - SUB_RAIL_RADIUS - RING;
      let last = -1;
      for (const relX of [...Array.from({ length: 191 }, (_, i) => i * 0.005), 0.955, ...positions.map((p) => p.relX)].sort((a, b) => a - b)) {
        const x = xs.toX(relX);
        expect(x).toBeGreaterThanOrEqual(last);
        expect(x + 24).toBeLessThan(subsLeft);
        expect(x + 24).toBeLessThanOrEqual(W - SUB_ZONE_PX);
        last = x;
      }
    }
  });

  it('lets a drawn line run on under the subs instead of piling up beside them', () => {
    const xs = fieldX(360, true, widthOf('11v11-3-5-2'));
    expect(xs.lineX(0.5)).toBeCloseTo(xs.toX(0.5));
    expect(xs.lineX(0.8)).toBeCloseTo(xs.toX(0.8));
    expect(xs.lineX(0.9)).toBeGreaterThan(xs.lineX(0.85));
    expect(xs.lineX(1)).toBeCloseTo(360);
  });

  it('lays out the image like the screen, scaled', () => {
    const screen = fieldX(360, true, widthOf('8v8-3-3-1'));
    const image = fieldX(720, true, widthOf('8v8-3-3-1'), 2);
    for (const relX of [0.04, 0.18, 0.5, 0.7, 0.82, 0.95]) expect(image.toX(relX)).toBeCloseTo(screen.toX(relX) * 2);
  });

  it('leaves a damaged position as it is, for the painter to skip', () => {
    expect(fieldX(360, true, widthOf('8v8-3-3-1')).toX(NaN)).toBeNaN();
  });
});

describe('formationWidth', () => {
  it('reads the widest row and the outermost place, not the keeper or the sub slots', () => {
    const { positions } = getPresetById('11v11-3-5-2')!;
    const all = [{ relX: 0.5, relY: 0.95 }, ...positions, ...generateSubSlots(positions)];
    expect(formationWidth(all)).toEqual(formationWidth(positions));
    expect(formationWidth(positions).widest).toBe(5);
  });

  it('has a width without a formation too', () => {
    expect(formationWidth(undefined)).toEqual({ half: 0.32, widest: 3 });
    expect(formationWidth([])).toEqual({ half: 0.32, widest: 3 });
  });
});

describe('assignRailSlots', () => {
  const SLOTS: SubSlot[] = [
    { relX: 0.96, relY: 0.24, positionLabel: 'ST' },
    { relX: 0.96, relY: 0.5, positionLabel: 'LM' },
    { relX: 0.96, relY: 0.57, positionLabel: 'RM' },
    { relX: 0.96, relY: 0.8, positionLabel: 'LB' },
  ];

  it('puts a second sub for a position in the nearest free slot, still for their own position', () => {
    const places = assignRailSlots([player('a', 0.96, 0.5), player('b', 0.96, 0.51)], SLOTS);
    expect(places.get('a')).toEqual({ index: 1, own: 1 });
    expect(places.get('b')).toEqual({ index: 2, own: 1 });
  });

  it('never moves someone out of their own slot for a second one', () => {
    const places = assignRailSlots([player('a', 0.96, 0.5), player('b', 0.96, 0.505), player('c', 0.96, 0.58)], SLOTS);
    expect(places.get('c')).toEqual({ index: 2, own: 2 });
    expect(places.get('b')).toEqual({ index: 0, own: 1 });
  });

  it('gives everyone a slot of their own while there are any', () => {
    const five = Array.from({ length: 5 }, (_, i) => player(`p${i}`, 0.99, 0.5));
    const places = assignRailSlots(five, SLOTS);
    expect([...places.values()].map((p) => p.index).sort()).toEqual([0, 1, 2, 3, 4]);
    // The one left over continues the column.
    expect([...places.values()].filter((p) => p.index === 4)).toHaveLength(1);
  });

  const seatsOf = (players: Player[], places: ReturnType<typeof assignRailSlots>) =>
    new Map(players.map((p) => [p.id, { index: places.get(p.id)!.index, relX: p.relX!, relY: p.relY! }]));

  it('keeps a waiting sub where they were drawn, until they are moved themselves', () => {
    const [a, b, c] = [player('a', 0.96, 0.5), player('b', 0.96, 0.5), player('c', 0.96, 0.5)];
    const seats = seatsOf([a, b], assignRailSlots([a, b], SLOTS));
    expect(assignRailSlots([b, c], SLOTS, seats).get('b')).toEqual({ index: 2, own: 1 });
    expect(assignRailSlots([b, c], SLOTS, seats).get('c')).toEqual({ index: 1, own: 1 });
    expect(assignRailSlots([player('b', 0.96, 0.8)], SLOTS, seats).get('b')).toEqual({ index: 3, own: 3 });
  });

  it('gives the slot of one who left to the one without, but not while they are only dragged', () => {
    const five = [...SLOTS.map((s, i) => player(`s${i}`, s.relX, s.relY)), player('extra', 0.96, 0.1)];
    const seats = seatsOf(five, assignRailSlots(five, SLOTS));
    expect(seats.get('extra')!.index).toBe(4);
    expect(assignRailSlots(five, SLOTS, seats, 's1').get('extra')!.index).toBe(4);
    expect(assignRailSlots(five.filter((p) => p.id !== 's1'), SLOTS, seats).get('extra')!.index).toBe(1);
  });

  it('counts only the right side as the bench, and no damaged record', () => {
    expect(isOnBench(player('a', 0.02, 0.4))).toBe(false);
    expect(isOnBench(player('a', NaN, 0.4))).toBe(false);
    expect(isOnBench(player('a', 0.96, 0.4))).toBe(true);
    expect(assignRailSlots([player('a', 0.02, 0.24)], SLOTS).size).toBe(0);
  });
});

/** The field tools end at 52 px. */
const TOOLS_END = 52;
const expectColumn = (spots: Array<{ x: number; y: number; r: number }>, W: number, H: number) => {
  const ys = spots.map((s) => s.y).sort((a, b) => a - b);
  ys.slice(1).forEach((y, i) => expect(y - ys[i]).toBeGreaterThanOrEqual(2 * SUB_RAIL_RADIUS + RING));
  expect(ys[0] - SUB_RAIL_RADIUS - RING).toBeGreaterThan(TOOLS_END - 1);
  expect(ys[ys.length - 1] + SUB_RAIL_RADIUS + RING).toBeLessThan(H);
  spots.forEach((s) => expect(s.x + s.r).toBeLessThan(W));
};

describe('more subs than slots', () => {
  const small = FORMATION_PRESETS.map((p) => p.id).filter((id) => /^[345]v[345]/.test(id));
  it('has the small formats to try', () => expect(small.length).toBeGreaterThan(3));

  /** @critical everyone waiting can be seen and pressed. */
  it.each(small)('%s: up to seven subs, all apart and below the tools, and the slots do not move', (id) => {
    const slots = generateSubSlots(getPresetById(id)!.positions);
    for (const [W, H] of [[360, 498], [412, 671], [360, 372]]) {
      const alone = computeSubRail(slots, W, H);
      for (let extra = 1; slots.length + extra <= 7; extra++) {
        const spots = computeSubRail(slots, W, H, 1, extra);
        expect(spots).toHaveLength(slots.length + extra);
        expectColumn(spots, W, H);
      }
      expect(computeSubRail(slots, W, H, 1, 1).slice(0, slots.length)).toEqual(alone);
    }
  });

  it.each(FORMATION_PRESETS.map((p) => p.id))('%s: one more than there are slots', (id) => {
    const slots = generateSubSlots(getPresetById(id)!.positions);
    if (slots.length >= 9) return; // ten slots fill the column of a 360 px phone (see below)
    expectColumn(computeSubRail(slots, 360, 498, 1, 1), 360, 498);
  });

  it('closes up evenly when a full column gets one more, still in view', () => {
    const slots = generateSubSlots(getPresetById('11v11-4-4-2')!.positions);
    const ys = computeSubRail(slots, 360, 498, 1, 1).map((s) => s.y).sort((a, b) => a - b);
    expect(ys[0]).toBe(76);
    expect(ys[10]).toBeCloseTo(467);
    ys.slice(1).forEach((y, i) => expect(y - ys[i]).toBeCloseTo(39.1));
  });
});

describe('looseSubSpots', () => {
  it('leaves subs apart where they are stored, and moves overlapping ones only apart', () => {
    const spots = looseSubSpots([player('a', 0.96, 0.8), player('b', 0.96, 0.3), player('c', 0.96, 0.35)], 360, 498);
    expect(spots.get('a')!.y).toBeCloseTo(0.8 * 498);
    expect(spots.get('b')!.y).toBeCloseTo(0.3 * 498);
    expect(spots.get('c')!.y).toBeCloseTo(0.3 * 498 + 44);
    expectColumn([...spots.values()], 360, 498);
  });

  it('keeps a crowd at the bottom, at the top or in one spot in view', () => {
    for (const relY of [0, 0.5, 1]) {
      const crowd = Array.from({ length: 8 }, (_, i) => player(`p${i}`, 0.96, relY));
      expectColumn([...looseSubSpots(crowd, 360, 498).values()], 360, 498);
    }
    expect(looseSubSpots([player('f', 0.5, 0.5)], 360, 498).size).toBe(0);
  });
});

describe('fitSubName', () => {
  const measure = (text: string, size: number) => Array.from(text).length * size * 0.42;
  const WIDTH = 37;

  it('keeps a nickname on one line at full size', () => {
    expect(fitSubName('Noel', measure)).toEqual({ lines: ['Noel'], sizePx: 14 });
  });

  it('shrinks a longer name, and takes two lines for a double one', () => {
    const rasmus = fitSubName('Kristian', measure);
    expect(rasmus.lines).toEqual(['Kristian']);
    expect(rasmus.sizePx).toBeLessThan(14);
    expect(fitSubName('Sampo-Oskari', measure).lines).toEqual(['Sampo-', 'Oskari']);
    expect(fitSubName('Anna Maria', measure).lines).toEqual(['Anna', 'Maria']);
  });

  it.each(['Noel', 'Aleksanteri', 'Maximilian', 'Sampo-Oskari', 'Maximilian-Aleksanteri', '', '-', 'A-'])(
    '"%s" is always inside the disc', (name) => {
      const { lines, sizePx } = fitSubName(name, measure);
      lines.forEach((l) => expect(measure(l, sizePx)).toBeLessThanOrEqual(WIDTH));
      expect(sizePx).toBeGreaterThanOrEqual(10);
    },
  );
});
