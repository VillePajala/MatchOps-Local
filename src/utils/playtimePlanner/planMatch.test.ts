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
  skipPlannedTime,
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
import { buildPrefillFromPlan } from './prefill';
import { suggestFairShareLineup } from './suggest';
import { makeSub } from './subs';
import type { PlaytimePlan } from './types';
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
  /** Planned, but not in the match squad (nor on a disc). */
  absent: string[] = [];
  subs: PlannedGameSub[];
  private lastMade: { change: FieldSubChange; subIds: string[] } | null = null;
  constructor(readonly plan: PlannedGameSub[]) {
    this.subs = plan;
  }

  private get squad(): string[] {
    return [...starters, ...bench].map((p) => p.id).filter((id) => !this.absent.includes(id));
  }
  private input(): PlanLayerInput {
    return {
      subs: this.subs, players: this.players, roster: [...starters, ...bench], formationSnapPoints: points,
      squadIds: this.squad, elapsedSeconds: this.t, started: this.t > 0, inExtraTime: false,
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
    const along = layer.groups.find((g) => g.timeSeconds === wanted)!.along.flatMap((a) => (a.id === null ? [] : [a.id]));
    expect([...timer.subIds].sort()).toEqual(
      [...turns.filter((x) => x.timeSeconds === wanted).map((x) => x.id), ...along].sort(),
    );
    expect(timer.earlier).toBe(Math.max(0, new Set(late.map((x) => x.timeSeconds)).size - 1));
  }

  /** Our players on the pitch, and the positions somebody stands at. */
  private get filled() {
    const occupied = occupantsByPosition(points, this.players).filter((o) => o.player);
    return { count: this.players.filter((p) => p.relX! < 0.9).length, positions: occupied.map((o) => o.positionLabel) };
  }

  /**
   * "Tee vaihto": what the card holds, carried out. Whatever came before, it
   * never leaves the team short nor a position empty, and the card names
   * everyone who moves.
   */
  make(): this {
    const { pairs, subIds, current } = this.timer;
    const { filled, players: before } = this;
    const result = applyPlannedPairs(this.players, pairs, this.squad, subSlots);
    expect(result).not.toBeNull();
    this.players = result!.players;
    expect(this.filled.count).toBeGreaterThanOrEqual(filled.count);
    expect(this.filled.positions).toEqual(expect.arrayContaining(filled.positions));
    const named = [...current!.inNames, ...current!.outNames, ...current!.swapNames];
    const moved = this.players.filter((p) => {
      const was = before.find((b) => b.id === p.id)!;
      return was.relX !== p.relX || was.relY !== p.relY;
    });
    // A player who goes off is named by the plan where the discs lag behind it (changeAsItStands).
    expect(named).toEqual(expect.arrayContaining(moved.filter((p) => p.relX! < 0.9).map((p) => p.name)));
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
  /** "Ohita". */
  skip(): this {
    this.progress = skipPlannedTime(this.progress, this.subs, this.timer.current!.timeSeconds, this.t);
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

/** A fixed pseudo-random run: `next(n)` gives 0..n-1. */
function random(seed: number): (n: number) => number {
  let state = seed;
  return (n) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * n);
  };
}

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

    it('skipped with "Ohita": a skipped moment never comes back, and the rest name who is really on', () => {
      const m = new Match(plan);
      const kickOff = m.lineup;
      const on = new Set(Object.values(kickOff));
      for (const time of times) {
        m.to(time + 7);
        // A moment can be over by itself: nobody was called off, so nobody returns.
        if (m.timer.current?.timeSeconds !== time) {
          for (const s of plan.filter((x) => x.timeSeconds === time)) expect(on.has(s.inPlayerId)).toBe(true);
        } else {
          for (const c of m.layer.groups.find((g) => g.timeSeconds === time)!.changes) {
            expect(on.has(c.outPlayerId!)).toBe(true);
            expect(c.outPlayerId).toBe(m.at(plan.find((s) => s.id === c.id)!.positionLabel!));
          }
          m.skip().reload();
        }
        expect(m.openTimes().filter((x) => x <= time)).toEqual([]);
      }
      expect(m.lineup).toEqual(kickOff);
    });

    it('nothing made: each change is late until the next one of its position is due', () => {
      const m = new Match(plan).to(end);
      for (const g of m.layer.groups) expect(g.status).toBe('late');
      // Never two late changes at one position.
      for (const p of m.layer.positions) expect(p.turns.length).toBeLessThanOrEqual(1);
    });
  });
});

