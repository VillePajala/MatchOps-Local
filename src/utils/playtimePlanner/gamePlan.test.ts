/**
 * The ONE "has a plan" test, shared by Home and the match field (plan-visible
 * spec, logic L3). Home used to look at the plan link and the field at the
 * planned subs, so they could disagree: a plan without subs made Home say
 * "ready" while the field had no plan view, and a deleted plan left its subs
 * behind.
 * @critical
 */
import { hasGamePlan, lookupGamePlan } from './gamePlan';
import { getPlanLink } from './planLinks';
import { getPlan } from './storage';
import { getGameSubs } from './gameSubs';
import type { PlaytimePlan } from './types';
import type { PlannedGameSub } from './gameSubs';

jest.mock('./planLinks', () => ({ getPlanLink: jest.fn() }));
jest.mock('./storage', () => ({ getPlan: jest.fn() }));
jest.mock('./gameSubs', () => ({ getGameSubs: jest.fn() }));
jest.mock('@/utils/logger', () => ({ __esModule: true, default: { warn: jest.fn() } }));

const mockLink = getPlanLink as jest.MockedFunction<typeof getPlanLink>;
const mockPlan = getPlan as jest.MockedFunction<typeof getPlan>;
const mockSubs = getGameSubs as jest.MockedFunction<typeof getGameSubs>;

const plan = (gameIds: string[]): PlaytimePlan =>
  ({ id: 'plan1', name: 'Talviturnaus', games: gameIds.map((id) => ({ id })) }) as unknown as PlaytimePlan;
const sub: PlannedGameSub = { id: 's', timeSeconds: 600, slotId: 'x', inPlayerId: 'p1', outPlayerId: null };

beforeEach(() => {
  jest.clearAllMocks();
});

describe('hasGamePlan', () => {
  it('is true for a linked plan, even without planned subs', () => {
    expect(hasGamePlan({ linkedPlan: true, plannedSubCount: 0 })).toBe(true);
  });
  it('is true for planned subs whose plan was deleted', () => {
    expect(hasGamePlan({ linkedPlan: false, plannedSubCount: 3 })).toBe(true);
  });
  it('is false with neither', () => {
    expect(hasGamePlan({ linkedPlan: false, plannedSubCount: 0 })).toBe(false);
  });
});

describe('lookupGamePlan', () => {
  it('finds the linked plan and the planned subs', async () => {
    mockLink.mockResolvedValue({ planId: 'plan1', planGameId: 'g2' });
    mockPlan.mockResolvedValue(plan(['g1', 'g2']));
    mockSubs.mockResolvedValue([sub]);
    const r = await lookupGamePlan('game-a');
    expect(r.hasPlan).toBe(true);
    expect(r.plan?.id).toBe('plan1');
    expect(r.planGameId).toBe('g2');
    expect(r.subs).toEqual([sub]);
  });

  it('ignores a link to a plan game that no longer exists, but keeps the subs', async () => {
    mockLink.mockResolvedValue({ planId: 'plan1', planGameId: 'gone' });
    mockPlan.mockResolvedValue(plan(['g1']));
    mockSubs.mockResolvedValue([sub]);
    const r = await lookupGamePlan('game-a');
    expect(r.plan).toBeNull();
    expect(r.planGameId).toBeNull();
    expect(r.hasPlan).toBe(true);
  });

  it('says no plan when there is no link and no subs', async () => {
    mockLink.mockResolvedValue(null);
    mockSubs.mockResolvedValue([]);
    const r = await lookupGamePlan('game-a');
    expect(r.hasPlan).toBe(false);
    expect(mockPlan).not.toHaveBeenCalled();
  });

  /** @edge-case one failing store must not hide what the other one knows. */
  it('survives a failing link store', async () => {
    mockLink.mockRejectedValue(new Error('boom'));
    mockSubs.mockResolvedValue([sub]);
    const r = await lookupGamePlan('game-a');
    expect(r.hasPlan).toBe(true);
    expect(r.plan).toBeNull();
    expect(r.incomplete).toBe(true);
  });

  it('survives a failing subs store', async () => {
    mockLink.mockResolvedValue({ planId: 'plan1', planGameId: 'g1' });
    mockPlan.mockResolvedValue(plan(['g1']));
    mockSubs.mockRejectedValue(new Error('boom'));
    const r = await lookupGamePlan('game-a');
    expect(r.hasPlan).toBe(true);
    expect(r.subs).toEqual([]);
    expect(r.incomplete).toBe(true);
  });

  it('is complete when both stores answered, whatever they held', async () => {
    mockLink.mockResolvedValue(null);
    mockSubs.mockResolvedValue([]);
    expect((await lookupGamePlan('game-a')).incomplete).toBe(false);
  });
});
