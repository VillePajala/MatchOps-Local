/**
 * A planned match played through second by second, the way the app runs it:
 * the discs, the plan following hand-made moves (followPlayersOnField), the
 * memory of what was made, and what the field and the timer show of it.
 *
 * At EVERY second the timer and the field must agree on what is open, and
 * nothing may be highlighted earlier than a minute before its time. The
 * scenarios then check that what the coach did is what both of them show.
 * @critical
 */
import {
  advancePlanProgress,
  buildPlanLayer,
  confirmPlannedTime,
  forgetMade,
  NO_PROGRESS,
  noteMade,
  PLANNED_WARNING_SECONDS,
  type PlanLayer,
  type PlanLayerInput,
  type PlanProgress,
} from './planLayer';
import { planPrompt, type PlanPrompt } from './planPrompt';
import { followPlayersOnField, type PlannedGameSub } from './gameSubs';
import { occupantsByPosition } from './plannedChains';
import { getGameSlots } from './lineup';
import { generateSubSlots, isFieldPosition } from '@/utils/formations';
import { applyPlannedPairs, revertChange, type FieldSubChange } from '@/utils/fieldSubstitution';
import type { Player } from '@/types';

const LABEL: Record<string, string> = {
  gk: 'GK', s0: 'LB', s1: 'RB', s2: 'CDM', s3: 'LM', s4: 'RM', s5: 'CAM', s6: 'ST',
};
const slots = getGameSlots('8v8-2-1-2-1-1');
const points = slots.map((s) => ({ relX: s.relX, relY: s.relY }));
const subSlots = generateSubSlots(points.filter(isFieldPosition));
const starters: Player[] = slots.map(
  (s) => ({ id: `${LABEL[s.slotId]}1`, name: `${LABEL[s.slotId]}1`, relX: s.relX, relY: s.relY }) as Player,
);
const bench: Player[] = ['LM2', 'RM2', 'ST2', 'CAM2'].map(
  (id, i) => ({ id, name: id, relX: subSlots[i].relX, relY: subSlots[i].relY }) as Player,
);

type Change = [step: number, slotId: string, inId: string];
/**
 * The owner's test plan: rotations, a position swap (step 4) and a move (step 7).
 */
const ROTATION: Change[] = [
  [1, 's3', 'LM2'], [1, 's4', 'RM2'],
  [2, 's3', 'LM1'], [2, 's4', 'RM1'], [2, 's6', 'ST2'], [2, 's5', 'CAM2'],
  [3, 's3', 'LM2'], [3, 's4', 'RM2'],
  [4, 's0', 'RB1'], [4, 's1', 'LB1'],
  [5, 's6', 'ST1'], [5, 's5', 'CAM1'],
  [7, 's1', 'LM1'],
];
/** One moment with a chain: LM2 on, LM1 across to RM, RM1 off. */
const CHAIN: Change[] = [[1, 's3', 'LM2'], [1, 's4', 'LM1'], [3, 's3', 'RM1']];

function planOf(changes: Change[], gap: number): PlannedGameSub[] {
  const on = new Map(Object.entries(LABEL).map(([slot, label]) => [slot, `${label}1`]));
  const steps = [...new Set(changes.map(([step]) => step))];
  let n = 0;
  return steps.flatMap((step) => {
    const now = changes.filter(([s]) => s === step);
    const rows = now.map(([, slotId, inPlayerId]) => ({
      id: `x${n++}`, timeSeconds: step * gap, slotId, inPlayerId, outPlayerId: on.get(slotId)!, positionLabel: LABEL[slotId],
    }));
    now.forEach(([, slotId, inId]) => on.set(slotId, inId));
    return rows;
  });
}

class Match {
  players = [...starters, ...bench];
  progress: PlanProgress = NO_PROGRESS;
  t = 0;
  subs: PlannedGameSub[];
  private lastMade: { change: FieldSubChange; subIds: string[] } | null = null;
  constructor(readonly plan: PlannedGameSub[]) {
    this.subs = plan;
  }

