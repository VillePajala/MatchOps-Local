import { hidePlanPrompt, readHiddenPlanPrompts } from './hiddenPlanPrompts';
import logger from '@/utils/logger';

jest.mock('@/utils/logger', () => ({ __esModule: true, default: { warn: jest.fn() } }));

describe('hiddenPlanPrompts', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => jest.restoreAllMocks());

  it('remembers the hidden plans, the latest twenty', () => {
    expect(readHiddenPlanPrompts().size).toBe(0);
    for (let i = 0; i < 25; i++) expect(hidePlanPrompt(`plan${i}`)).toBe(true);
    const kept = readHiddenPlanPrompts();
    expect(kept.size).toBe(20);
    expect(kept.has('plan24')).toBe(true);
    expect(kept.has('plan0')).toBe(false);
  });

  /** @edge-case blocked or full storage: the card is hidden for this visit only. */
  it('says so when storage refuses, and never throws', () => {
    jest.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    expect(hidePlanPrompt('plan1')).toBe(false);
    expect(logger.warn).toHaveBeenCalled();
    jest.spyOn(window.localStorage, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    expect(readHiddenPlanPrompts().size).toBe(0);
  });
});
