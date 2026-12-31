/**
 * A storage hiccup must not make a match look planless for the rest of it.
 * @critical
 */
import { act, renderHook } from '@testing-library/react';
import { RETRY_DELAYS_MS, useGamePlan } from './useGamePlan';
import { lookupGamePlan, type GamePlanLookup } from '@/utils/playtimePlanner/gamePlan';

jest.mock('@/utils/playtimePlanner/gamePlan', () => ({ lookupGamePlan: jest.fn() }));
const mockLookup = lookupGamePlan as jest.MockedFunction<typeof lookupGamePlan>;

const SUB = { id: 'a', timeSeconds: 600, slotId: 's', inPlayerId: 'p1', outPlayerId: null };
const answer = (over: Partial<GamePlanLookup> = {}): GamePlanLookup => ({
  hasPlan: true, plan: null, planGameId: null, subs: [SUB], incomplete: false, ...over,
});
const FAILED = answer({ hasPlan: false, subs: [], incomplete: true });
const pass = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  jest.useFakeTimers();
  mockLookup.mockReset();
});
afterEach(() => jest.useRealTimers());

it('asks again after a failed read instead of saying "no plan"', async () => {
  mockLookup.mockResolvedValueOnce(FAILED).mockResolvedValue(answer());
  const { result } = renderHook(() => useGamePlan('g1'));
  await pass(0);
  expect(result.current.state).toBe('loading');
  await pass(RETRY_DELAYS_MS[0]);
  expect(result.current.state).toBe('ready');
  await pass(60000);
  expect(mockLookup).toHaveBeenCalledTimes(2);
});

it('keeps what it knew when a later read fails', async () => {
  mockLookup.mockResolvedValueOnce(answer()).mockResolvedValue(FAILED);
  const { result, rerender } = renderHook(({ key }) => useGamePlan('g1', key), { initialProps: { key: 0 } });
  await pass(0);
  rerender({ key: 1 });
  await pass(120000);
  expect(result.current.lookup?.subs).toEqual([SUB]);
});

it('gives up in the end, and stops asking for a game that was left', async () => {
  mockLookup.mockResolvedValue(FAILED);
  const { result, rerender } = renderHook(({ id }) => useGamePlan(id), { initialProps: { id: 'g1' as string | null } });
  await pass(120000);
  expect(mockLookup).toHaveBeenCalledTimes(RETRY_DELAYS_MS.length + 1);
  expect(result.current.state).toBe('none');
  rerender({ id: 'g2' });
  await pass(0);
  rerender({ id: null });
  mockLookup.mockClear();
  await pass(120000);
  expect(mockLookup).not.toHaveBeenCalled();
});