  private input(): PlanLayerInput {
    return {
      subs: this.subs, players: this.players, roster: [...starters, ...bench], formationSnapPoints: points,
      squadIds: [...starters, ...bench].map((p) => p.id), elapsedSeconds: this.t, started: this.t > 0, inExtraTime: false,
      progress: this.progress,
    };
  }
  private note(): void {
    this.progress = advancePlanProgress(this.progress, this.input());
    // Settled in one pass, or the hook would render for ever.
    expect(advancePlanProgress(this.progress, this.input())).toBe(this.progress);
  }
  get layer(): PlanLayer {
    return buildPlanLayer(this.input());
  }
  get timer(): PlanPrompt {
    return planPrompt(this.layer.groups, this.players);
  }

  /** Runs the clock to `t` second by second, checking every second around a boundary and every tenth between. */
  to(t: number): this {
    while (this.t < t) {
      this.t += 1;
      const near = (time: number) => Math.abs(this.t - time) <= 2;
      const boundary = this.subs.some((s) => near(s.timeSeconds) || near(s.timeSeconds - PLANNED_WARNING_SECONDS));
      if (boundary || this.t % 10 === 0 || this.t === t) {
        this.note();
        this.check();
      } else {
        this.progress = advancePlanProgress(this.progress, this.input());
      }
    }
    return this;
  }

  /** Field and timer agree, and nothing is highlighted early. */
  check(): void {
    const { layer, timer, t } = this;
    const turns = layer.positions.flatMap((p) => p.turns);
    const lit = turns.filter((x) => x.status !== 'planned');
    const late = turns.filter((x) => x.status === 'late');
    lit.forEach((x) => expect(x.timeSeconds - t).toBeLessThanOrEqual(PLANNED_WARNING_SECONDS));
    turns.forEach((x) => expect(x.status === 'late').toBe(x.timeSeconds <= t));
    expect([...layer.comingInIds].sort()).toEqual([...new Set(lit.map((x) => x.inPlayerId))].sort());
    // The clock.
    expect(timer.alertLevel).toBe(late.length > 0 ? 'due' : lit.length > 0 ? 'warning' : 'none');
    // The card: the latest late moment, else the next; exactly the field's open changes of it.
    const wanted = late.length > 0 ? Math.max(...late.map((x) => x.timeSeconds)) : Math.min(...turns.map((x) => x.timeSeconds));
    if (turns.length === 0) {
      expect(timer.current).toBeNull();
      return;
    }
    expect(timer.current!.timeSeconds).toBe(wanted);
    expect([...timer.subIds].sort()).toEqual(turns.filter((x) => x.timeSeconds === wanted).map((x) => x.id).sort());
    expect(timer.earlier).toBe(Math.max(0, new Set(late.map((x) => x.timeSeconds)).size - 1));
  }

  /** "Tee vaihto": what the card holds, carried out. */
  make(): this {
    const { pairs, subIds } = this.timer;
    const result = applyPlannedPairs(this.players, pairs, this.players.map((p) => p.id), subSlots);
    expect(result).not.toBeNull();
    this.players = result!.players;
    this.lastMade = { change: result!.change, subIds };
    this.progress = noteMade(this.progress, subIds, this.t);
    this.note();
    this.check();
    return this;
  }
  /** "Kumoa" on its message. */
  undoMade(): this {
    this.players = revertChange(this.players, this.lastMade!.change)!;
    this.progress = forgetMade(this.progress, this.lastMade!.subIds);
    this.note();
    this.check();
    return this;
  }
  /** "Tehty". */
  done(): this {
    this.progress = confirmPlannedTime(this.progress, this.timer.current!.timeSeconds, this.t);
    this.note();
    this.check();
    return this;
  }
  /** Two discs trade places by hand; then the plan follows, as the app does it. */
  swap(a: string, b: string): this {
    const before = this.players;
    const [pa, pb] = [a, b].map((id) => before.find((p) => p.id === id)!);
    this.players = before.map((p) =>
      p.id === a ? { ...p, relX: pb.relX, relY: pb.relY } : p.id === b ? { ...p, relX: pa.relX, relY: pa.relY } : p,
    );
    this.note();
    this.subs = followPlayersOnField(this.subs, before, this.players, points, {
      elapsedSeconds: this.t, beforeKickoff: this.t === 0,
    });
    this.note();
    this.check();
    return this;
  }
  /** The planned moment `time` made by hand, one tap-tap swap at a time. */
  byHand(time: number, only?: (s: PlannedGameSub) => boolean): this {
    for (const s of this.subs.filter((x) => x.timeSeconds === time && (only?.(x) ?? true))) {
      const there = this.at(s.positionLabel!);
      if (there !== s.inPlayerId) this.swap(s.inPlayerId, there!);
    }
    return this;
  }
  /** The app closed and opened: only what is stored survives. */
  reload(): this {
    this.progress = JSON.parse(JSON.stringify(this.progress));
    this.players = JSON.parse(JSON.stringify(this.players));
    this.note();
    this.check();
    return this;
  }