/**
 * The app's own even plan, made into a match: players go off, come back on
 * (often in another position) and two keepers may change halves. Every moment
 * is made with "Tee vaihto", undone and made again, and the pitch is always the
 * planned one.
 */
describe('a suggested plan where players come back on', () => {
  const everybody = [...starters, ...bench];
  const suggested = (periodMinutes: number, twoKeepers: boolean): PlannedGameSub[] => {
    const ids = everybody.map((_, i) => `p${i}`);
    const empty: PlaytimePlan = {
      id: 'plan', name: 'Plan', version: 1, createdAt: 'x', updatedAt: 'x',
      players: ids.map((id) => ({ id, name: id })),
      games: [{
        id: 'g', label: 'G', formationId: '8v8-2-1-2-1-1', numberOfPeriods: 2, periodMinutes, included: true,
        startingSlots: twoKeepers ? [{ slotId: 'gk', playerId: 'p0' }] : [],
        subs: twoKeepers ? [makeSub('gk', 'p1', periodMinutes * 60)] : [],
      }],
    };
    const plan = suggestFairShareLineup(empty);
    const [game] = plan.games;
    // The match below knows its players by where they start: give them those names.
    const named = new Map(game.startingSlots.map((s) => [s.playerId!, `${LABEL[s.slotId]}1`]));
    ids.filter((id) => !named.has(id)).forEach((id, i) => named.set(id, bench[i].id));
    const renamed: PlaytimePlan = {
      ...plan,
      players: everybody.map(({ id, name }) => ({ id, name })),
      games: [{
        ...game,
        startingSlots: game.startingSlots.map((s) => ({ ...s, playerId: named.get(s.playerId!)! })),
        subs: game.subs.map((s) => ({ ...s, inPlayerId: named.get(s.inPlayerId!)! })),
      }],
    };
    return buildPrefillFromPlan(renamed, renamed.games[0], everybody).plannedSubs;
  };

  it.each([
    ['2 x 25, one keeper', 25, false],
    ['2 x 30, one keeper', 30, false],
    ['2 x 25, two keepers', 25, true],
    ['2 x 30, two keepers', 30, true],
  ] as const)('%s', (_name, periodMinutes, twoKeepers) => {
    const plan = suggested(periodMinutes, twoKeepers);
    const times = [...new Set(plan.map((s) => s.timeSeconds))].sort((a, b) => a - b);
    expect(times.length).toBeGreaterThan(1);
    // Somebody who started, or already came on, comes on (again).
    const startedOrOn = new Set(starters.map((p) => p.id));
    expect(plan.some((s) => startedOrOn.has(s.inPlayerId) || !startedOrOn.add(s.inPlayerId))).toBe(true);

    const m = new Match(plan);
    for (const time of times) {
      m.to(time + 7);
      expect(m.timer.current!.timeSeconds).toBe(time);
      const before = m.lineup;
      m.make().to(time + 20).undoMade();
      expect(m.lineup).toEqual(before);
      m.make();
      expect(m.lineup).toEqual(m.planned(time));
      expect(m.openTimes()).toEqual(times.filter((x) => x > time));
    }
    m.to(periodMinutes * 2 * 60);
    expect(m.timer.current).toBeNull();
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

/** "Tee vaihto" for a player whose own earlier change is not on the discs. */
describe('a change that takes a player from a position they should have left already', () => {
  // 1: LM2 on for LB1. 2: LB1 back on for ST1.
  const BEHIND: Change[] = [[1, 's0', 'LM2'], [2, 's6', 'LB1']];
  const plan = planOf(BEHIND, minutes(5));

  /** @critical The team was left with a hole at LB and one player short. */
  it.each([['late', false], ['only marked "Ohita"', true]])('the earlier change %s: both are made, and undone, together', (_how, tehty) => {
    const m = new Match(plan).to(minutes(5) + 5);
    if (tehty) m.skip();
    m.to(minutes(10) + 5);
    const { lineup } = m;
    const open = m.openTimes();
    expect(m.timer.current).toMatchObject({ inNames: ['LM2'], outNames: ['ST1'], swapNames: ['LB1'] });
    m.make();
    expect([m.at('LB'), m.at('ST')]).toEqual(['LM2', 'LB1']);
    expect(m.openTimes()).toEqual([]);
    m.undoMade();
    expect(m.lineup).toEqual(lineup);
    expect(m.openTimes()).toEqual(open);
  });

  it('several changes behind: the whole line is made', () => {
    // RB1 to LB (for LB1) with RM2 on at RB, then LB1 to ST.
    const m = new Match(planOf([[1, 's0', 'RB1'], [1, 's1', 'RM2'], [2, 's6', 'LB1']], minutes(5))).to(minutes(10) + 5);
    m.make();
    expect([m.at('RB'), m.at('LB'), m.at('ST')]).toEqual(['RM2', 'RB1', 'LB1']);
  });

  it('the earlier player plays somewhere else by now: the one going off takes the place', () => {
    const m = new Match(plan).to(minutes(5) + 5).swap('LM2', 'CDM1').to(minutes(10) + 5);
    expect(m.timer.current).toMatchObject({ inNames: [], outNames: [], swapNames: ['LB1', 'ST1'] });
    m.make();
    expect([m.at('LB'), m.at('ST')]).toEqual(['ST1', 'LB1']);
  });

  it('nobody to take the place and nobody going off: nobody moves', () => {
    const m = new Match(plan).to(minutes(5) + 5).swap('LM2', 'CDM1');
    m.players = m.players.filter((p) => p.id !== 'ST1');
    m.to(minutes(10) + 5);
    expect(m.timer.current!.timeSeconds).toBe(minutes(10));
    expect(m.timer.pairs).toEqual([]);
  });

  it('the earlier player is not in the squad: nobody frees the position, so nothing is asked for', () => {
    const m = new Match(plan);
    m.absent = ['LM2'];
    expect(m.to(minutes(10) + 5).timer.current).toBeNull();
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

  it('a reset forgets "Ohita" for good, also when the clock runs past that second again', () => {
    const m = new Match(plan).to(75).skip();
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
  /** Changes skipped or only marked "Ohita", then one made: the plan is behind on the discs. */
  it.each(Array.from({ length: 60 }, (_, i) => i + 1))('plan behind on the discs, run %i', (seed) => {
    const next = random(seed * 104729);
    // A random plan with players who come on, move between positions and return.
    const labels = Object.keys(LABEL).filter((slot) => slot !== 'gk');
    const on = new Map(labels.map((slot) => [slot, `${LABEL[slot]}1`]));
    const changes: Change[] = [];
    for (let step = 1; step <= 6; step++) {
      const before = new Map(on);
      for (const slot of labels.filter(() => next(3) === 0)) {
        const fresh = [...starters.slice(1), ...bench].map((p) => p.id).filter((id) => ![...on.values()].includes(id));
        const across = labels.map((l) => before.get(l)!).filter((id) => id !== on.get(slot) && ![...on.values()].includes(id));
        const pool = next(2) && across.length ? across : fresh;
        const inId = pool[next(pool.length)];
        changes.push([step, slot, inId]);
        on.set(slot, inId);
      }
    }
    if (changes.length === 0) return;
    const m = new Match(planOf(changes, 90));
    if (next(3) === 0) m.absent = [bench[next(bench.length)].id];
    for (let i = 0; i < 30; i++) {
      m.to(m.t + 5 + next(40));
      if (!m.timer.current || m.timer.current.status === 'planned') continue;
      const what = next(5);
      if (what < 2) m.skip();
      else if (what === 2 && m.timer.pairs.length > 0) {
        const { lineup, openTimes } = { lineup: m.lineup, openTimes: m.openTimes() };
        m.make();
        if (next(2)) {
          m.undoMade();
          expect(m.lineup).toEqual(lineup);
          expect(m.openTimes()).toEqual(openTimes);
        }
      }
    }
  });

  it.each(Array.from({ length: 30 }, (_, i) => i + 1))('run %i', (seed) => {
    const next = random(seed * 7919);
    const m = new Match(planOf(next(2) ? ROTATION : CHAIN, next(2) ? 60 : 120));
    const everyone = m.players.map((p) => p.id);
    let undoable = false;
    for (let i = 0; i < 40; i++) {
      m.to(m.t + 1 + next(25));
      const what = next(6);
      if (what === 0 && m.timer.current?.status !== 'planned' && m.timer.pairs.length > 0) {
        const { subIds } = m.timer;
        m.make();
        const open = m.layer.groups.flatMap((g) => g.changes.map((c) => c.id));
        expect(open.filter((id) => subIds.includes(id))).toEqual([]);
        undoable = true;
        continue;
      }
      if (what === 1 && undoable) m.undoMade();
      if (what === 2 && m.timer.current) m.skip();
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
