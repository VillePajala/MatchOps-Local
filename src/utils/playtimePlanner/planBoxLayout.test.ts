/**
 * Where the plan's change boxes land on the match field.
 *
 * @critical the coach reads the whole plan off the field at a glance: every
 * change has to be there, readable, and never over another player.
 */
import { layoutPlanBoxes, PLAN_BOX, type PlanBox, type PlanBoxDisc, type PlanBoxRequest } from './planBoxLayout';
import { discCenterX } from '@/components/SoccerField';
import { getPresetById } from '@/config/formationPresets';
import { generateSubSlots } from '@/utils/formations';

/** About what Barlow Condensed / Inter measure, a little on the wide side. */
const measure = {
  minute: (text: string) => text.length * 7,
  name: (text: string, size: number) => Array.from(text).length * size * 0.47,
  more: (text: string) => text.length * 7,
};
const FIELDS = [
  { width: 412, height: 698 }, // 412x915 phone
  { width: 360, height: 578 }, // 360x780, 150 % text
  { width: 360, height: 440 }, // a short phone
];
const R = 24;

/** Discs evenly down the right side, inside the field, in the slots' own order. */
function rightColumn(slots: ReturnType<typeof generateSubSlots>, { width, height }: { width: number; height: number }) {
  const r = 20;
  const bottom = height - 11 - r;
  let top = 120;
  let step = Math.min(68, (bottom - top) / (slots.length - 1));
  if (step < 44) {
    top = Math.max(76, bottom - 44 * (slots.length - 1));
    step = (bottom - top) / (slots.length - 1);
  }
  const start = top + (bottom - top - step * (slots.length - 1)) / 2;
  const order = slots.map((_, i) => i).sort((a, b) => slots[a].relY - slots[b].relY || a - b);
  return slots.map((_, i) => ({ x: width - 11 - r, y: start + order.indexOf(i) * step, r }));
}

type Row = Array<[minute: number, name: string]>;

/**
 * A real formation as the field draws it: the eleven, the keeper and discs down
 * the right side - one per sub slot, or only those of `benchLabels`.
 */
function scene(
  formation: string, field: { width: number; height: number }, changes: (i: number) => Row, benchLabels?: string[],
) {
  const positions = getPresetById(formation)!.positions;
  const pitch = [...positions, { relX: 0.5, relY: 0.95 }].map<PlanBoxDisc>((p) => ({
    x: discCenterX(p.relX, field.width, R), y: p.relY * field.height, r: R, onRail: false,
  }));
  const slots = generateSubSlots(positions);
  const rail = rightColumn(slots, field)
    .filter((_, i) => !benchLabels || benchLabels.includes(slots[i].positionLabel))
    .map<PlanBoxDisc>((s) => ({ ...s, onRail: true }));
  const requests = pitch.map<PlanBoxRequest>((disc, index) => ({
    index, disc, lines: changes(index).map(([m, name]) => ({ minute: `${m}'`, name })),
  }));
  return { pitch, discs: [...pitch, ...rail], requests, boxes: layoutPlanBoxes(requests, [...pitch, ...rail], field, measure) };
}

const overlap = (a: PlanBox, b: PlanBox) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** The box reaches into the disc's circle. */
const covers = (box: PlanBox, d: PlanBoxDisc) => {
  const dx = d.x - Math.max(box.x, Math.min(d.x, box.x + box.w));
  const dy = d.y - Math.max(box.y, Math.min(d.y, box.y + box.h));
  return Math.hypot(dx, dy) < d.r - 0.01;
};

