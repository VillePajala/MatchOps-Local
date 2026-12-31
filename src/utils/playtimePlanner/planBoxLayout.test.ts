/**
 * Where the plan's change boxes land on the match field.
 *
 * @critical the coach reads the whole plan off the field at a glance: every
 * change has to be there, readable, and never over another player.
 */
import { layoutPlanBoxes, PLAN_BOX, type PlanBox, type PlanBoxDisc, type PlanBoxRequest } from './planBoxLayout';
import { buildFieldScene } from '@/components/SoccerField';
import { FORMATION_PRESETS, getPresetById } from '@/config/formationPresets';
import { fieldX, formationWidth, SUB_ZONE_PX } from '@/utils/matchFieldLayout';
import { generateSubSlots } from '@/utils/formations';
import type { Player } from '@/types';

/** Barlow Condensed Bold as it is: the letters of each advance, in 1/100 em (rounded up). */
const ADVANCES: Array<[number, string]> = [
  [17, "'"], [20, ' '], [22, 'ijl'], [23, 'I'], [29, '1'], [30, 'ft'], [34, 'r-'], [38, 'z'], [42, '7Zs'], [43, 'FLy'],
  [45, '235689+EcevxSabdghknopquäö'], [47, '0JBCGPQT'], [49, '4AVÄDHORUXYÖ'], [50, 'K'], [52, 'N'], [55, 'M'], [62, 'w'],
  [69, 'mW'], [71, '…'],
];
const measure = (text: string, size: number) =>
  Array.from(text).reduce((sum, ch) => sum + (ADVANCES.find(([, set]) => set.includes(ch))?.[0] ?? 70), 0) * (size / 100);
/** The pitch on the owner's phone, an iPhone in Safari, a 390 and a 412 px wide one, and a 568 px high one. */
const FIELDS = [
  { width: 360, height: 498 },
  { width: 390, height: 468 },
  { width: 390, height: 648 },
  { width: 412, height: 671 },
  { width: 360, height: 372 },
];
const R = 24;
/** Half the height of a name on its disc, and a little air. */
const NAME_R = 10;

type Row = Array<[minute: number, name: string]>;
type Field = { width: number; height: number };

/** A real formation as the field draws it: the eleven, the keeper and a sub in every slot. */
function scene(formation: string, field: Field, changes: (i: number) => Row, benchLabels?: string[]) {
  const { positions } = getPresetById(formation)!;
  const slots = generateSubSlots(positions);
  const onPitch = [...positions, { relX: 0.5, relY: 0.95 }].map((p, i): Player => ({ id: `p${i}`, name: `p${i}`, relX: p.relX, relY: p.relY }));
  const subs = slots
    .filter((s) => !benchLabels || benchLabels.includes(s.positionLabel))
    .map((s, i): Player => ({ id: `s${i}`, name: `s${i}`, relX: s.relX, relY: s.relY }));
  const players = [...onPitch, ...subs];
  const xs = fieldX(field.width, true, formationWidth([{ relX: 0.5, relY: 0.95 }, ...positions, ...slots]));
  const drawn = buildFieldScene(players, slots, xs, field.width, field.height, 1);
  const discOf = (p: Player): PlanBoxDisc => {
    const { x, y, r, onRail } = drawn.player(p);
    return { x, y, r, onRail };
  };
  const pitch = onPitch.map(discOf);
  const rail = subs.map(discOf);
  const requests = pitch.map<PlanBoxRequest>((disc, index) => ({
    index, disc, lines: changes(index).map(([m, name]) => ({ minute: `${m}'`, name })),
  }));
  const discs = [...pitch, ...rail];
  const boxes = layoutPlanBoxes(requests, discs, { ...field, right: field.width - SUB_ZONE_PX }, measure);
  return { pitch, rail, discs, requests, boxes };
}

const overlap = (a: PlanBox, b: PlanBox) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** The box reaches into the disc's circle. */
const covers = (box: PlanBox, d: PlanBoxDisc) => {
  const dx = d.x - Math.max(box.x, Math.min(d.x, box.x + box.w));
  const dy = d.y - Math.max(box.y, Math.min(d.y, box.y + box.h));
  return Math.hypot(dx, dy) < d.r - 0.01;
};

