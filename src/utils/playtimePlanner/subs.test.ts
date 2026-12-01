import {
  defaultSubTimeSeconds,
  makeSub,
  addSub,
  removeSub,
  moveSubToSlot,
  setSubPlayer,
  generateSubId,
  addOrReplaceSub,
  findSubAtMinute,
  fitSubsToLength,
} from './subs';
import type { PlanGame, PlanSub } from './types';

const makeGame = (numberOfPeriods: number, periodMinutes: number): PlanGame => ({
  id: 'g1',
  label: 'Game 1',
  formationId: '5v5-2-2',
  numberOfPeriods,
  periodMinutes,
  included: true,
  startingSlots: [],
  subs: [],
});

describe('defaultSubTimeSeconds', () => {
  it('is the start of the second half for a two-period game', () => {
    expect(defaultSubTimeSeconds(makeGame(2, 12))).toBe(12 * 60);
  });

  it('is the midpoint for a single-period game', () => {
    expect(defaultSubTimeSeconds(makeGame(1, 20))).toBe(10 * 60);
  });
});

describe('generateSubId', () => {
  it('produces distinct ids', () => {
    expect(generateSubId()).not.toBe(generateSubId());
  });
});

describe('makeSub / addSub / removeSub', () => {
  it('builds a sub with the given slot, player, and time', () => {
    const sub = makeSub('s1', 'p2', 720);
    expect(sub).toMatchObject({ slotId: 's1', inPlayerId: 'p2', timeSeconds: 720 });
    expect(typeof sub.id).toBe('string');
    expect(sub.id.length).toBeGreaterThan(0);
  });

  it('appends and removes by id', () => {
    const a = makeSub('s1', 'p2', 720);
    const b = makeSub('s2', 'p3', 720);
    let subs: PlanSub[] = [];
    subs = addSub(subs, a);
    subs = addSub(subs, b);
    expect(subs).toHaveLength(2);
    subs = removeSub(subs, a.id);
    expect(subs.map((s) => s.id)).toEqual([b.id]);
  });
});

describe('moveSubToSlot / setSubPlayer (direct-manipulation stint edits)', () => {
  it('moves one sub to another slot, leaving the rest untouched', () => {
    const a = makeSub('s0', 'p2', 720);
    const b = makeSub('s1', 'p3', 900);
    const result = moveSubToSlot([a, b], a.id, 's2');
    expect(result.find((x) => x.id === a.id)).toMatchObject({ slotId: 's2', inPlayerId: 'p2', timeSeconds: 720 });
    expect(result.find((x) => x.id === b.id)).toEqual(b);
  });

  it('hands one sub to another player, leaving the rest untouched', () => {
    const a = makeSub('s0', 'p2', 720);
    const b = makeSub('s1', 'p3', 900);
    const result = setSubPlayer([a, b], a.id, 'p5');
    expect(result.find((x) => x.id === a.id)).toMatchObject({ slotId: 's0', inPlayerId: 'p5' });
    expect(result.find((x) => x.id === b.id)).toEqual(b);
  });
});

// availableSubInIds + removeSubsBringingOn were removed with the Phase-1
// single-swap-window limitation: any player is now schedulable into any sub;
// impossible same-minutes overlaps are flagged by conflicts.ts instead.

describe('addOrReplaceSub (audit bug 5: one sub per position per minute)', () => {
  const sub = (id: string, slotId: string, min: number, inPlayerId: string | null) => ({
    id,
    slotId,
    timeSeconds: min * 60,
    inPlayerId,
  });

  it('appends when the position has no change at that minute', () => {
    const subs = [sub('a', 's0', 20, 'p1')];
    expect(addOrReplaceSub(subs, sub('b', 's0', 25, 'p2'))).toHaveLength(2);
    expect(addOrReplaceSub(subs, sub('b', 's1', 20, 'p2'))).toHaveLength(2);
  });

  it('replaces the incoming player of an existing change at the same minute (keeps id, slot, time)', () => {
    const subs = [sub('a', 's0', 20, 'p1'), sub('x', 's1', 20, 'p9')];
    const out = addOrReplaceSub(subs, sub('b', 's0', 20, 'p2'));
    expect(out).toEqual([sub('a', 's0', 20, 'p2'), sub('x', 's1', 20, 'p9')]);
  });

  it('findSubAtMinute matches by whole minute within one position', () => {
    const subs = [{ id: 'a', slotId: 's0', timeSeconds: 20 * 60 + 10, inPlayerId: 'p1' }];
    expect(findSubAtMinute(subs, 's0', 20 * 60)?.id).toBe('a');
    expect(findSubAtMinute(subs, 's1', 20 * 60)).toBeUndefined();
    expect(findSubAtMinute(subs, 's0', 21 * 60)).toBeUndefined();
  });
});

