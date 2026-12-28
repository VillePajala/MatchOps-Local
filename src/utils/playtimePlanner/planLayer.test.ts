/**
 * The plan layer on the match field (plan-visible spec, sections 4 and 2):
 * the planned peliaika chip per player and the turns under each position.
 *
 * Mock data from the approved mock: 5v5, 2 x 15 min, 10 players. Fair share
 * = 30 min x 5 places / 10 players = 15'.
 *
 * @critical the coach reads this on the touchline to decide who goes on next.
 * A wrong name or a dropped turn sends a child on at the wrong time; a chip
 * that moves with hand subs would pass planned minutes off as measured ones.
 */
import { buildPlanLayer, plannedMinutesByPlayer, turnRowsThatFit, type PlanLayerInput } from './planLayer';
import { occupantsByPosition } from './plannedChains';
import { fairnessCell } from './colors';
import type { PlannedGameSub } from './gameSubs';
import type { Player, Point } from '@/types';

const points: Point[] = [
  { relX: 0.5, relY: 0.24 }, // ST
  { relX: 0.25, relY: 0.5 }, // LM
  { relX: 0.75, relY: 0.5 }, // RM
  { relX: 0.5, relY: 0.78 }, // CB
  { relX: 0.5, relY: 0.95 }, // GK
];

const p = (id: string, relX?: number, relY?: number): Player =>
  ({ id, name: id, relX, relY }) as Player;

// Kick-off: the five starters on their points, the five subs on the sideline.
const starters = [
  p('Elias', 0.5, 0.24),
  p('Leo', 0.25, 0.5),
  p('Vilho', 0.75, 0.5),
  p('Eemil', 0.5, 0.78),
  p('Lumi', 0.5, 0.95),
];
const bench = [p('Onni', 0.96, 0.3), p('Veeti', 0.96, 0.4), p('Aino', 0.96, 0.5), p('Noel', 0.96, 0.6), p('Oliver', 0.96, 0.7)];
const squadIds = [...starters, ...bench].map((x) => x.id);

const sub = (id: string, min: number, positionLabel: string, inPlayerId: string, outPlayerId: string | null): PlannedGameSub => ({
  id, timeSeconds: min * 60, slotId: `slot-${positionLabel}`, positionLabel, inPlayerId, outPlayerId,
});
const subs: PlannedGameSub[] = [
  sub('a', 15, 'ST', 'Onni', 'Elias'),
  sub('b', 10, 'LM', 'Veeti', 'Leo'),
  sub('c', 20, 'LM', 'Aino', 'Veeti'),
  sub('d', 15, 'RM', 'Noel', 'Vilho'),
  sub('e', 15, 'CB', 'Oliver', 'Eemil'),
];

const base = (over: Partial<PlanLayerInput> = {}): PlanLayerInput => ({
  subs,
  players: [...starters, ...bench],
  formationSnapPoints: points,
  squadIds,
  totalSeconds: 30 * 60,
  elapsedSeconds: 0,
  started: false,
  inExtraTime: false,
  ...over,
});

const turnsAt = (layer: ReturnType<typeof buildPlanLayer>, label: string) =>
  layer.positions.find((x) => x.positionLabel === label)!.turns.map((t) => `${t.minute}' ${t.name}${t.alert ? ' !' : ''}`);

describe('plannedMinutesByPlayer', () => {
  it('gives each player the planned minutes and the fairness ratio (fair share 15)', () => {
    const m = plannedMinutesByPlayer(subs, occupantsByPosition(points, starters), squadIds, 30 * 60, false);
    const mins = Object.fromEntries([...m].map(([id, v]) => [id, v.minutes]));
    expect(mins).toEqual({
      Lumi: 30, Elias: 15, Onni: 15, Vilho: 15, Noel: 15, Eemil: 15, Oliver: 15, Leo: 10, Veeti: 10, Aino: 10,
    });
    expect(m.get('Lumi')!.ratio).toBeCloseTo(2);
    expect(m.get('Leo')!.ratio).toBeCloseTo(10 / 15);
  });

  it('counts a squad player with no planned minutes as 0', () => {
    const m = plannedMinutesByPlayer([], occupantsByPosition(points, starters), [...squadIds, 'Extra'], 30 * 60, false);
    expect(m.get('Extra')!.minutes).toBe(0);
  });

  /** After kick-off the plan's own starters count, never the discs (L4). */
  it('after kick-off reads the starter from the plan, not from a hand-moved disc', () => {
    // The coach put Aino in for Elias by hand at ST.
    const moved = starters.map((x) => (x.id === 'Elias' ? p('Aino', 0.5, 0.24) : x));
    const m = plannedMinutesByPlayer(subs, occupantsByPosition(points, moved), squadIds, 30 * 60, true);
    expect(m.get('Elias')!.minutes).toBe(15);
    expect(m.get('Aino')!.minutes).toBe(10);
  });
});