function expectClear({ boxes, discs, requests }: ReturnType<typeof scene>, field: Field) {
  boxes.forEach((box, i) => {
    boxes.slice(i + 1).forEach((other) => expect(overlap(box, other) ? JSON.stringify([box, other]) : '').toBe(''));
    const own = requests[box.index].disc;
    discs.filter((d) => d !== own).forEach((d) => {
      // On a 568 px high phone the rows are nearer than a disc and one line: a
      // box may reach the next player's edge there, never the name (nor a sub).
      const seen = field.height < 400 && !d.onRail ? { ...d, r: NAME_R } : d;
      expect(covers(box, seen) ? JSON.stringify([box, d]) : '').toBe('');
    });
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.w).toBeLessThanOrEqual(field.width);
    expect(box.y + box.h).toBeLessThanOrEqual(field.height);
  });
}

const box1 = (boxes: PlanBox[], index: number) => boxes.find((b) => b.index === index)!;

describe('layoutPlanBoxes', () => {
  const field = { width: 400, height: 600 };
  const disc = (x: number, y: number, onRail = false): PlanBoxDisc => ({ x, y, r: onRail ? 20 : R, onRail });
  const lines = (...names: string[]) => names.map((name, i) => ({ minute: `${10 + i * 10}'`, name }));
  const lay = (requests: PlanBoxRequest[], others: PlanBoxDisc[] = []) =>
    layoutPlanBoxes(requests, [...requests.map((r) => r.disc), ...others], field, measure);

  it('hangs a box centred on its disc, over its lower edge, a line per change', () => {
    const [box] = lay([{ index: 3, disc: disc(200, 200), lines: lines('Noel', 'Aino', 'Oliver', 'Eemil') }]);
    expect(box).toMatchObject({ index: 3, y: 216, h: 4 * PLAN_BOX.linePx + 4, hiddenCount: 0 });
    expect(box.lines.every((l) => l.sizePx === PLAN_BOX.textMaxPx)).toBe(true);
    expect(box.lines.map((l) => l.name)).toEqual(['Noel', 'Aino', 'Oliver', 'Eemil']);
    expect(box.x + box.w / 2).toBeCloseTo(200);
  });

  it('gives no box to a position without changes', () => {
    expect(lay([{ index: 0, disc: disc(200, 200), lines: [] }])).toEqual([]);
  });

  it('hides lines behind "+n" only when the next disc down is in the way', () => {
    const four = lines('Noel', 'Aino', 'Oliver', 'Eemil');
    // Room for exactly two lines: 216 + 38 <= disc top (y - 24) - 1.
    const tight = lay([{ index: 0, disc: disc(200, 200), lines: four }], [disc(200, 281)])[0];
    expect(tight.lines).toHaveLength(2);
    expect(tight.hiddenCount).toBe(2);
    const roomy = lay([{ index: 0, disc: disc(200, 200), lines: four }], [disc(200, 315)])[0];
    expect(roomy.hiddenCount).toBe(0);
    // A disc far to the side is not in the way.
    expect(lay([{ index: 0, disc: disc(200, 200), lines: four }], [disc(320, 281)])[0].hiddenCount).toBe(0);
  });

  it('always shows one line, however tight', () => {
    const box = lay([{ index: 0, disc: disc(200, 200), lines: lines('Noel', 'Aino') }], [disc(200, 250)])[0];
    expect(box.lines).toHaveLength(1);
    expect(box.hiddenCount).toBe(1);
  });

  /** Owner: "the texts moving off the centre of discs isn't looking good". */
  it('stays centred beside a bench disc and the field edge, and gets narrower instead', () => {
    const rail = disc(369, 230, true);
    const [box] = lay([{ index: 0, disc: disc(300, 200), lines: lines('Sampo-Oskari') }], [rail]);
    expect(box.x + box.w).toBeLessThanOrEqual(rail.x - rail.r);
    expect(box.x + box.w / 2).toBeCloseTo(300);
    const [edge] = lay([{ index: 0, disc: disc(32, 200), lines: lines('Aleksanteri') }]);
    expect(edge.x).toBeGreaterThanOrEqual(0);
    expect(edge.x + edge.w / 2).toBeCloseTo(32);
  });

  it('never reaches the subs\' strip', () => {
    const request = { index: 0, disc: disc(300, 200), lines: lines('Aleksanteri') };
    const [box] = layoutPlanBoxes([request], [request.disc], { ...field, right: 340 }, measure);
    expect(box.x + box.w).toBeLessThanOrEqual(340.01);
    expect(box.x + box.w / 2).toBeCloseTo(300);
  });

  it('shrinks a line before it cuts its name, each line on its own', () => {
    const [box] = lay([{ index: 0, disc: disc(38, 200), lines: lines('Aino', 'Rasmus K', 'Maximilian-Aleksanteri') }]);
    expect(box.lines[0]).toMatchObject({ name: 'Aino', sizePx: 15 });
    expect(box.lines[1].name).toBe('Rasmus K');
    expect(box.lines[1].sizePx).toBeLessThan(15);
    expect(box.lines[2].name).toMatch(/^Max.*…$/);
    expect(box.lines[2].sizePx).toBe(PLAN_BOX.textMinPx);
  });

  it('gives a short name\'s spare room to the long one beside it', () => {
    const two = lay([
      { index: 0, disc: disc(150, 200), lines: lines('Aino') },
      { index: 1, disc: disc(220, 200), lines: lines('Aleksanteri') },
    ]);
    expect(box1(two, 1).w).toBeGreaterThan(box1(two, 0).w);
    expect(box1(two, 0).lines[0]).toMatchObject({ name: 'Aino', sizePx: 15 });
    expect(overlap(two[0], two[1])).toBe(false);
  });

  /**
   * On a short pitch the next disc down starts right under the box. It was read as
   * a neighbour at the side, and "12' Iivari" was cut to "12' Ii…" (2026-12-29).
   */
  describe('the next disc straight under the box', () => {
    const iivari = { index: 0, disc: disc(200, 200), lines: lines('Iivari') };

    it('touching only its edge: the name is whole, at full size', () => {
      // The box ends at 237; the disc under it starts at 235.
      const [box] = lay([iivari], [disc(200, 259)]);
      expect(box.lines[0]).toMatchObject({ name: 'Iivari', sizePx: PLAN_BOX.textMaxPx });
      expect(box.w).toBeCloseTo(lay([iivari])[0].w);
      expect(box.x + box.w / 2).toBeCloseTo(200);
    });

    it('a little to the side: the same', () => {
      expect(lay([iivari], [disc(206, 259)])[0].lines[0].name).toBe('Iivari');
    });

    it('so near that the box reaches its name: the box stays narrow', () => {
      const [box] = lay([iivari], [disc(200, 246)]);
      expect(box.w).toBeLessThan(lay([iivari])[0].w);
    });

    it('the keeper: no wider than the disc, and the keeper\'s own box keeps its lines', () => {
      const keeper = disc(200, 570);
      const boxes = lay([
        { index: 0, disc: keeper, lines: lines('Vilho', 'Aino') },
        { index: 1, disc: disc(200, 511), lines: lines('Aino') },
      ]);
      expect(box1(boxes, 1).lines[0].name).toBe('Aino');
      expect(box1(boxes, 1).w).toBeLessThanOrEqual(2 * R + 0.01);
      expect(box1(boxes, 0).hiddenCount).toBe(0);
      expect(overlap(boxes[0], boxes[1])).toBe(false);
    });
  });

  it('stands on the keeper, who has no room underneath', () => {
    const keeper = disc(200, 570);
    const [box] = lay([{ index: 0, disc: keeper, lines: lines('Lumi', 'Touko') }]);
    expect(box.x + box.w / 2).toBeCloseTo(200);
    expect(box.y + box.h).toBe(570 - R + PLAN_BOX.overlapPx);
    expect(box.hiddenCount).toBe(0);
  });

  it('stands beside the keeper when a defender\'s box is above', () => {
    const keeper = disc(200, 570);
    const box = box1(lay([
      { index: 0, disc: keeper, lines: lines('Lumi', 'Touko') },
      { index: 1, disc: disc(200, 480), lines: lines('Noel', 'Aino') },
    ]), 0);
    expect(box.x).toBeGreaterThanOrEqual(keeper.x + keeper.r);
    expect(box.y + box.h).toBeLessThanOrEqual(field.height);
    expect(box.hiddenCount).toBe(0);
  });

  it('makes the tap target 44 px where there is room, never over the next disc', () => {
    const one = { index: 0, disc: disc(200, 200), lines: lines('Noel') };
    expect(lay([one])[0].tapH).toBe(44);
    const tight = lay([one], [disc(200, 270)])[0];
    expect(tight.y + tight.tapH).toBeLessThanOrEqual(270 - R);
  });
});

