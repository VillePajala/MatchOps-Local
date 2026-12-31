/**
 * The plan's changes on the match field ("Plan on the field", round 3): which
 * ones still show, under whom, and what the clock makes of them.
 *
 * @critical the coach reads this on the touchline to decide who goes on next.
 * A wrong name, a dropped change or one that comes back after it was made
 * sends a child on at the wrong time.
 */
import {
  advancePlanProgress,
  buildPlanLayer,
  skipPlannedTime,
  unskipPlannedTime,
  hasTurnsLeft,
  NO_PROGRESS,
  type PlanLayer,
  type PlanLayerInput,
  type PlanProgress,
} from './planLayer';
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
  elapsedSeconds: 0,
  started: false,
  inExtraTime: false,
  ...over,
});

const MARK = { planned: '', next: ' next', late: ' late' } as const;
const turnsAt = (layer: PlanLayer, label: string) =>
  layer.positions.filter((x) => x.positionLabel === label).flatMap((x) => x.turns).map((t) => `${t.minute}' ${t.name}${MARK[t.status]}`);

/** The two players trade places, as a substitution does on the field. */
const swap = (players: Player[], a: string, b: string): Player[] => {
  const at = (id: string) => players.find((x) => x.id === id)!;
  return players.map((x) => {
    const to = x.id === a ? at(b) : x.id === b ? at(a) : null;
    return to ? { ...x, relX: to.relX, relY: to.relY } : x;
  });
};

/** A match played through: every step sees the clock and the discs, and keeps the memory. */
class Match {
  players = [...starters, ...bench];
  progress: PlanProgress = NO_PROGRESS;
  elapsed = 0;
  constructor(private over: Partial<PlanLayerInput> = {}) {
    if (over.players) this.players = [...over.players];
  }
  input(): PlanLayerInput {
    return base({ ...this.over, players: this.players, elapsedSeconds: this.elapsed, started: true, progress: this.progress });
  }
  at(min: number, sec = 0): this {
    this.elapsed = min * 60 + sec;
    this.progress = advancePlanProgress(this.progress, this.input());
    return this;
  }
  swap(a: string, b: string): this {
    this.players = swap(this.players, a, b);
    this.progress = advancePlanProgress(this.progress, this.input());
    return this;
  }
  skip(min: number): this {
    this.progress = skipPlannedTime(this.progress, this.input().subs, min * 60, this.elapsed);
    return this;
  }
  unskip(min: number): this {
    this.progress = unskipPlannedTime(this.progress, min * 60);
    return this;
  }
  get layer(): PlanLayer {
    return buildPlanLayer(this.input());
  }
  shows(label: string): string[] {
    return turnsAt(this.layer, label);
  }
}

describe('before kick-off', () => {
  it('lists every change under its position, earliest first, none of them marked', () => {
    const layer = buildPlanLayer(base());
    expect(turnsAt(layer, 'LM')).toEqual(["10' Veeti", "20' Aino"]);
    expect(turnsAt(layer, 'ST')).toEqual(["15' Onni"]);
    expect(turnsAt(layer, 'GK')).toEqual([]);
    expect(layer.positions.find((x) => x.positionLabel === 'LM')!.occupantId).toBe('Leo');
    expect(layer.comingInIds.size).toBe(0);
  });

  it('keeps a change that brings a starter back after a planned rest', () => {
    const layer = buildPlanLayer(base({ subs: [...subs, sub('f', 25, 'ST', 'Elias', 'Onni')] }));
    expect(turnsAt(layer, 'ST')).toEqual(["15' Onni", "25' Elias"]);
  });

  it('shows both halves of a position swap (both players on the field)', () => {
    const layer = buildPlanLayer(base({ subs: [sub('s1', 10, 'LM', 'Vilho', 'Leo'), sub('s2', 10, 'RM', 'Leo', 'Vilho')] }));
    expect(turnsAt(layer, 'LM')).toEqual(["10' Vilho"]);
    expect(turnsAt(layer, 'RM')).toEqual(["10' Leo"]);
  });

  it('uses the nickname, as the disc does', () => {
    const players = [...starters, ...bench.map((x) => (x.id === 'Veeti' ? { ...x, nickname: 'Vete' } : x))];
    expect(turnsAt(buildPlanLayer(base({ players })), 'LM')[0]).toBe("10' Vete");
  });
});

