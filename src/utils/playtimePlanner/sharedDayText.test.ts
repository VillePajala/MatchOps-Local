import type { Tournament } from '@/types';
import type { AppState } from '@/types/game';
import { getTournaments, updateTournament } from '@/utils/tournaments';
import {
  clearMovedPlanTexts,
  planTournamentId,
  saveTournamentDayText,
  sharedTextForPlan,
  tournamentDayText,
} from './sharedDayText';
import { getPlan, savePlan } from './storage';
import type { PlaytimePlan } from './types';

jest.mock('@/utils/tournaments', () => ({ getTournaments: jest.fn(), updateTournament: jest.fn() }));
jest.mock('@/utils/logger', () => ({ __esModule: true, default: { warn: jest.fn(), error: jest.fn() } }));
jest.mock('./storage', () => ({ getPlan: jest.fn(), savePlan: jest.fn() }));

const plan = (id: string, dayReport?: string, createdAt = '2026-12-01T10:00:00Z') =>
  ({ id, name: id, createdAt, games: [], players: [], ...(dayReport ? { dayReport } : {}) }) as unknown as PlaytimePlan;
const game = (tournamentId: string) => ({ tournamentId }) as unknown as AppState;
const link = (planId: string, planGameId: string) => ({ planId, planGameId }) as never;

const games = { game_1_a: game('t1'), game_2_b: game('t1'), game_3_c: game('t1'), game_4_d: game('') };
const links = {
  game_1_a: link('sat', 'g1'),
  game_2_b: link('sat', 'g2'),
  game_3_c: link('sun', 'g1'),
  game_4_d: link('mixed', 'g1'),
};
const t1 = { id: 't1', name: 'Cup' } as Tournament;

describe('the day text a plan shares with its tournament', () => {
  beforeEach(() => jest.clearAllMocks());

  it('is shared only when every game made from the plan is in the same tournament', () => {
    expect(planTournamentId('sat', links, games)).toBe('t1');
    expect(planTournamentId('mixed', links, games)).toBeNull();
    expect(planTournamentId('sat', links, { ...games, game_2_b: game('t2') })).toBeNull();
    expect(planTournamentId('sat', links, { ...games, game_2_b: game('') })).toBeNull();
    expect(planTournamentId('none', links, games)).toBeNull();
  });

  /** @critical no text a coach wrote may disappear */
  it('joins texts written in both places, and repeats none', () => {
    const plans = { sun: plan('sun', 'Sunday', '2026-12-02T10:00:00Z'), sat: plan('sat', 'Saturday') };
    expect(tournamentDayText({ id: 't1', reportText: 'Cup text' }, plans, links, games)).toEqual({
      tournamentId: 't1',
      text: 'Cup text\n\nSaturday\n\nSunday',
      fromPlans: { sat: 'Saturday', sun: 'Sunday' },
    });
    expect(tournamentDayText({ id: 't1', reportText: 'All of Saturday' }, { sat: plan('sat', 'Saturday') }, links, games).text)
      .toBe('All of Saturday');
  });

  it('leaves a text that does not fit on its plan', () => {
    const long = plan('sat', 'x'.repeat(2500));
    const t = { ...t1, reportText: 'y'.repeat(2500) };
    expect(tournamentDayText(t, { sat: long }, links, games)).toEqual({ tournamentId: 't1', text: t.reportText, fromPlans: {} });
    expect(sharedTextForPlan(long, [t], {}, links, games)).toBeNull();
  });

  it('gives a plan its own text when the tournament is gone', () => {
    expect(sharedTextForPlan(plan('sat'), [], {}, links, games)).toBeNull();
    expect(sharedTextForPlan(plan('sat'), [t1], {}, links, games)).toEqual({ tournamentId: 't1', fromPlans: {} });
  });

  it('writes the text on the latest version of the tournament', async () => {
    (getTournaments as jest.Mock).mockResolvedValue([{ ...t1, name: 'Renamed', reportText: 'old' }]);
    (updateTournament as jest.Mock).mockImplementation(async (t) => t);
    await saveTournamentDayText('t1', 'new', 'u');
    expect(updateTournament).toHaveBeenCalledWith({ id: 't1', name: 'Renamed', reportText: 'new' }, 'u');
    await saveTournamentDayText('t1', '', 'u');
    expect(updateTournament).toHaveBeenLastCalledWith({ id: 't1', name: 'Renamed' }, 'u');
    (updateTournament as jest.Mock).mockResolvedValue(null);
    await expect(saveTournamentDayText('t1', 'x', 'u')).rejects.toThrow();
  });

  /** @critical a text changed in the meantime is kept */
  it('removes only the plan copies that were moved', async () => {
    (getPlan as jest.Mock).mockImplementation(async (id) => (id === 'sat' ? plan('sat', 'Saturday') : plan('sun', 'Edited later')));
    (savePlan as jest.Mock).mockImplementation(async (p) => p);
    await clearMovedPlanTexts({ tournamentId: 't1', text: 'z', fromPlans: { sat: 'Saturday', sun: 'Sunday' } });
    expect(savePlan).toHaveBeenCalledTimes(1);
    expect((savePlan as jest.Mock).mock.calls[0][0]).toMatchObject({ id: 'sat' });
    expect((savePlan as jest.Mock).mock.calls[0][0]).not.toHaveProperty('dayReport');
  });

  it('does not fail when a plan copy cannot be removed: the text is already stored', async () => {
    (getPlan as jest.Mock).mockResolvedValue(plan('sat', 'Saturday'));
    (savePlan as jest.Mock).mockResolvedValue(null);
    await expect(clearMovedPlanTexts({ tournamentId: 't1', fromPlans: { sat: 'Saturday' } })).resolves.toBeUndefined();
  });
});