  at(label: string): string | null {
    return occupantsByPosition(points, this.players).find((o) => o.positionLabel === label)!.player?.id ?? null;
  }
  get lineup(): Record<string, string | null> {
    return Object.fromEntries(Object.values(LABEL).map((l) => [l, this.at(l)]));
  }
  /** The line-up the plan asks for once every change up to `time` is made. */
  planned(time: number): Record<string, string> {
    const on = Object.fromEntries(Object.values(LABEL).map((l) => [l, `${l}1`]));
    for (const s of this.plan) if (s.timeSeconds <= time) on[s.positionLabel!] = s.inPlayerId;
    return on;
  }
  openTimes(): number[] {
    return this.layer.groups.map((g) => g.timeSeconds);
  }
}

const minutes = (n: number) => n * 60;

describe.each([['1-min steps', 60], ['5-min steps', 300]])('%s', (_name, gap) => {
  describe.each([['rotation', ROTATION], ['chain', CHAIN]])('%s', (_plan, changes) => {
    const plan = planOf(changes, gap);
    const times = [...new Set(plan.map((s) => s.timeSeconds))];
    const end = Math.max(...times) + gap;

    /** Every way of making each change in its turn ends in the planned line-up. */
    it.each([
      ['by the button, 7 s late', 7, (m: Match) => m.make()],
      ['by the button, on the second', 0, (m: Match) => m.make()],
      ['by the button, 25 s early', -25, (m: Match) => m.make()],
      ['by the button, late', gap - 5, (m: Match) => m.make()],
      ['by hand, 7 s late', 7, (m: Match, time: number) => m.byHand(time)],
      ['by hand, 25 s early', -25, (m: Match, time: number) => m.byHand(time)],
      ['by hand, late', gap - 5, (m: Match, time: number) => m.byHand(time)],
      ['by the button with a reload before and after', 7, (m: Match) => m.reload().make().reload()],
      ['by hand with a reload before and after', 7, (m: Match, time: number) => m.reload().byHand(time).reload()],
    ] as const)('%s', (_how, offset, act) => {
      const m = new Match(plan);
      for (const time of times) {
        m.to(time + offset);
        expect(m.timer.current!.timeSeconds).toBe(time);
        act(m, time);
        expect(m.lineup).toEqual(m.planned(time));
        // Gone at once, everywhere, and the next moment is up.
        expect(m.openTimes()).toEqual(times.filter((x) => x > time));
      }
      m.to(end);
      expect(m.timer.current).toBeNull();
    });

    it('undone by "Kumoa": the change is back in the card and on the field, and can be made again', () => {
      const m = new Match(plan);
      for (const time of times) {
        const open = m.to(time + 7).openTimes();
        const before = m.lineup;
        m.make().to(time + 10).undoMade();
        expect(m.lineup).toEqual(before);
        expect(m.openTimes()).toEqual(open);
        expect(m.timer.alertLevel).toBe('due');
        m.make();
      }
      expect(m.lineup).toEqual(m.planned(end));
    });

    it('confirmed with "Tehty", discs never moved: every moment is asked for once', () => {
      const m = new Match(plan);
      for (const time of times) {
        m.to(time + 7);
        expect(m.timer.current!.timeSeconds).toBe(time);
        m.done().reload();
        expect(m.openTimes()).toEqual(times.filter((x) => x > time));
      }
    });

    it('nothing made: each change is late until the next one of its position is due', () => {
      const m = new Match(plan).to(end);
      for (const g of m.layer.groups) expect(g.status).toBe('late');
      // Never two late changes at one position.
      for (const p of m.layer.positions) expect(p.turns.length).toBeLessThanOrEqual(1);
    });
  });
});