describe('buildPlanLayer - before kick-off', () => {
  it('puts every turn under its position, earliest first, in the incoming player\'s colour', () => {
    const layer = buildPlanLayer(base());
    expect(turnsAt(layer, 'LM')).toEqual(["10' Veeti", "20' Aino"]);
    expect(turnsAt(layer, 'ST')).toEqual(["15' Onni"]);
    expect(turnsAt(layer, 'GK')).toEqual([]);
    const veeti = layer.positions.find((x) => x.positionLabel === 'LM')!.turns[0];
    expect(veeti.color).toBe(layer.chips.get('Veeti')!.color);
    expect(layer.chips.get('Lumi')!.color).toBe(fairnessCell(2));
  });

  it('names the occupant each position\'s turns hang under', () => {
    const layer = buildPlanLayer(base());
    expect(layer.positions.find((x) => x.positionLabel === 'LM')!.occupantId).toBe('Leo');
  });

  it('rings nothing before kick-off', () => {
    const layer = buildPlanLayer(base());
    expect(layer.positions.flatMap((x) => x.turns).some((t) => t.alert)).toBe(false);
  });

  it('keeps a turn that brings a starter back after a planned rest', () => {
    const back = [...subs, sub('f', 25, 'ST', 'Elias', 'Onni')];
    const layer = buildPlanLayer(base({ subs: back }));
    expect(turnsAt(layer, 'ST')).toEqual(["15' Onni", "25' Elias"]);
  });

  it('shows the turns of a position swap (both players on the field)', () => {
    const swap = [sub('s1', 10, 'LM', 'Vilho', 'Leo'), sub('s2', 10, 'RM', 'Leo', 'Vilho')];
    const layer = buildPlanLayer(base({ subs: swap }));
    expect(turnsAt(layer, 'LM')).toEqual(["10' Vilho"]);
    expect(turnsAt(layer, 'RM')).toEqual(["10' Leo"]);
  });

  it('skips a turn whose incoming player is no longer in the roster', () => {
    const layer = buildPlanLayer(base({ subs: [sub('x', 10, 'LM', 'Ghost', 'Leo')] }));
    expect(turnsAt(layer, 'LM')).toEqual([]);
  });
});

describe('buildPlanLayer - live rules (L6)', () => {
  // 12:40, Veeti went on for Leo at 10'.
  const live = [
    p('Elias', 0.5, 0.24), p('Veeti', 0.25, 0.5), p('Vilho', 0.75, 0.5), p('Eemil', 0.5, 0.78), p('Lumi', 0.5, 0.95),
    p('Onni', 0.96, 0.3), p('Leo', 0.96, 0.4), p('Aino', 0.96, 0.5), p('Noel', 0.96, 0.6), p('Oliver', 0.96, 0.7),
  ];

  it('drops a turn once its player is on, and rings the next group amber', () => {
    const layer = buildPlanLayer(base({ players: live, elapsedSeconds: 760, started: true }));
    expect(turnsAt(layer, 'LM')).toEqual(["20' Aino"]);
    expect(turnsAt(layer, 'ST')).toEqual(["15' Onni !"]);
    expect(turnsAt(layer, 'RM')).toEqual(["15' Noel !"]);
    expect(turnsAt(layer, 'CB')).toEqual(["15' Oliver !"]);
    // The turns now hang under Veeti, who stands at LM.
    expect(layer.positions.find((x) => x.positionLabel === 'LM')!.occupantId).toBe('Veeti');
  });

  it('keeps a missed turn, ringed as due', () => {
    // 11:00 and the 10' change was not made: Leo still at LM.
    const layer = buildPlanLayer(base({ elapsedSeconds: 660, started: true }));
    expect(turnsAt(layer, 'LM')).toEqual(["10' Veeti !", "20' Aino"]);
    // The next group (15') is rung too.
    expect(turnsAt(layer, 'ST')).toEqual(["15' Onni !"]);
  });

  it('hides a turn whose player is already on through another hand sub', () => {
    // Aino came on early for Elias at ST; "20' Aino" must not linger.
    const handSub = live.map((x) => (x.id === 'Elias' ? p('Aino', 0.5, 0.24) : x.id === 'Aino' ? p('Elias', 0.96, 0.5) : x));
    const layer = buildPlanLayer(base({ players: handSub, elapsedSeconds: 760, started: true }));
    expect(turnsAt(layer, 'LM')).toEqual([]);
  });

  it('never shows a turn under the very player it brings on', () => {
    const layer = buildPlanLayer(base({ players: live, elapsedSeconds: 760, started: true }));
    const lm = layer.positions.find((x) => x.positionLabel === 'LM')!;
    expect(lm.turns.some((t) => t.inPlayerId === lm.occupantId)).toBe(false);
  });

  it('hides the turns in extra time but keeps the chips', () => {
    const layer = buildPlanLayer(base({ players: live, elapsedSeconds: 1900, started: true, inExtraTime: true }));
    expect(layer.positions.every((x) => x.turns.length === 0)).toBe(true);
    expect(layer.chips.get('Lumi')!.minutes).toBe(30);
  });

  it('uses frozen chips when given (hand subs never change them)', () => {
    const frozen = buildPlanLayer(base()).chips;
    const layer = buildPlanLayer(base({ players: live, elapsedSeconds: 760, started: true, frozenChips: frozen }));
    expect(layer.chips).toBe(frozen);
  });
});

describe('turnRowsThatFit', () => {
  const metrics = { fieldWidthPx: 360, fieldHeightPx: 600, discRadiusPx: 24, rowPx: 22 };

  it('gives a roomy 5v5 position several rows', () => {
    // LM at 0.5 has nothing below it in its column until the bottom.
    expect(turnRowsThatFit(points, 1, metrics)).toBeGreaterThanOrEqual(3);
  });

  it('gives a crowded centre column a single row', () => {
    const crowded: Point[] = [{ relX: 0.5, relY: 0.3 }, { relX: 0.5, relY: 0.42 }];
    expect(turnRowsThatFit(crowded, 0, metrics)).toBe(1);
  });
});