/** @critical point 9: a deleted or edited plan can leave changes for a player who is not coming. */
describe('players outside the squad', () => {
  it('drops the changes of a player who is not in the match squad', () => {
    const layer = buildPlanLayer(base({ squadIds: squadIds.filter((id) => id !== 'Veeti') }));
    expect(turnsAt(layer, 'LM')).toEqual(["20' Aino"]);
  });

  it('drops the changes of a player who is no longer in the roster', () => {
    expect(turnsAt(buildPlanLayer(base({ subs: [sub('x', 10, 'LM', 'Ghost', 'Leo')] })), 'LM')).toEqual([]);
  });

  it('drops nobody while the squad is unknown', () => {
    expect(turnsAt(buildPlanLayer(base({ squadIds: [] })), 'LM')).toHaveLength(2);
  });
});

/** @critical points 5 and 6 */
describe('while the clock runs', () => {
  /** The owner, r4: "why does it highlight ALL subs here, even the ones that ... are queues to the next one". */
  it('highlights nothing until the last minute before a change', () => {
    const match = new Match().at(8, 59);
    expect(match.shows('LM')).toEqual(["10' Veeti", "20' Aino"]);
    expect(match.layer.comingInIds.size).toBe(0);
  });

  it('marks the next group and the players coming in with it in its last minute, nothing later', () => {
    const match = new Match().at(9);
    expect(match.shows('LM')).toEqual(["10' Veeti next", "20' Aino"]);
    expect(match.shows('ST')).toEqual(["15' Onni"]);
    expect([...match.layer.comingInIds]).toEqual(['Veeti']);
  });

  it('is late from its exact second on (half-time stands on it)', () => {
    expect(new Match().at(9, 59).shows('LM')).toEqual(["10' Veeti next", "20' Aino"]);
    expect(new Match().at(10).shows('LM')).toEqual(["10' Veeti late", "20' Aino"]);
  });

  it('marks the next group beside a late change only in its own last minute', () => {
    expect(new Match().at(11).shows('ST')).toEqual(["15' Onni"]);
    expect([...new Match().at(11).layer.comingInIds]).toEqual(['Veeti']);
    const match = new Match().at(14);
    expect(match.shows('ST')).toEqual(["15' Onni next"]);
    expect([...match.layer.comingInIds].sort()).toEqual(['Noel', 'Oliver', 'Onni', 'Veeti']);
  });

  it('drops a change once it is made, early or late', () => {
    expect(new Match().at(9).swap('Veeti', 'Leo').shows('LM')).toEqual(["20' Aino"]);
    expect(new Match().at(13).swap('Veeti', 'Leo').shows('LM')).toEqual(["20' Aino"]);
  });

  it('keeps a made change away when its player goes off again', () => {
    const match = new Match().at(10, 5).swap('Veeti', 'Leo').at(12).swap('Oliver', 'Veeti').at(13);
    expect(match.shows('LM')).toEqual(["20' Aino"]);
  });

  it('brings a change back when the coach takes it back', () => {
    const match = new Match().at(10, 5).swap('Veeti', 'Leo').at(10, 40).swap('Veeti', 'Leo');
    expect(match.shows('LM')).toEqual(["10' Veeti late", "20' Aino"]);
  });

  it('drops a late change when its player is brought on elsewhere, for good', () => {
    const match = new Match().at(11).swap('Veeti', 'Elias');
    expect(match.shows('LM')).toEqual(["20' Aino"]);
    // Off again well before LM's next change: not late a second time.
    expect(match.at(14).swap('Veeti', 'Elias').shows('LM')).toEqual(["20' Aino"]);
  });

  it('keeps a late change when its player was only on by mistake', () => {
    const match = new Match().at(11).swap('Veeti', 'Elias').at(11, 20).swap('Veeti', 'Elias');
    expect(match.shows('LM')).toEqual(["10' Veeti late", "20' Aino"]);
  });

  it('drops a late change when the next one of the same position is due', () => {
    expect(new Match().at(19, 59).shows('LM')).toEqual(["10' Veeti late", "20' Aino next"]);
    expect(new Match().at(20).shows('LM')).toEqual(["20' Aino late"]);
  });

  it('keeps a late change of a position with nothing after it', () => {
    expect(new Match().at(29).shows('ST')).toEqual(["15' Onni late"]);
  });

  it('shows nothing in extra time', () => {
    const layer = buildPlanLayer(base({ elapsedSeconds: 1900, started: true, inExtraTime: true }));
    expect(hasTurnsLeft(layer)).toBe(false);
  });
});