describe('the last minute, 5-min steps', () => {
  const plan = planOf(ROTATION, minutes(5));
  const statuses = (m: Match) => m.layer.groups.map((g) => g.status);

  /** Faults 1 and 2: the group after the one made was lit up to five minutes early. */
  it('highlights a group from exactly 60 s before, not from when the previous one was made', () => {
    const m = new Match(plan).to(minutes(5) + 7).make();
    expect(m.layer.comingInIds.size).toBe(0);
    expect(m.timer.alertLevel).toBe('none');
    m.to(minutes(9) - 1);
    expect(m.layer.comingInIds.size).toBe(0);
    m.to(minutes(9));
    expect(statuses(m)[0]).toBe('next');
    expect([...m.layer.comingInIds].sort()).toEqual(['CAM2', 'LM1', 'RM1', 'ST2']);
  });

  it('a late group does not light the one after it before its own last minute', () => {
    const m = new Match(plan).to(minutes(5) + 1);
    expect(statuses(m).slice(0, 2)).toEqual(['late', 'planned']);
    expect([...m.layer.comingInIds].sort()).toEqual(['LM2', 'RM2']);
    m.to(minutes(9));
    expect(statuses(m).slice(0, 2)).toEqual(['late', 'next']);
  });

  /** Fault 4: the timer let go of an unmade change after a minute. */
  it('the timer keeps a late change as long as the field does', () => {
    const m = new Match(plan).to(minutes(8));
    expect(m.timer.current!.timeSeconds).toBe(minutes(5));
    expect(m.timer.alertLevel).toBe('due');
  });
});

describe('partly made', () => {
  const plan = planOf(ROTATION, minutes(5));

  it('lists and makes only what is still open', () => {
    const m = new Match(plan).to(minutes(5) + 10).byHand(minutes(5), (s) => s.positionLabel === 'LM');
    expect(m.timer.current).toMatchObject({ inNames: ['RM2'], outNames: ['RM1'], swapNames: [] });
    m.make();
    expect(m.lineup).toEqual(m.planned(minutes(5)));
  });

  it('a chain begun by hand is finished by the button', () => {
    // First tap-tap: LM2 straight in for RM1, though LM2 belongs at LM and LM1 at RM.
    const m = new Match(planOf(CHAIN, minutes(5))).to(minutes(5) + 10).swap('LM2', 'RM1');
    expect(m.timer.current).toMatchObject({ inNames: [], outNames: [], swapNames: ['LM2', 'LM1'] });
    m.make();
    expect(m.lineup).toEqual(m.planned(minutes(5)));
  });

  it('an emptied position takes its planned player', () => {
    const m = new Match(plan).to(minutes(5) + 10);
    m.players = m.players.filter((p) => p.id !== 'LM1');
    expect(m.timer.current).toMatchObject({ inNames: ['LM2', 'RM2'], outNames: ['RM1'] });
    m.make();
    expect(m.at('LM')).toBe('LM2');
  });

  /** The player the plan takes off is on the bench already: whoever plays there goes off. */
  it('after a skipped change, the one who stands there goes off', () => {
    const m = new Match(planOf([[1, 's6', 'ST2'], [2, 's6', 'CAM2']], minutes(5))).to(minutes(10) + 5);
    expect(m.timer.current).toMatchObject({ inNames: ['CAM2'], outNames: ['ST1'] });
    m.make();
    expect(m.at('ST')).toBe('CAM2');
  });
});

/** Fault 7. */
describe('a planned position swap (LB <-> RB)', () => {
  const plan = planOf(ROTATION, minutes(5));
  const upTo = (t: number) => {
    const m = new Match(plan);
    for (const step of [1, 2, 3]) m.to(minutes(5 * step) + 7).make();
    return m.to(t);
  };

  it('is one line in the card and the button moves both players', () => {
    const m = upTo(minutes(20) + 7);
    expect(m.timer.current).toMatchObject({ inNames: [], outNames: [], swapNames: ['RB1', 'LB1'] });
    m.make();
    expect([m.at('LB'), m.at('RB')]).toEqual(['RB1', 'LB1']);
  });

  /** The app re-points the plan after a hand-made swap: it must not plan the swap back again. */
  it.each([-40, 0, 90])('made by hand %i s from its time, it is made', (offset) => {
    const m = upTo(minutes(20) + offset).swap('LB1', 'RB1');
    expect(m.openTimes()).toEqual([minutes(25), minutes(35)]);
    expect(m.subs).toBe(plan);
    m.to(minutes(24));
    expect(m.openTimes()).toEqual([minutes(25), minutes(35)]);
  });

  it.each([-40, 5])('taken back by hand (made %i s from its time), it is open again', (offset) => {
    const m = upTo(minutes(20) + offset).swap('LB1', 'RB1').to(minutes(20) + offset + 10).swap('LB1', 'RB1');
    expect(m.openTimes()[0]).toBe(minutes(20));
    m.to(minutes(20) + 40).make();
    expect([m.at('LB'), m.at('RB')]).toEqual(['RB1', 'LB1']);
  });

  it('unmade, both halves clear when the next change of either position is due', () => {
    const m = upTo(minutes(35) - 1);
    expect(m.openTimes()).toContain(minutes(20));
    m.to(minutes(35));
    expect(m.openTimes()).not.toContain(minutes(20));
  });
});

