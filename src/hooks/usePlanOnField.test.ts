/**
 * The plan's state in a running match: it must settle (no render loop), keep
 * its identity while nothing changes (the field repaints on a new layer), and
 * never carry one match's state into another.
 * @critical
 */
import { act, renderHook } from '@testing-library/react';
import { usePlanOnField, type UsePlanOnFieldInput } from './usePlanOnField';
import type { PlannedGameSub } from '@/utils/playtimePlanner/gameSubs';
import type { Player } from '@/types';

const disc = (id: string, relX: number): Player => ({ id, name: id, relX, relY: 0.5 }) as Player;
const FIELD = [disc('Leo', 0.25), disc('Eemi', 0.75), disc('Noel', 0.96), disc('Aino', 0.97)];
const NOEL_ON = [disc('Leo', 0.96), disc('Eemi', 0.75), disc('Noel', 0.25), disc('Aino', 0.97)];
const POINTS = [{ relX: 0.25, relY: 0.5 }, { relX: 0.75, relY: 0.5 }];
const SUBS: PlannedGameSub[] = [
  { id: 'a', timeSeconds: 600, slotId: 'l', positionLabel: 'LM', inPlayerId: 'Noel', outPlayerId: 'Leo' },
  { id: 'b', timeSeconds: 900, slotId: 'r', positionLabel: 'RM', inPlayerId: 'Aino', outPlayerId: 'Eemi' },
];
const SQUAD = FIELD.map((p) => p.id);

const input = (over: Partial<UsePlanOnFieldInput> = {}): UsePlanOnFieldInput => ({
  gameId: 'g1',
  subs: SUBS,
  enabled: true,
  onTacticsBoard: false,
  players: FIELD,
  roster: FIELD,
  formationSnapPoints: POINTS,
  squadIds: SQUAD,
  elapsedSeconds: 100,
  started: true,
  inExtraTime: false,
  ...over,
});

const setup = (first: Partial<UsePlanOnFieldInput> = {}) => {
  let renders = 0;
  const hook = renderHook((props: UsePlanOnFieldInput) => {
    renders += 1;
    return usePlanOnField(props);
  }, { initialProps: input(first) });
  return {
    ...hook,
    go: (over: Partial<UsePlanOnFieldInput>) => {
      renders = 0;
      hook.rerender(input({ ...first, ...over }));
      return renders;
    },
  };
};

beforeEach(() => localStorage.clear());

it('keeps the same layer, prompt and tags from second to second, and renders once a second', () => {
  const { result, go } = setup();
  const { layer, prompt, waitingPositions } = result.current;
  expect(layer).toBeDefined();
  for (const elapsedSeconds of [101, 102, 300, 539]) {
    expect(go({ elapsedSeconds })).toBe(1);
    expect(result.current.layer).toBe(layer);
    expect(result.current.prompt).toBe(prompt);
    expect(result.current.waitingPositions).toBe(waitingPositions);
  }
  go({ elapsedSeconds: 540 });
  expect(result.current.layer).not.toBe(layer);
  expect(result.current.prompt.alertLevel).toBe('warning');
});

it('settles in a render or two when a change is made, also with new arrays every render', () => {
  const { result, go } = setup({ elapsedSeconds: 600 });
  expect(result.current.prompt.current).toMatchObject({ timeSeconds: 600, status: 'late' });
  const fresh = () => ({ elapsedSeconds: 605, players: NOEL_ON.map((p) => ({ ...p })), subs: [...SUBS], squadIds: [...SQUAD] });
  expect(go(fresh())).toBeLessThanOrEqual(3);
  expect(result.current.prompt.current?.timeSeconds).toBe(900);
  expect(go(fresh())).toBeLessThanOrEqual(2);
});

it('the tag of a waiting player follows the plan and goes once they are on', () => {
  const { result, go } = setup({ elapsedSeconds: 600 });
  expect([...result.current.waitingPositions]).toEqual([['Noel', 'LM'], ['Aino', 'RM']]);
  go({ subs: [{ ...SUBS[0], positionLabel: 'RM' }, { ...SUBS[1], positionLabel: 'LM' }] });
  expect(result.current.waitingPositions.get('Noel')).toBe('RM');
  go({ players: NOEL_ON });
  expect([...result.current.waitingPositions]).toEqual([['Aino', 'RM']]);
});

it('another match starts from its own state, and coming back finds the first as it was', () => {
  const { result, go } = setup({ elapsedSeconds: 600 });
  act(() => result.current.skipTime(600));
  expect(result.current.prompt.current?.timeSeconds).toBe(900);
  go({ gameId: 'g2', elapsedSeconds: 600 });
  expect(result.current.prompt.current?.timeSeconds).toBe(600);
  go({ gameId: 'g1', elapsedSeconds: 610 });
  expect(result.current.prompt.current?.timeSeconds).toBe(900);
});

/** While a match loads, its id comes before its clock and discs. */
it('notes nothing against another match\'s clock and discs', () => {
  const { result, go } = setup({ gameId: 'g2', enabled: false, players: NOEL_ON, elapsedSeconds: 800 });
  expect(result.current.prompt.current).toBeNull();
  expect(result.current.layer).toBeUndefined();
  go({ gameId: 'g2', enabled: true, players: FIELD, elapsedSeconds: 800 });
  expect(result.current.prompt.current).toMatchObject({ timeSeconds: 600, status: 'late' });
});

it('the tactics board hides the field\'s layer but not the timer\'s card', () => {
  const { result } = setup({ onTacticsBoard: true, elapsedSeconds: 600 });
  expect(result.current.available).toBe(false);
  expect(result.current.layer).toBeUndefined();
  expect(result.current.prompt.alertLevel).toBe('due');
});