/** @critical point 7: the owner's bug. */
describe('several changes of one position', () => {
  const rotation = [sub('1', 10, 'LM', 'Veeti', 'Leo'), sub('2', 20, 'LM', 'Aino', 'Veeti'), sub('3', 25, 'LM', 'Leo', 'Aino')];

  it('does not bring the first change back as late when the second is made early', () => {
    const match = new Match({ subs: rotation }).at(10, 10).swap('Veeti', 'Leo').at(18).swap('Aino', 'Veeti');
    expect(match.shows('LM')).toEqual(["25' Leo"]);
  });

  it('skipping the first change and making the second leaves the first behind', () => {
    const match = new Match({ subs: rotation }).at(12).swap('Aino', 'Leo');
    expect(match.shows('LM')).toEqual(["25' Leo"]);
  });

  /** Leo starts AND returns: his disc alone could mean "nothing made yet". */
  it('knows a starter who is back early from one who never left', () => {
    const back = [sub('1', 10, 'LM', 'Veeti', 'Leo'), sub('3', 25, 'LM', 'Leo', 'Veeti')];
    const match = new Match({ subs: back }).at(10, 10).swap('Veeti', 'Leo').at(23).swap('Leo', 'Veeti');
    expect(match.shows('LM')).toEqual([]);
    const neverLeft = new Match({ subs: back }).at(23);
    expect(neverLeft.shows('LM')).toEqual(["10' Veeti late", "25' Leo"]);
  });

  it('reads a starter back shortly after the change as an undo', () => {
    const back = [sub('1', 10, 'LM', 'Veeti', 'Leo'), sub('3', 25, 'LM', 'Leo', 'Veeti')];
    const match = new Match({ subs: back }).at(10, 10).swap('Veeti', 'Leo').at(10, 30).swap('Leo', 'Veeti');
    expect(match.shows('LM')).toEqual(["10' Veeti late", "25' Leo"]);
  });

  it('keeps the return listed while the change that takes the player off waits', () => {
    const back = [sub('1', 10, 'LM', 'Veeti', 'Leo'), sub('3', 25, 'LM', 'Leo', 'Veeti')];
    expect(new Match({ subs: back }).at(10, 5).shows('LM')).toEqual(["10' Veeti late", "25' Leo"]);
  });
});