function expectClear({ boxes, discs, requests }: ReturnType<typeof scene>, field: { width: number; height: number }) {
  boxes.forEach((box, i) => {
    boxes.slice(i + 1).forEach((other) => expect([box, other, overlap(box, other)]).toEqual([box, other, false]));
    const own = requests[box.index].disc;
    discs.filter((d) => d !== own).forEach((d) => expect(covers(box, d) ? JSON.stringify([box, d]) : "").toBe(""));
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
    expect(box).toMatchObject({ index: 3, y: 216, h: 4 * PLAN_BOX.linePx + 4, nameSizePx: 14, hiddenCount: 0 });
    expect(box.lines.map((l) => l.name)).toEqual(['Noel', 'Aino', 'Oliver', 'Eemil']);
    expect(box.x + box.w / 2).toBeCloseTo(200);
  });

  it('gives no box to a position without changes', () => {
    expect(lay([{ index: 0, disc: disc(200, 200), lines: [] }])).toEqual([]);
  });

  it('hides lines behind "+n" only when the next disc down is in the way', () => {
    const four = lines('Noel', 'Aino', 'Oliver', 'Eemil');
    // Room for exactly two lines: 216 + 38 <= disc top (y - 24) - 3.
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

  it('moves aside for a bench disc and for the field edge', () => {
    const rail = disc(369, 230, true);
    const box = lay([{ index: 0, disc: disc(320, 200), lines: lines('Aleksanteri') }], [rail])[0];
    expect(box.x + box.w).toBeLessThanOrEqual(rail.x - rail.r);
    expect(lay([{ index: 0, disc: disc(28, 200), lines: lines('Aleksanteri') }])[0].x).toBeGreaterThanOrEqual(0);
  });

  it('shrinks names before it cuts them, and cuts the longest first', () => {
    const row = (n: number, name: string) =>
      Array.from({ length: n }, (_, i) => ({ index: i, disc: disc(50 + (i * 300) / (n - 1), 200), lines: lines(i === 0 ? 'Aino' : name) }));
    const shrunk = lay(row(4, 'Aleksanteri'));
    expect(Math.min(...shrunk.map((b) => b.nameSizePx))).toBeLessThan(14);
    expect(shrunk.flatMap((b) => b.lines).some((l) => l.name.includes('…'))).toBe(false);
    const cut = lay(row(5, 'Sampo-Oskari'));
    expect(cut.flatMap((b) => b.lines).some((l) => l.name.endsWith('…'))).toBe(true);
    expect(box1(cut, 0).lines[0].name).toBe('Aino');
    cut.forEach((b, i) => cut.slice(i + 1).forEach((o) => expect(overlap(b, o)).toBe(false)));
  });

  it('stands beside the keeper, who has no room underneath', () => {
    const keeper = disc(200, 570);
    const box = lay([{ index: 0, disc: keeper, lines: lines('Lumi', 'Touko') }])[0];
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

/** @critical the owner's phones: nothing over anything, in the real formations. */
describe.each(FIELDS)('real formations on a $width x $height field', (field) => {
  const names = ['Noel', 'Sampo-Oskari', 'Oliver', 'Maximilian', 'Aino', 'Aleksanteri', 'Veeti', 'Johannes', 'Leo'];
  const several = (n: (i: number) => number) => (i: number): Row =>
    Array.from({ length: n(i) }, (_, k) => [12 + k * 13, names[(i + k * 2) % names.length]]);

  it.each(['8v8-2-1-2-1-1', '8v8-3-3-1', '11v11-4-3-3', '11v11-4-4-2'])('%s: no box covers a box or a player', (formation) => {
    // Eleven positions with three changes each do not fit a short phone at all.
    const counts = [() => 1, () => 2, ...(field.height > 500 ? [() => 3, (i: number) => (i % 3) + 1] : [])];
    for (const count of counts) {
      const laid = scene(formation, field, several(count));
      expectClear(laid, field);
      // Every change is either listed or counted.
      laid.requests.forEach((r) => {
        const box = box1(laid.boxes, r.index);
        expect(box.lines.length + box.hiddenCount).toBe(r.lines.length);
      });
    }
  });
});

it('lists every change of the approved 11v11 example without cutting a name', () => {
  const field = FIELDS[0];
  // 4-3-3 with up to three changes per position (mock "kaikki", third picture).
  const laid = scene('11v11-4-3-3', field, (i) => ([
    [[35, 'Touko'], [60, 'Eemil']], [[35, 'Vilho']], [[45, 'Maximilian']], [[35, 'Johannes'], [55, 'Leo']],
    [[35, 'Aleksanteri']], [[35, 'Rasmus'], [55, 'Elias']], [],
    [[20, 'Kasper'], [50, 'Veeti'], [60, 'Kasper']], [[20, 'Oliver'], [45, 'Aino']], [[25, 'Hilla'], [50, 'Noel']], [],
  ] as Row[])[i], ['ST', 'LW', 'RW', 'LDM', 'CDM', 'LB', 'RB']);
  expectClear(laid, field);
  expect(laid.boxes.every((b) => b.hiddenCount === 0)).toBe(true);
  expect(laid.boxes.flatMap((b) => b.lines).map((l) => l.name).filter((n) => n.includes('…'))).toEqual([]);
});