/** The plan follows the players (followPlayersOnField), and what is made stays made. */
describe('two players trade places on their own during the match', () => {
  const plan = planOf(ROTATION, minutes(5));

  it('after the first change: nothing is lost and nothing comes back', () => {
    const m = new Match(plan).to(minutes(5) + 7).make().to(minutes(7)).swap('LM2', 'RM2');
    expect(m.openTimes()).toEqual([10, 15, 20, 25, 35].map(minutes));
    // LM1 comes on for LM2, who now plays RM.
    m.to(minutes(10) + 5).make();
    expect([m.at('RM'), m.at('LM')]).toEqual(['LM1', 'RM1']);
  });

  it('with a change late: it is still to be made, for the player it was planned for', () => {
    const m = new Match(plan).to(minutes(5) + 20).swap('LM1', 'RM1');
    expect(m.timer.current).toMatchObject({ timeSeconds: minutes(5), outNames: ['RM1', 'LM1'] });
    m.make();
    expect([m.at('RM'), m.at('LM')]).toEqual(['LM2', 'RM2']);
  });

  it('long before a planned swap, with other changes first, it is no planned swap', () => {
    const early: Change[] = [[2, 's3', 'LM2'], [4, 's3', 'RM1'], [4, 's4', 'LM2']];
    const m = new Match(planOf(early, minutes(5))).to(minutes(2)).swap('LM1', 'RM1');
    expect(m.openTimes()).toEqual([minutes(10), minutes(20)]);
    m.to(minutes(10)).make();
    expect(m.at('RM')).toBe('LM2');
  });
});

describe('the clock', () => {
  const plan = planOf(ROTATION, 60);

  it('stands at the break: the change of that second stays due', () => {
    const m = new Match(plan).to(60);
    for (let i = 0; i < 3; i++) m.reload();
    expect(m.timer.alertLevel).toBe('due');
  });

  it('a reset forgets "Tehty" for good, also when the clock runs past that second again', () => {
    const m = new Match(plan).to(75).done();
    m.t = 0;
    m.to(80);
    expect(m.timer.current!.timeSeconds).toBe(60);
  });
});

/**
 * Anything a coach may do, in any order (a fixed pseudo-random run): the checks
 * in Match hold at every second and every action settles.
 * @edge-case
 */
describe('a restless coach', () => {
  it.each(Array.from({ length: 30 }, (_, i) => i + 1))('run %i', (seed) => {
    let state = seed * 7919;
    const next = (n: number) => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return Math.floor((state / 2147483648) * n);
    };
    const m = new Match(planOf(next(2) ? ROTATION : CHAIN, next(2) ? 60 : 120));
    const everyone = m.players.map((p) => p.id);
    let undoable = false;
    for (let i = 0; i < 40; i++) {
      m.to(m.t + 1 + next(25));
      const what = next(6);
      if (what === 0 && m.timer.current?.status !== 'planned' && m.timer.pairs.some((p) => p.outPlayerId || p.spot)) {
        const { subIds } = m.timer;
        m.make();
        const open = m.layer.groups.flatMap((g) => g.changes.map((c) => c.id));
        expect(open.filter((id) => subIds.includes(id))).toEqual([]);
        undoable = true;
        continue;
      }
      if (what === 1 && undoable) m.undoMade();
      if (what === 2 && m.timer.current) m.done();
      if (what === 3) m.reload();
      if (what >= 4) {
        const [a, b] = [everyone[next(12)], everyone[next(12)]];
        if (a !== b) m.swap(a, b);
      }
      undoable = false;
      // Never two on one spot, never anyone lost.
      expect(new Set(m.players.map((p) => `${p.relX},${p.relY}`)).size).toBe(12);
    }
  });
});