/** @critical "Ohita" in the timer view: the change is NOT made, and the plan goes on from who is on the field. */
describe('a moment skipped in the timer view', () => {
  const outAt = (match: Match, min: number) =>
    match.layer.groups.find((g) => g.timeSeconds === min * 60)!.changes.map((c) => c.outPlayerId);

  it('clears that moment and only that', () => {
    const match = new Match().at(10, 30).skip(10);
    expect(match.shows('LM')).toEqual(["20' Aino"]);
    expect(match.at(15, 30).shows('ST')).toEqual(["15' Onni late"]);
  });

  /** The bug: the next change named the player who never came on (Veeti), not the one to call off. */
  it('names the player who is really on as going off in the next change of the position', () => {
    const match = new Match().at(10, 30).skip(10);
    expect(outAt(match, 20)).toEqual(['Leo']);
    expect(outAt(match.at(20, 5), 20)).toEqual(['Leo']);
  });

  /** The bug: Leo never went off, so there was nothing to bring him back on for. */
  it('drops the return of a player the skipped change never took off', () => {
    const back = [sub('1', 10, 'LM', 'Veeti', 'Leo'), sub('3', 25, 'LM', 'Leo', 'Veeti')];
    const match = new Match({ subs: back }).at(10, 30).skip(10).at(12);
    expect(match.shows('LM')).toEqual([]);
    expect(match.at(25, 5).layer.groups).toEqual([]);
  });

  it('drops both halves of a skipped position swap', () => {
    const ring = [sub('s1', 10, 'LM', 'Vilho', 'Leo'), sub('s2', 10, 'RM', 'Leo', 'Vilho')];
    expect(new Match({ subs: ring }).at(10, 5).skip(10).layer.groups).toEqual([]);
  });

  it('taken back, the change is there as before, with the same players', () => {
    const match = new Match().at(10, 30);
    const before = match.layer.groups;
    match.skip(10).at(10, 34).unskip(10);
    expect(match.layer.groups).toEqual(before);
    expect(match.progress).toEqual(NO_PROGRESS);
  });

  it('a skipped change the coach then makes by hand counts as made', () => {
    const match = new Match().at(10, 30).skip(10).at(13).swap('Veeti', 'Leo');
    expect(match.shows('LM')).toEqual(["20' Aino"]);
    expect(outAt(match, 20)).toEqual(['Veeti']);
  });
});

/** @critical a planned MOVE: LM's own player goes to RM once LM is relieved. */
describe('a player who moves from one position to another', () => {
  const move = [sub('1', 10, 'LM', 'Veeti', 'Leo'), sub('2', 20, 'RM', 'Leo', 'Vilho')];

  it('keeps the move listed, and late when due, after "Ohita" on the change before it', () => {
    const match = new Match({ subs: move }).at(10, 3).skip(10).at(12);
    expect(match.shows('RM')).toEqual(["20' Leo"]);
    expect(match.at(20, 5).shows('RM')).toEqual(["20' Leo late"]);
    expect(match.skip(20).shows('RM')).toEqual([]);
  });

  it('keeps the move listed when the replacement is brought on elsewhere', () => {
    const match = new Match({ subs: move }).at(12).swap('Veeti', 'Eemil');
    expect(match.shows('LM')).toEqual([]);
    expect(match.shows('RM')).toEqual(["20' Leo"]);
    expect(match.at(20, 5).shows('RM')).toEqual(["20' Leo late"]);
  });

  it('drops the move once it is made', () => {
    const match = new Match({ subs: move }).at(12).swap('Veeti', 'Leo').at(20, 5).swap('Leo', 'Vilho');
    expect(match.shows('RM')).toEqual([]);
    expect(match.shows('LM')).toEqual([]);
  });

  it('drops the move when the player is brought back on somewhere else', () => {
    const match = new Match({ subs: move }).at(12).swap('Veeti', 'Leo').at(21).swap('Leo', 'Eemil');
    expect(match.shows('RM')).toEqual([]);
  });

  it('settles in one pass: running it again changes nothing', () => {
    const match = new Match({ subs: move }).at(12).swap('Veeti', 'Eemil').at(20, 5);
    expect(advancePlanProgress(match.progress, match.input())).toBe(match.progress);
  });
});