describe('fitSubsToLength (audit bug 3: sub times follow the game length)', () => {
  const sub = (id: string, slotId: string, min: number) => ({ id, slotId, timeSeconds: min * 60, inPlayerId: id });
  const minutes = (subs: { timeSeconds: number }[]) => subs.map((s) => s.timeSeconds / 60);
  const g = (numberOfPeriods: number, periodMinutes: number, subs: ReturnType<typeof sub>[]) => ({
    numberOfPeriods,
    periodMinutes,
    subs,
  });

  it('2x20 -> 2x10 scales proportionally: half time stays half time (20->10, 30->15)', () => {
    const out = fitSubsToLength(g(2, 20, [sub('a', 's0', 20), sub('b', 's1', 30)]), { numberOfPeriods: 2, periodMinutes: 10 });
    expect(minutes(out)).toEqual([10, 15]);
  });

  it('2x10 -> 2x20 scales back up and rounds to whole minutes', () => {
    const out = fitSubsToLength(g(2, 10, [sub('a', 's0', 7), sub('b', 's1', 10)]), { numberOfPeriods: 2, periodMinutes: 25 });
    expect(minutes(out)).toEqual([18, 25]); // 17.5 rounds up; half time -> half time
  });

  it('keeps two changes in ONE position on different minutes (nudges the later one)', () => {
    // 2x20 -> 2x5: 20' -> 5', 21' -> 5.25' -> 5' would collide.
    const out = fitSubsToLength(g(2, 20, [sub('a', 's0', 20), sub('b', 's0', 21)]), { numberOfPeriods: 2, periodMinutes: 5 });
    expect(minutes(out)).toEqual([5, 6]);
  });

  it('pulls earlier changes back at the end of the game instead of leaving it', () => {
    // 1x40 -> 1x10: 38' -> 9.5 -> 10 (full time), 39' -> 10 -> both inside: 8', 9'.
    const out = fitSubsToLength(g(1, 40, [sub('a', 's0', 38), sub('b', 's0', 39)]), { numberOfPeriods: 1, periodMinutes: 10 });
    expect(minutes(out)).toEqual([8, 9]);
  });

  it('changes in DIFFERENT positions may share a minute; same-minute changes stay together', () => {
    const out = fitSubsToLength(
      g(2, 20, [sub('a', 's0', 20), sub('b', 's1', 21), sub('c', 's2', 20), sub('d', 's2', 20)]),
      { numberOfPeriods: 2, periodMinutes: 5 },
    );
    expect(minutes(out)).toEqual([5, 5, 5, 5]);
  });

  it('keeps order within a position (monotone) and never reaches 0 or the final whistle', () => {
    const subs = [1, 2, 3, 37, 38, 39].map((m, i) => sub(`x${i}`, 's0', m));
    const out = fitSubsToLength(g(2, 20, subs), { numberOfPeriods: 2, periodMinutes: 5 });
    const t = minutes(out);
    expect(t).toEqual([...t].sort((a, b) => a - b));
    expect(new Set(t).size).toBe(t.length);
    expect(Math.min(...t)).toBeGreaterThanOrEqual(1);
    expect(Math.max(...t)).toBeLessThanOrEqual(9);
  });

  it('period-count change scales over the whole game (2x20 -> 1x20: half time -> middle)', () => {
    expect(minutes(fitSubsToLength(g(2, 20, [sub('a', 's0', 20)]), { numberOfPeriods: 1, periodMinutes: 20 }))).toEqual([10]);
    expect(minutes(fitSubsToLength(g(1, 20, [sub('a', 's0', 10)]), { numberOfPeriods: 2, periodMinutes: 20 }))).toEqual([20]);
  });

  it('leaves kickoff changes at 0 and returns the same array when nothing moves', () => {
    const subs = [sub('a', 's0', 0)];
    expect(fitSubsToLength(g(2, 20, subs), { numberOfPeriods: 2, periodMinutes: 10 })).toBe(subs);
    const half = [sub('a', 's0', 20)];
    expect(fitSubsToLength(g(2, 20, half), { numberOfPeriods: 1, periodMinutes: 40 })).toBe(half);
  });
});