const SHORT = ['Noel', 'Aino', 'Oliver', 'Hilla', 'Rasmus', 'Veeti', 'Kasper', 'Elias', 'Leo', 'Touko', 'Vilho'];
const LONG = ['Noel', 'Sampo-Oskari', 'Oliver', 'Maximilian', 'Aino', 'Aleksanteri', 'Veeti', 'Johannes', 'Leo'];
const every = (names: string[], n: (i: number) => number) => (i: number): Row =>
  Array.from({ length: n(i) }, (_, k) => [12 + k * 13, names[(i + k * 2) % names.length]]);
const RING = 1.5 + 0.75;

/**
 * @critical every formation, every phone, a sub in every slot and a change in
 * every position: nothing of the pitch reaches a sub, and every box is centred.
 */
describe.each(FIELDS)('every formation on a $width x $height field', (field) => {
  it.each(FORMATION_PRESETS.map((p) => p.id))('%s: no player and no box covers a sub', (formation) => {
    for (const names of [SHORT, LONG]) {
      for (const count of [() => 1, () => 2, (i: number) => (i % 3) + 1]) {
        const laid = scene(formation, field, every(names, count));
        const railLeft = Math.min(...laid.rail.map((d) => d.x - d.r)) - RING;
        laid.pitch.forEach((d) => expect(d.x + d.r).toBeLessThan(railLeft));
        laid.boxes.forEach((b) => expect(b.x + b.w).toBeLessThan(railLeft));
        expectClear(laid, field);
        laid.requests.forEach((r) => {
          const box = box1(laid.boxes, r.index);
          // Every change is either listed or counted.
          expect(box.lines.length + box.hiddenCount).toBe(r.lines.length);
          // The keeper's may stand beside the disc.
          if (r.disc.y < field.height * 0.9) expect(box.x + box.w / 2).toBeCloseTo(r.disc.x);
        });
      }
    }
  });

  it.each(FORMATION_PRESETS.map((p) => p.id))('%s: the players do not cover each other', (formation) => {
    const { pitch } = scene(formation, field, () => []);
    pitch.forEach((a, i) => pitch.slice(i + 1).forEach((b) => {
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(2 * R);
    }));
  });
});