describe('advancePlanProgress', () => {
  it('returns the same object when nothing happened', () => {
    const match = new Match().at(11);
    expect(advancePlanProgress(match.progress, match.input())).toBe(match.progress);
    match.swap('Veeti', 'Leo');
    expect(advancePlanProgress(match.progress, match.input())).toBe(match.progress);
  });

  /** usePlanOnField advances during render: a second pass that changed anything would render for ever. */
  it('has nothing more to note on a second pass, whatever the first one noted', () => {
    const settled = (match: Match) => {
      const once = advancePlanProgress(match.progress, match.input());
      expect(once).not.toBe(match.progress);
      expect(advancePlanProgress(once, match.input())).toBe(once);
    };
    // A change made, one taken back, and a clock that was reset.
    const made = new Match().at(11);
    made.players = swap(made.players, 'Veeti', 'Leo');
    settled(made);
    const back = new Match().at(11).swap('Veeti', 'Leo');
    back.players = swap(back.players, 'Veeti', 'Leo');
    settled(back);
    const reset = new Match().at(11).swap('Veeti', 'Leo');
    reset.progress = { ...reset.progress, confirmed: { 900: 3000 } };
    settled(reset);
  });

  it('notes nothing before kick-off', () => {
    expect(advancePlanProgress(NO_PROGRESS, base({ players: swap([...starters, ...bench], 'Veeti', 'Leo') }))).toBe(NO_PROGRESS);
  });

  it('a clock reset to zero voids what was noted', () => {
    const match = new Match().at(11).swap('Veeti', 'Leo').skip(15);
    match.players = [...starters, ...bench];
    match.at(1);
    expect(match.shows('LM')).toEqual(["10' Veeti", "20' Aino"]);
    expect(match.shows('ST')).toEqual(["15' Onni"]);
  });
});

/** 11v11: two centre-backs share the label CB; the plan tells them apart by slot. */
describe('a label that repeats in the formation', () => {
  const pair: Point[] = [{ relX: 0.4, relY: 0.78 }, { relX: 0.6, relY: 0.78 }];
  const players = [p('Max', 0.4, 0.78), p('Sampo', 0.6, 0.78), p('Vilho', 0.96, 0.3), p('Kasper', 0.96, 0.4)];
  const cb = (id: string, min: number, slotId: string, inId: string, outId: string): PlannedGameSub => ({
    ...sub(id, min, 'CB', inId, outId), slotId,
  });
  const cbSubs = [cb('a', 35, 's2', 'Vilho', 'Max'), cb('b', 45, 's3', 'Max', 'Sampo'), cb('c', 20, 's3', 'Kasper', 'Sampo')];
  const under = (layer: PlanLayer, id: string) =>
    layer.positions.find((x) => x.occupantId === id)!.turns.map((t) => `${t.minute}' ${t.name}`);

  it('lists each one\'s changes under the right player', () => {
    const layer = buildPlanLayer(base({ subs: cbSubs, players, formationSnapPoints: pair, squadIds: [] }));
    expect(under(layer, 'Max')).toEqual(["35' Vilho"]);
    expect(under(layer, 'Sampo')).toEqual(["20' Kasper", "45' Max"]);
  });

  it('keeps them apart when a player moves from one to the other', () => {
    const match = new Match({ subs: cbSubs, players, formationSnapPoints: pair, squadIds: [] })
      .at(20, 5).swap('Kasper', 'Sampo').at(35, 5).swap('Vilho', 'Max').at(44).swap('Max', 'Kasper').at(46);
    expect(hasTurnsLeft(match.layer)).toBe(false);
  });
});

/** The formation was changed after the plan: the change has no box on the field, but the timer still has it. */
describe('a position that is not on the field any more', () => {
  it('a planned swap there still names and moves both players', () => {
    const loose = [sub('s1', 10, 'LW', 'Vilho', 'Leo'), sub('s2', 10, 'RW', 'Leo', 'Vilho')];
    const [group] = buildPlanLayer(base({ subs: loose, elapsedSeconds: 600, started: true })).groups;
    expect(group.changes.map((c) => c.pair)).toEqual([
      { inPlayerId: 'Vilho', outPlayerId: 'Leo' },
      { inPlayerId: 'Leo', outPlayerId: 'Vilho' },
    ]);
  });
});
