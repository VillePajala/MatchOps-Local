/**
 * Where the match field draws the players and the subs, and what a point on
 * the canvas is stored as.
 *
 * @critical what is pressed has to be what is painted, and nothing that is
 * stored may change because of how it is drawn.
 */
import {
  assignRailSlots,
  fieldX,
  fitSubName,
  formationWidth,
  isOnBench,
  railOverflowSpot,
  SUB_ZONE_PX,
} from './matchFieldLayout';
import { FORMATION_PRESETS, getPresetById } from '@/config/formationPresets';
import { generateSubSlots, type SubSlot } from '@/utils/formations';
import { isSidelinePosition } from '@/utils/positionLabels';
import type { Player } from '@/types';

const widthOf = (id: string) => formationWidth(getPresetById(id)!.positions);
const rightmost = (id: string) => Math.max(...getPresetById(id)!.positions.map((p) => p.relX));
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
  it.each([['8v8-3-2-2', 264], ['8v8-3-3-1', 264], ['11v11-4-4-2', 272], ['11v11-4-3-3', 272]])(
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

  it('keeps every place a player may be stored at in order and clear of the subs', () => {
    const xs = fieldX(360, true, widthOf('5v5-2-2'));
    let last = -1;
    for (let relX = 0; relX <= 0.955; relX += 0.005) {
      const x = xs.toX(relX);
      expect(x).toBeGreaterThanOrEqual(last);
      expect(x + 24).toBeLessThan(360 - SUB_ZONE_PX);
      last = x;
    }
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
    expect(new Set([...places.values()].map((p) => p.index)).size).toBe(4);
    expect(places.size).toBe(4);
    // The one left over is drawn in the column all the same.
    expect(railOverflowSpot(0.5, 360, 498)).toEqual({ x: 329, y: 249, r: 20 });
  });

  it('counts only the right side as the bench, and no damaged record', () => {
    expect(isOnBench(player('a', 0.02, 0.4))).toBe(false);
    expect(isOnBench(player('a', NaN, 0.4))).toBe(false);
    expect(isOnBench(player('a', 0.96, 0.4))).toBe(true);
    expect(assignRailSlots([player('a', 0.02, 0.24)], SLOTS).size).toBe(0);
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