it('five rows on a 320 x 568 phone: the single names of the middle column are whole', () => {
  const { boxes } = scene('8v8-2-1-2-1-1', { width: 320, height: 372 }, every(SHORT, () => 1));
  expect(boxes.flatMap((b) => b.lines).map((l) => l.name).filter((n) => n.includes('…'))).toEqual([]);
});

/** The owner's phone and nicknames: a change in every position at once. */
describe('a change in every position at 360 px', () => {
  const cut = (formation: string) =>
    scene(formation, FIELDS[0], every(SHORT, () => 1)).boxes.flatMap((b) => b.lines).map((l) => l.name).filter((n) => n.includes('…'));

  // Five side by side get 48 px each: "35' Rasmus" does not fit that.
  const FIVE_WIDE = '11v11-3-5-2';

  it.each(FORMATION_PRESETS.map((p) => p.id).filter((id) => id !== FIVE_WIDE))('%s: no name is cut', (formation) => {
    expect(cut(formation)).toEqual([]);
  });

  it(`${FIVE_WIDE}: only the longest names are cut, to three letters or more`, () => {
    expect(cut(FIVE_WIDE).length).toBeLessThanOrEqual(2);
    cut(FIVE_WIDE).forEach((name) => expect(name).toMatch(/^.{3,}…$/));
  });
});