/** A quick visit to Home right after the tap must not bring the change back. */
it('what the coach just marked survives leaving the match at once', () => {
  const first = setup({ elapsedSeconds: 600 });
  act(() => {
    first.result.current.markMade(['a']);
    first.rerender(input({ elapsedSeconds: 600, players: NOEL_ON }));
  });
  first.unmount();
  const { result } = setup({ elapsedSeconds: 640, players: NOEL_ON });
  expect(result.current.prompt.current?.timeSeconds).toBe(900);

  const second = setup({ gameId: 'g3', elapsedSeconds: 600 });
  act(() => second.result.current.skipTime(600));
  second.unmount();
  expect(setup({ gameId: 'g3', elapsedSeconds: 640 }).result.current.prompt.current?.timeSeconds).toBe(900);
});

it('gives the bench its order and state: by moment, then as the plan lists them', () => {
  // Listed right before left, the other way round than on the field.
  const together = [{ ...SUBS[1], timeSeconds: 600 }, SUBS[0]];
  const { result, go } = setup({ subs: together });
  expect([...result.current.benchTurns]).toEqual([
    ['Aino', { minute: 10, status: 'planned' }],
    ['Noel', { minute: 10, status: 'planned' }],
  ]);
  const { benchTurns } = result.current;
  go({ elapsedSeconds: 300 });
  expect(result.current.benchTurns).toBe(benchTurns);
  go({ elapsedSeconds: 540 });
  expect(result.current.benchTurns.get('Noel')).toEqual({ minute: 10, status: 'next' });
  go({ elapsedSeconds: 600 });
  expect(result.current.benchTurns.get('Noel')).toEqual({ minute: 10, status: 'late' });
  go({ elapsedSeconds: 605, players: NOEL_ON });
  expect(result.current.benchTurns.has('Noel')).toBe(false);
});

/** The bench ring and minute read this state, the field's box the layer's: they turn together. */
it('a sub\'s turn goes with the box on the field: last minute, due, made, undone, confirmed', () => {
  const { result, go } = setup({ elapsedSeconds: 539 });
  const states = () => [
    result.current.benchTurns.get('Noel')?.status,
    result.current.layer?.positions.flatMap((p) => p.turns).find((turn) => turn.inPlayerId === 'Noel')?.status,
  ];
  expect(states()).toEqual(['planned', 'planned']);
  go({ elapsedSeconds: 540 });
  expect(states()).toEqual(['next', 'next']);
  go({ elapsedSeconds: 600 });
  expect(states()).toEqual(['late', 'late']);
  // "Tee vaihto", then "Kumoa".
  act(() => result.current.markMade(['a']));
  go({ elapsedSeconds: 605, players: NOEL_ON });
  expect(states()).toEqual([undefined, undefined]);
  act(() => result.current.unmarkMade(['a']));
  go({ elapsedSeconds: 608, players: FIELD });
  expect(states()).toEqual(['late', 'late']);
  // Confirmed as done without moving anyone.
  act(() => result.current.skipTime(600));
  go({ elapsedSeconds: 610, players: FIELD });
  expect(states()).toEqual([undefined, undefined]);
});

/**
 * "Ohita" and its Kumoa, and what phones already have stored: a match in play when
 * the app updates keeps the moments marked with the old "Tehty" under the same key.
 * @critical
 */
it('a skipped moment stays skipped over a reload until it is taken back', () => {
  const first = setup({ elapsedSeconds: 600 });
  act(() => first.result.current.skipTime(600));
  first.unmount();
  const second = setup({ elapsedSeconds: 602 });
  expect(second.result.current.prompt.current?.timeSeconds).toBe(900);
  act(() => second.result.current.unskipTime(600));
  expect(second.result.current.prompt.current).toMatchObject({ timeSeconds: 600, status: 'late' });
  second.unmount();
  expect(setup({ elapsedSeconds: 604 }).result.current.prompt.current?.timeSeconds).toBe(600);
});

it('reads the marks an older version stored, and names who is really on', () => {
  localStorage.setItem('matchops_field_plan', JSON.stringify({ g1: { hidden: false, made: {}, broughtOn: {}, confirmed: { 600: 605 } } }));
  const chain = [SUBS[0], { ...SUBS[1], slotId: 'l', positionLabel: 'LM', outPlayerId: 'Noel' }];
  const { result } = setup({ subs: chain, elapsedSeconds: 900 });
  expect(result.current.prompt.current).toMatchObject({ timeSeconds: 900, inNames: ['Aino'], outNames: ['Leo'] });
});

it('another player planned for a skipped minute is a new change; the same plan carried over again is not', () => {
  const { result, go } = setup({ elapsedSeconds: 600 });
  act(() => result.current.skipTime(600));
  go({ elapsedSeconds: 602, subs: [{ ...SUBS[0], id: 'new-id', slotId: 'moved' }, SUBS[1]] });
  expect(result.current.prompt.current?.timeSeconds).toBe(900);
  go({ elapsedSeconds: 604, subs: [{ ...SUBS[0], id: 'other', inPlayerId: SUBS[1].inPlayerId }] });
  expect(result.current.prompt.current).toMatchObject({ timeSeconds: 600, status: 'late' });
});

it('a skipped change moved to a later minute shows again', () => {
  const { result, go } = setup({ elapsedSeconds: 600 });
  act(() => result.current.skipTime(600));
  go({ elapsedSeconds: 660, subs: [{ ...SUBS[0], timeSeconds: 720 }, SUBS[1]] });
  expect(result.current.prompt.current).toMatchObject({ timeSeconds: 720, status: 'next' });
});
