/**
 * The compact plan screen ("Suunnitelma", Onboarding v3): the planner for ONE
 * game, without its tabs. Every edit is saved to the plan AND re-applied to
 * the linked game, so the two can never drift apart.
 * @critical
 */
import React from 'react';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import PlanQuickView from '../PlanQuickView';
import { buildFirstPlan, changePlanKeepers } from '@/services/nextGamePair';
import { buildReapplyPatch } from '@/utils/playtimePlanner/reapply';
import { ensureStartingSlots, gameKeepers, getGameSlots } from '@/utils/playtimePlanner/lineup';
import { subMoments } from '@/utils/playtimePlanner/spread';
import type { PlaytimePlan } from '@/utils/playtimePlanner/types';
import type { AppState, Player } from '@/types';
import { updateGameDetails } from '@/utils/savedGames';
import { TestFixtures } from '../../../tests/fixtures';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string | Record<string, unknown>, opts?: Record<string, unknown>) => {
      const fb = typeof fallback === 'string' ? fallback : key;
      const vars = (typeof fallback === 'object' ? (fallback as Record<string, unknown>) : opts) ?? undefined;
      if (!vars) return fb;
      return fb.replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(vars[name] ?? ''));
    },
  }),
}));

jest.mock('@/i18n', () => ({
  __esModule: true,
  default: { language: 'fi', changeLanguage: jest.fn(), isInitialized: true, on: jest.fn(), off: jest.fn() },
  saveLanguagePreference: jest.fn(),
}));

jest.mock('@/utils/logger', () => {
  const log = { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), info: jest.fn() };
  return { __esModule: true, default: log, createLogger: () => log };
});

const mockShowToast = jest.fn();
const mockDismissToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({
  useToast: () => ({ showToast: mockShowToast, dismissToast: mockDismissToast }),
}));

// Storage: an in-memory plan + game, so the save/re-apply round trip is real.
let mockPlanStore: Record<string, PlaytimePlan> = {};
let mockGameStore: Record<string, AppState> = {};
jest.mock('@/utils/playtimePlanner/storage', () => ({
  getPlan: jest.fn(async (id: string) => mockPlanStore[id] ?? null),
  savePlan: jest.fn(async (p: PlaytimePlan) => {
    mockPlanStore[p.id] = p;
    return p;
  }),
  createPlan: jest.requireActual('@/utils/playtimePlanner/storage').createPlan,
}));
jest.mock('@/datastore/factory', () => ({ getDataStore: jest.fn() }));
jest.mock('@/utils/savedGames', () => ({
  getGame: jest.fn(async (id: string) => mockGameStore[id] ?? null),
  saveGame: jest.fn(async (id: string, g: AppState) => {
    mockGameStore[id] = g;
    return g;
  }),
  updateGameDetails: jest.fn(async (id: string, patch: Partial<AppState>) => {
    if (!mockGameStore[id]) return null;
    const game = mockGameStore[id];
    // Like the real one: the positional score turns round with the side.
    const turned = patch.homeOrAway !== undefined && patch.homeOrAway !== game.homeOrAway;
    mockGameStore[id] = {
      ...game,
      ...patch,
      ...(turned && { homeScore: game.awayScore, awayScore: game.homeScore }),
    };
    return mockGameStore[id];
  }),
}));
let mockGameSubs: unknown[] = [];
const mockSetGameSubs = jest.fn(async (_id: string, subs: unknown[]) => {
  mockGameSubs = subs;
  return true;
});
jest.mock('@/utils/playtimePlanner/gameSubs', () => ({
  getGameSubs: jest.fn(async () => mockGameSubs),
  setGameSubs: (...args: unknown[]) => mockSetGameSubs(...(args as [string, unknown[]])),
}));
let mockLink: { planId: string; planGameId: string } | null = null;
jest.mock('@/utils/playtimePlanner/planLinks', () => ({
  getPlanLink: jest.fn(async () => mockLink),
}));
let mockRoster: Player[] = [];
const mockAddPlayer = jest.fn(async ({ name }: { name: string }) => {
  const player: Player = { id: 'new-1', name };
  mockRoster = [...mockRoster, player];
  return player;
});
jest.mock('@/utils/masterRosterManager', () => ({
  getMasterRoster: jest.fn(async () => mockRoster),
  addPlayer: (data: { name: string }) => mockAddPlayer(data),
}));
jest.mock('@/hooks/usePlayerTeamNames', () => ({ usePlayerTeamNames: () => new Map([['r1', 'MePa P11']]) }));

// The season's planned playing times have their own suites (plannedMinutes, PlannedMinutesModal).
const mockPlannedCount = jest.fn((): { teamId: string; isAsked: boolean; matchCount: number; season: { label: string; current: boolean } } | null => null);
jest.mock('@/hooks/usePlannedMinutes', () => ({ usePlannedMinutesCount: () => mockPlannedCount() }));
jest.mock('@/components/PlannedMinutesModal', () => ({
  __esModule: true,
  plannedGamesText: ({ matchCount }: { matchCount: number }) => `${matchCount} games this season`,
  default: ({ teamId, onClose }: { teamId?: string; onClose: () => void }) => (
    <button type="button" data-testid="planned-minutes-page" onClick={onClose}>{teamId}</button>
  ),
}));

const NAMES = ['Onni', 'Toivo', 'Aatos', 'Otso', 'Aapo', 'Elias', 'Leevi', 'Eeli', 'Eino', 'Niilo'];
const squad: Player[] = NAMES.map((name, i) => ({ id: `p${i + 1}`, name }));

let plan: PlaytimePlan;

const keeperOf = (p: PlaytimePlan): string | null => {
  const g = p.games[0];
  const gk = getGameSlots(g.formationId).find((s) => s.isGoalie)!;
  return ensureStartingSlots(g).find((s) => s.slotId === gk.slotId)?.playerId ?? null;
};

const renderView = () => {
  const onDone = jest.fn();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { unmount } = render(
    <QueryClientProvider client={queryClient}>
      <PlanQuickView planId={plan.id} gameId="game-1" userId="user-1" onDone={onDone} />
    </QueryClientProvider>,
  );
  return { onDone, unmount };
};

beforeEach(() => {
  jest.clearAllMocks();
  plan = buildFirstPlan({
    team: { id: 'team-1', name: 'MePa P12' },
    players: squad,
    fieldSize: '8v8',
    gameType: 'soccer',
    ageGroup: 'U12',
    numberOfPeriods: 2,
    periodMinutes: 25,
    gameDate: '2026-11-22',
    opponentName: 'Rantakylän FC',
  });
  mockPlanStore = { [plan.id]: plan };
  const fresh = TestFixtures.games.newGame({
    teamName: 'MePa P12',
    opponentName: 'Rantakylän FC',
    gameDate: '2026-11-22',
    numberOfPeriods: 2,
    periodDurationMinutes: 25,
    availablePlayers: squad,
    selectedPlayerIds: squad.map((p) => p.id),
    playersOnField: [],
    gameEvents: [],
  }) as AppState;
  // Lined up from the plan, exactly as creating the game does.
  mockGameStore = { 'game-1': { ...fresh, ...buildReapplyPatch(fresh, plan, plan.games[0], squad).patch! } };
  mockRoster = [];
  mockLink = { planId: plan.id, planGameId: plan.games[0].id };
  mockGameSubs = [{ id: 'kept-as-it-was' }];
  mockShowToast.mockReturnValue('toast-1');
});

describe('PlanQuickView (compact planner)', () => {
  it('shows the one game without the full planner tabs, and states facts only', async () => {
    renderView();
    expect(await screen.findByTestId('plan-quick-view')).toBeInTheDocument();

    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Plan' })).toBeInTheDocument();
    expect(screen.getByText('MePa P12 – Rantakylän FC')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Change the length/ })).toHaveTextContent('2 × 25 min');
    expect(screen.getByTestId('plan-quick-formation')).toHaveTextContent('8v8');
    // Planned minutes for every player.
    expect(screen.getByTestId('plan-quick-minutes').querySelectorAll('li')).toHaveLength(10);
    // No fairness claims anywhere on the screen.
    expect(document.body.textContent).not.toMatch(/fair|everyone plays|all play/i);
  });

  it('lists the planned minutes fewest first, by name when equal', async () => {
    renderView();
    await screen.findByTestId('plan-quick-view');
    const rows = [...screen.getByTestId('plan-quick-minutes').querySelectorAll('li')].map((li) => {
      const [name, minutes] = [...li.querySelectorAll('span')].map((s) => s.textContent ?? '');
      return { name, minutes: parseInt(minutes, 10) };
    });
    const sorted = [...rows].sort((a, b) => a.minutes - b.minutes || a.name.localeCompare(b.name, 'fi'));
    expect(rows).toEqual(sorted);
    expect(rows[0].minutes).toBeLessThan(rows[rows.length - 1].minutes);
  });

  it("opens the team's planned playing times, and has no row without matches to count", async () => {
    const season = { label: '26/27', current: true };
    mockGameStore['game-1'] = { ...mockGameStore['game-1'], teamId: 'team-1' };
    for (const none of [null, { teamId: 'team-1', isAsked: true, matchCount: 0, season }, { teamId: 'other', isAsked: false, matchCount: 2, season }]) {
      mockPlannedCount.mockReturnValue(none);
      const { unmount } = renderView();
      await screen.findByTestId('plan-quick-view');
      expect(screen.queryByTestId('plan-quick-planned-minutes')).not.toBeInTheDocument();
      unmount();
    }
    mockPlannedCount.mockReturnValue({ teamId: 'team-1', isAsked: true, matchCount: 3, season });
    renderView();
    const row = await screen.findByTestId('plan-quick-planned-minutes');
    expect(row).toHaveTextContent('3 games this season');
    fireEvent.click(row);
    expect(screen.getByTestId('planned-minutes-page')).toHaveTextContent('team-1');
    fireEvent.click(screen.getByTestId('planned-minutes-page'));
    expect(screen.queryByTestId('planned-minutes-page')).not.toBeInTheDocument();
    mockPlannedCount.mockReturnValue(null);
  });

  it('names the keeper and lets the coach put someone else in goal', async () => {
    renderView();
    await screen.findByTestId('plan-quick-view');
    const keeper = keeperOf(plan)!;
    const keeperName = squad.find((p) => p.id === keeper)!.name;
    expect(screen.getByTestId('plan-quick-keeper')).toHaveTextContent(`In goal${keeperName}`);

    const other = squad.find((p) => p.id !== keeper)!;
    fireEvent.click(within(screen.getByTestId('plan-quick-keeper')).getByRole('button', { name: /^In goal/ }));
    fireEvent.click(screen.getByRole('button', { name: other.name, pressed: false }));

    await waitFor(() =>
      expect(screen.getByTestId('plan-quick-keeper')).toHaveTextContent(`In goal${other.name}`),
    );
    // Saved to the plan and re-applied to the game.
    await waitFor(() => expect(keeperOf(mockPlanStore[plan.id])).toBe(other.id));
    await waitFor(() =>
      expect(mockGameStore['game-1'].playersOnField.find((p) => p.isGoalie)?.id).toBe(other.id),
    );
    expect(mockSetGameSubs).toHaveBeenCalledWith('game-1', expect.any(Array));
  });

  it('"Shuffle again" makes a new lineup and saves it', async () => {
    const random = jest.spyOn(Math, 'random').mockReturnValue(0);
    try {
      renderView();
      await screen.findByTestId('plan-quick-view');
      const before = JSON.stringify(plan.games[0].startingSlots);
      fireEvent.click(screen.getByTestId('plan-quick-reshuffle'));
      await waitFor(() =>
        expect(JSON.stringify(mockPlanStore[plan.id].games[0].startingSlots)).not.toBe(before),
      );
      expect(mockPlanStore[plan.id].players).toEqual(plan.players);
    } finally {
      random.mockRestore();
    }
  });

  it('changes the length on the plan and the game ("muuta")', async () => {
    renderView();
    await screen.findByTestId('plan-quick-view');
    fireEvent.click(screen.getByRole('button', { name: /^Change the length/ }));
    fireEvent.change(screen.getByLabelText('Minutes per period'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByRole('button', { name: /^Change the length/ })).toHaveTextContent('2 × 20 min');
    await waitFor(() => expect(mockGameStore['game-1'].periodDurationMinutes).toBe(20));
    expect(mockPlanStore[plan.id].games[0].periodMinutes).toBe(20);
  });

  it('changes the date on the game', async () => {
    renderView();
    await screen.findByTestId('plan-quick-view');
    fireEvent.click(screen.getByRole('button', { name: /^Change the date/ }));
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-11-29' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockGameStore['game-1'].gameDate).toBe('2026-11-29'));
  });

  /** Robot coach "returning": an away match still read as a home match here. */
  it('changes the time and the side on the game, and names the home team first', async () => {
    renderView();
    await screen.findByTestId('plan-quick-view');
    const { teamName, opponentName } = mockGameStore['game-1'];
    mockGameStore['game-1'] = { ...mockGameStore['game-1'], homeScore: 3, awayScore: 1 };
    expect(screen.getByTestId('plan-quick-teams')).toHaveTextContent(`${teamName} – ${opponentName}`);
    fireEvent.click(screen.getByRole('button', { name: /^Change the date/ }));
    expect(screen.getByRole('button', { name: 'Home' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(screen.getByLabelText(/Kick-off time/), { target: { value: '18:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Away' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByTestId('plan-quick-teams')).toHaveTextContent(`${opponentName} – ${teamName}`);
    expect(screen.getByTestId('plan-quick-date')).toHaveTextContent('18.00');
    await waitFor(() => expect(mockGameStore['game-1']).toMatchObject({ gameTime: '18:00', homeOrAway: 'away' }));
    expect(mockGameStore['game-1']).toMatchObject({ homeScore: 1, awayScore: 3 });
  });

  it('a new time alone leaves the score of an old match without a side as it is', async () => {
    const { homeOrAway: _none, ...old } = mockGameStore['game-1'];
    mockGameStore['game-1'] = { ...old, homeScore: 3, awayScore: 1 } as AppState;
    renderView();
    await screen.findByTestId('plan-quick-view');
    fireEvent.click(screen.getByRole('button', { name: /^Change the date/ }));
    fireEvent.change(screen.getByLabelText(/Kick-off time/), { target: { value: '18:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockGameStore['game-1'].gameTime).toBe('18:00'));
    expect(mockGameStore['game-1']).toMatchObject({ homeScore: 3, awayScore: 1 });
  });

  /** @critical */
  it('a failed save shows the stored match again, and the retry sends the side too', async () => {
    (updateGameDetails as jest.Mock).mockRejectedValueOnce(new Error('offline'));
    renderView();
    await screen.findByTestId('plan-quick-view');
    const { teamName, opponentName } = mockGameStore['game-1'];
    const setAway = () => {
      fireEvent.click(screen.getByRole('button', { name: /^Change the date/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Away' }));
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    };
    setAway();
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('Could not save'), 'error'));
    await waitFor(() =>
      expect(screen.getByTestId('plan-quick-teams')).toHaveTextContent(`${teamName} – ${opponentName}`),
    );
    setAway();
    await waitFor(() => expect(mockGameStore['game-1'].homeOrAway).toBe('away'));
    expect(screen.getByTestId('plan-quick-teams')).toHaveTextContent(`${opponentName} – ${teamName}`);
  });

  it('"Done" waits for the last save, then hands back with "Plan saved"', async () => {
    const { onDone } = renderView();
    await screen.findByTestId('plan-quick-view');
    expect(screen.getByTestId('plan-quick-done')).toHaveTextContent('Done');
    fireEvent.click(screen.getByTestId('plan-quick-reshuffle'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('plan-quick-done'));
    });
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(mockSetGameSubs).toHaveBeenCalled();
    expect(mockShowToast).toHaveBeenCalledWith('Plan saved', 'success');
  });

  it('offers the way Home when the plan cannot be opened', async () => {
    mockPlanStore = {};
    const { onDone } = renderView();
    fireEvent.click(await screen.findByRole('button', { name: 'Go to Home' }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('tells the coach when a change could not be saved', async () => {
    const storage = jest.requireMock('@/utils/playtimePlanner/storage');
    renderView();
    await screen.findByTestId('plan-quick-view');
    storage.savePlan.mockResolvedValueOnce(null);
    fireEvent.click(screen.getByTestId('plan-quick-reshuffle'));
    await waitFor(() =>
      expect(mockShowToast).toHaveBeenCalledWith('Could not save the change. Please try again.', 'error'),
    );
  });

  /** The coach chooses how the changes are made; the row tells each result in numbers. @critical */
  describe('how the changes are made', () => {
    const openSheet = async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Edit the changes/ }));
      // The choice comes once both ways have been counted and they differ.
      return screen.findByRole('group', { name: 'Make all the changes again' });
    };

    it('even minutes from the start; "At half time only" makes the lineup again and is stored on the plan', async () => {
      renderView();
      await screen.findByTestId('plan-quick-view');
      const sheet = await openSheet();
      const even = within(sheet).getByRole('button', { name: /Even minutes/ });
      const half = within(sheet).getByRole('button', { name: /At half time only/ });
      expect(even.querySelector('svg')).toBeInTheDocument(); // the tick: how it is now
      expect(even).toHaveTextContent('3 moments · 35–50 min');
      expect(half.querySelector('svg')).not.toBeInTheDocument();
      expect(half).toHaveTextContent('1 moments · 25–50 min');

      fireEvent.click(half);
      expect(screen.getByTestId('plan-quick-subs')).toHaveTextContent(/^Changes25' \(2\)/);
      await waitFor(() => expect(mockPlanStore[plan.id].rotation).toBe('halfTime'));
      expect(subMoments(mockPlanStore[plan.id].games[0])).toEqual([25 * 60]);
      // The shuffle follows the choice.
      fireEvent.click(screen.getByTestId('plan-quick-reshuffle'));
      expect(screen.getByTestId('plan-quick-subs')).toHaveTextContent(/^Changes25' \(2\)/);
      await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('New lineup made', 'success', expect.anything()));
    });

    it('choosing what is already chosen changes nothing', async () => {
      renderView();
      await screen.findByTestId('plan-quick-view');
      const sheet = await openSheet();
      fireEvent.click(within(sheet).getByRole('button', { name: /Even minutes/ }));
      await act(async () => {});
      expect(mockPlanStore[plan.id]).toBe(plan);
      expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('after an edit the numbers follow', async () => {
      renderView();
      await screen.findByTestId('plan-quick-view');
      const group = await openSheet();
      fireEvent.click(screen.getByTestId('plan-quick-reshuffle'));
      expect(within(group).getByRole('status')).toHaveTextContent('Loading...');
      expect(await within(group).findByRole('button', { name: /Even minutes/ })).toBeInTheDocument();
      expect(within(group).queryByRole('status')).not.toBeInTheDocument();
    });

    /** A player away used to leave the minutes far apart with no word about it. */
    it('tells when the minutes are far apart, and evens them out around the same starters', async () => {
      // Made by hand: nobody but one substitute comes on.
      const game = plan.games[0];
      const uneven = { ...plan, games: [{ ...game, subs: game.subs.slice(0, 1) }] };
      mockPlanStore = { [plan.id]: uneven };
      renderView();
      await screen.findByTestId('plan-quick-view');
      const notice = await screen.findByTestId('plan-quick-uneven');
      expect(notice).toHaveTextContent(/Playing times vary: 0–\d+ min\./);
      fireEvent.click(within(notice).getByRole('button', { name: 'Even them out' }));
      // The stored match has the substitutes of the first plan: the coach is asked.
      fireEvent.click(screen.getByRole('button', { name: 'Use the plan' }));
      await waitFor(() => expect(screen.queryByTestId('plan-quick-uneven')).not.toBeInTheDocument());
      await waitFor(() => expect(mockPlanStore[plan.id].games[0].subs.length).toBeGreaterThan(1));
      expect(mockPlanStore[plan.id].games[0].startingSlots).toEqual(
        expect.arrayContaining(game.startingSlots.map((s) => expect.objectContaining(s))),
      );
      expect(mockShowToast).toHaveBeenCalledWith('Playing times evened out', 'success', expect.anything());
    });

    it('says nothing about a fresh plan, nor when the coach chose half time only', async () => {
      renderView();
      await screen.findByTestId('plan-quick-view');
      const sheet = await openSheet();
      expect(screen.queryByTestId('plan-quick-uneven')).not.toBeInTheDocument();
      fireEvent.click(within(sheet).getByRole('button', { name: /At half time only/ }));
      await within(sheet).findByRole('button', { name: /At half time only/ });
      expect(screen.queryByTestId('plan-quick-uneven')).not.toBeInTheDocument();
    });

    it('no choice is offered when both ways give the same minutes and moments', async () => {
      jest.useFakeTimers();
      try {
        // Nine in 5v5: one round at half time already gives everybody the same.
        plan = buildFirstPlan({
          team: { id: 'team-1', name: 'MePa P12' },
          players: squad.slice(0, 9),
          fieldSize: '5v5',
          gameType: 'soccer',
          ageGroup: 'U12',
          numberOfPeriods: 2,
          periodMinutes: 20,
          gameDate: '2026-11-22',
          opponentName: 'Rantakylän FC',
        });
        mockPlanStore = { [plan.id]: plan };
        mockLink = { planId: plan.id, planGameId: plan.games[0].id };
        renderView();
        await screen.findByTestId('plan-quick-view');
        act(() => {
          jest.runOnlyPendingTimers();
        });
        expect(screen.getByTestId('plan-quick-subs')).toHaveTextContent(/^Changes20' \(4\)/);
        fireEvent.click(screen.getByRole('button', { name: /^Edit the changes/ }));
        expect(screen.queryByRole('group', { name: 'Make all the changes again' })).not.toBeInTheDocument();
      } finally {
        jest.useRealTimers();
      }
    });
  });

  /** One or two goalkeepers. @critical */
  describe('goalkeepers', () => {
    const openPicker = () =>
      fireEvent.click(within(screen.getByTestId('plan-quick-keeper')).getByRole('button', { name: /^In goal/ }));
    const nameOf = (id: string) => squad.find((p) => p.id === id)!.name;

    it('the keeper can change at half time; the line names both, and "Whole match" takes it back', async () => {
      renderView();
      await screen.findByTestId('plan-quick-view');
      const first = keeperOf(plan)!;
      const second = squad.find((p) => p.id !== first)!;
      openPicker();
      fireEvent.click(screen.getByRole('button', { name: 'Change at half time' }));
      fireEvent.click(within(screen.getByTestId('plan-quick-second-keeper')).getByRole('button', { name: second.name }));
      expect(screen.getByTestId('plan-quick-keeper')).toHaveTextContent(
        `In goal${nameOf(first)}, from half time ${second.name}`,
      );
      await waitFor(() => expect(gameKeepers(mockPlanStore[plan.id].games[0])).toEqual([first, second.id]));

      // The picker stayed open for the next choice.
      fireEvent.click(screen.getByRole('button', { name: 'Whole match' }));
      expect(screen.queryByTestId('plan-quick-second-keeper')).not.toBeInTheDocument();
      expect(screen.getByTestId('plan-quick-keeper')).not.toHaveTextContent('from half time');
      await waitFor(() => expect(gameKeepers(mockPlanStore[plan.id].games[0])).toEqual([first]));
    });

    it('an undo of "Whole match" shows both halves again', async () => {
      const two = changePlanKeepers(plan, plan.games[0].id, ['p4', 'p7']);
      mockPlanStore = { [plan.id]: two };
      renderView();
      await screen.findByTestId('plan-quick-view');
      openPicker();
      fireEvent.click(screen.getByRole('button', { name: 'Whole match' }));
      const ask = screen.queryByRole('button', { name: 'Use the plan' });
      if (ask) fireEvent.click(ask);
      await waitFor(() => expect(screen.queryByTestId('plan-quick-second-keeper')).not.toBeInTheDocument());
      await waitFor(() => expect(mockShowToast).toHaveBeenCalled());
      await act(async () => { mockShowToast.mock.calls.at(-1)![2].action.onClick(); });
      await waitFor(() => expect(screen.getByTestId('plan-quick-second-keeper')).toBeInTheDocument());
      expect(screen.getByRole('button', { name: 'Change at half time' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('shows both keepers of a plan made in the full planner, and a shuffle keeps them', async () => {
      const two = changePlanKeepers(plan, plan.games[0].id, ['p4', 'p7']);
      mockPlanStore = { [plan.id]: two };
      renderView();
      await screen.findByTestId('plan-quick-view');
      const line = `In goal${nameOf('p4')}, from half time ${nameOf('p7')}`;
      expect(screen.getByTestId('plan-quick-keeper')).toHaveTextContent(line);
      fireEvent.click(screen.getByTestId('plan-quick-reshuffle'));
      expect(screen.getByTestId('plan-quick-keeper')).toHaveTextContent(line);
    });

    it('a keeper picked by hand stays through "Shuffle again"', async () => {
      renderView();
      await screen.findByTestId('plan-quick-view');
      const other = squad.find((p) => p.id !== keeperOf(plan))!;
      openPicker();
      fireEvent.click(screen.getByRole('button', { name: other.name, pressed: false }));
      for (let i = 0; i < 3; i++) {
        fireEvent.click(screen.getByTestId('plan-quick-reshuffle'));
        expect(screen.getByTestId('plan-quick-keeper')).toHaveTextContent(`In goal${other.name}`);
      }
      await waitFor(() => expect(keeperOf(mockPlanStore[plan.id])).toBe(other.id));
    });

    it('the keeper the suggestion had chosen stays too, once the coach picks them', async () => {
      renderView();
      await screen.findByTestId('plan-quick-view');
      const keeper = keeperOf(plan)!;
      const gameBefore = mockGameStore['game-1'];
      openPicker();
      fireEvent.click(screen.getByRole('button', { name: nameOf(keeper), pressed: true }));
      await waitFor(() => expect(mockPlanStore[plan.id].games[0].suggestedKeepers).toEqual([]));
      expect(mockGameStore['game-1']).toBe(gameBefore); // nobody moved: the game is left alone
      for (let i = 0; i < 6; i++) {
        fireEvent.click(screen.getByTestId('plan-quick-reshuffle'));
        expect(screen.getByTestId('plan-quick-keeper')).toHaveTextContent(`In goal${nameOf(keeper)}`);
      }
      await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('New lineup made', 'success', expect.anything()));
    });

    it('so does the suggested keeper when the coach goes to another one and back', async () => {
      renderView();
      await screen.findByTestId('plan-quick-view');
      const keeper = keeperOf(plan)!;
      const other = squad.find((p) => p.id !== keeper)!;
      openPicker();
      for (const name of [other.name, nameOf(keeper)]) {
        fireEvent.click(screen.getByRole('button', { name, pressed: false }));
      }
      for (let i = 0; i < 6; i++) {
        fireEvent.click(screen.getByTestId('plan-quick-reshuffle'));
        expect(screen.getByTestId('plan-quick-keeper')).toHaveTextContent(`In goal${nameOf(keeper)}`);
      }
      await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('New lineup made', 'success', expect.anything()));
    });
  });

  /** "Shuffle again" was saved at once with no way back. @critical */
  describe('"Undo" after a new lineup', () => {
    const lastUndo = () => {
      const calls = mockShowToast.mock.calls.filter((c) => c[0] === 'New lineup made');
      return calls[calls.length - 1][2].action.onClick as () => void;
    };

    it('puts back the plan, the players moved by hand and the planned subs exactly', async () => {
      const game = mockGameStore['game-1'];
      const [first, ...rest] = game.playersOnField;
      mockGameStore['game-1'] = { ...game, playersOnField: [{ ...first, relX: 0.111, relY: 0.222 }, ...rest] };
      const before = { plan, game: mockGameStore['game-1'], subs: mockGameSubs };
      renderView();
      await screen.findByTestId('plan-quick-view');
      fireEvent.click(screen.getByTestId('plan-quick-reshuffle'));
      fireEvent.click(await screen.findByRole('button', { name: 'Use the plan' }));
      await waitFor(() => expect(mockGameSubs).not.toBe(before.subs));
      expect(mockGameStore['game-1'].playersOnField).not.toEqual(before.game.playersOnField);

      await act(async () => lastUndo()());
      await waitFor(() => expect(mockGameSubs).toEqual(before.subs));
      expect(mockPlanStore[plan.id]).toEqual(before.plan);
      expect(mockGameStore['game-1']).toEqual(before.game);
      // The pitch is hand-made again, so the next edit asks again.
      fireEvent.click(screen.getByTestId('plan-quick-reshuffle'));
      expect(await screen.findByText('Moved by hand')).toBeInTheDocument();
    });

    it('the next edit withdraws it: an old "Undo" can no longer overwrite newer work', async () => {
      renderView();
      await screen.findByTestId('plan-quick-view');
      fireEvent.click(screen.getByTestId('plan-quick-reshuffle'));
      const undo = lastUndo();
      const keeper = screen.getByTestId('plan-quick-keeper').textContent;
      fireEvent.click(within(screen.getByTestId('plan-quick-keeper')).getByRole('button', { name: /^In goal/ }));
      const other = squad.find((p) => !keeper!.includes(p.name))!;
      fireEvent.click(screen.getByRole('button', { name: other.name, pressed: false }));
      expect(mockDismissToast).toHaveBeenCalledWith('toast-1');
      await act(async () => undo());
      expect(screen.getByTestId('plan-quick-keeper')).toHaveTextContent(`In goal${other.name}`);
      await waitFor(() => expect(keeperOf(mockPlanStore[plan.id])).toBe(other.id));
    });

    it('leaving the view takes the offer down', async () => {
      const { unmount } = renderView();
      await screen.findByTestId('plan-quick-view');
      fireEvent.click(screen.getByTestId('plan-quick-reshuffle'));
      unmount();
      expect(mockDismissToast).toHaveBeenCalledWith('toast-1');
      await act(async () => {});
    });
  });

  /** A player left selected behind a sheet: the next tap would swap two players. @critical */
  it('opening a row ends the selection on the pitch', async () => {
    renderView();
    await screen.findByTestId('plan-quick-view');
    const starter = screen.getAllByRole('button', { name: /^#\d+: / })[0];
    fireEvent.click(starter);
    expect(starter).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: /^Choose who is in the match/ }));
    expect(screen.getAllByRole('button', { name: /^#\d+: / })[0]).toHaveAttribute('aria-pressed', 'false');
  });

  /**
   * Review R13: the coach moved players on the game's pitch by hand. A plan
   * edit re-applies the plan to the pitch, so the first one asks first.
   * @critical
   */
  describe('hand-moved players on the pitch', () => {
    const moveOneByHand = () => {
      const game = mockGameStore['game-1'];
      const [first, ...rest] = game.playersOnField;
      mockGameStore['game-1'] = { ...game, playersOnField: [{ ...first, relX: (first.relX ?? 0) + 0.1 }, ...rest] };
      return first.id;
    };

    it('asks before an edit replaces them; Cancel leaves plan and pitch alone', async () => {
      const moved = moveOneByHand();
      const pitchBefore = JSON.stringify(mockGameStore['game-1'].playersOnField);
      renderView();
      await screen.findByTestId('plan-quick-view');
      fireEvent.click(screen.getByTestId('plan-quick-reshuffle'));
      expect(await screen.findByText('Moved by hand')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await act(async () => {});
      expect(mockPlanStore[plan.id]).toBe(plan);
      expect(JSON.stringify(mockGameStore['game-1'].playersOnField)).toBe(pitchBefore);
      expect(mockGameStore['game-1'].playersOnField.some((p) => p.id === moved)).toBe(true);
    });

    it('applies the edit once the coach chooses the plan, and asks only once', async () => {
      moveOneByHand();
      renderView();
      await screen.findByTestId('plan-quick-view');
      fireEvent.click(screen.getByTestId('plan-quick-reshuffle'));
      fireEvent.click(await screen.findByRole('button', { name: 'Use the plan' }));
      await waitFor(() => expect(mockPlanStore[plan.id]).not.toBe(plan));
      await waitFor(() => expect(mockSetGameSubs).toHaveBeenCalled());
      const saved = mockPlanStore[plan.id];
      fireEvent.click(screen.getByTestId('plan-quick-reshuffle'));
      expect(screen.queryByText('Moved by hand')).not.toBeInTheDocument();
      await waitFor(() => expect(mockPlanStore[plan.id]).not.toBe(saved));
    });

    it('a date change does not touch the line-up, so it does not ask', async () => {
      moveOneByHand();
      const pitchBefore = JSON.stringify(mockGameStore['game-1'].playersOnField);
      renderView();
      await screen.findByTestId('plan-quick-view');
      fireEvent.click(screen.getByRole('button', { name: /^Change the date/ }));
      fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-11-29' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(mockGameStore['game-1'].gameDate).toBe('2026-11-29'));
      expect(screen.queryByText('Moved by hand')).not.toBeInTheDocument();
      expect(JSON.stringify(mockGameStore['game-1'].playersOnField)).toBe(pitchBefore);
    });
  });

  /**
   * Review (2026-12-05): a stint tapped onto an empty kickoff spot did nothing
   * here. It now moves the change there, or says why it cannot.
   * @edge-case
   */
  describe('a stint onto an empty kickoff spot', () => {
    type Sub = PlaytimePlan['games'][number]['subs'][number];
    type Slots = ReturnType<typeof ensureStartingSlots>;
    const withStint = (extraSubs: (moverId: string, slots: Slots) => Sub[]) => {
      const g = plan.games[0];
      const slots = ensureStartingSlots(g);
      const mover = slots[1].playerId!; // #1's starter comes on in #2 at 10' instead
      const game = {
        ...g,
        startingSlots: slots.map((s, i) => (i === 1 ? { ...s, playerId: null } : s)),
        subs: [{ id: 'q1', slotId: slots[2].slotId, timeSeconds: 600, inPlayerId: mover }, ...extraSubs(mover, slots)],
      };
      plan = { ...plan, games: [game] };
      mockPlanStore = { [plan.id]: plan };
      const fresh = mockGameStore['game-1'];
      mockGameStore = { 'game-1': { ...fresh, ...buildReapplyPatch(fresh, plan, game, squad).patch! } };
      return { mover: squad.find((p) => p.id === mover)!.name, slots };
    };

    it('moves the change to that position; the old one keeps a "?" change', async () => {
      const { mover, slots } = withStint(() => []);
      renderView();
      await screen.findByTestId('plan-quick-view');
      fireEvent.click(screen.getByRole('button', { name: `10' ${mover} (#2)` }));
      fireEvent.click(screen.getByRole('button', { name: '#1: empty' }));
      await waitFor(() => expect(mockPlanStore[plan.id]).not.toBe(plan));
      const subs = mockPlanStore[plan.id].games[0].subs;
      expect(subs.find((s) => s.slotId === slots[1].slotId)).toMatchObject({ timeSeconds: 600 });
      expect(subs.find((s) => s.slotId === slots[2].slotId)).toMatchObject({ timeSeconds: 600, inPlayerId: null });
      expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('refuses with a hint when the player would then be in two places', async () => {
      // The mover is also due on in #3 at 20': moved into #1 he would still be on there.
      const { mover } = withStint((id, slots) => [
        { id: 'q2', slotId: slots[2].slotId, timeSeconds: 900, inPlayerId: slots[2].playerId },
        { id: 'q3', slotId: slots[3].slotId, timeSeconds: 1200, inPlayerId: id },
      ]);
      renderView();
      await screen.findByTestId('plan-quick-view');
      fireEvent.click(screen.getByRole('button', { name: `10' ${mover} (#2)` }));
      fireEvent.click(screen.getByRole('button', { name: '#1: empty' }));
      expect(mockShowToast).toHaveBeenCalledWith(
        `${mover} already plays in another position then. Swap the players instead.`,
        'info',
      );
      expect(mockPlanStore[plan.id]).toBe(plan);
    });
  });
});

describe('PlanQuickView: format and formation', () => {
  const openRow = async () => {
    await screen.findByTestId('plan-quick-view');
    fireEvent.click(screen.getByTestId('plan-quick-formation'));
    return within(screen.getByTestId('plan-quick-formation-editor'));
  };
  const game = () => mockPlanStore[plan.id].games[0];
  // The bench stands at the sideline (x 0.96) in the same list.
  const onPitch = () => mockGameStore['game-1'].playersOnField.filter((p) => p.relX! < 0.9);

  it('another formation in the same format keeps the lineup and reaches the match', async () => {
    renderView();
    const editor = await openRow();
    expect(editor.getByRole('button', { name: '8v8' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(editor.getByTestId('formation-8v8-3-3-1'));
    // Nothing is stored before Save.
    expect(game().formationId).toBe(plan.games[0].formationId);
    await act(async () => { fireEvent.click(editor.getByRole('button', { name: 'Save' })); });

    await waitFor(() => expect(game().formationId).toBe('8v8-3-3-1'));
    expect(ensureStartingSlots(game())).toEqual(ensureStartingSlots(plan.games[0]));
    expect(screen.getByTestId('plan-quick-formation')).toHaveTextContent('8v8 · 3-3-1');
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Formation changed', 'success', expect.anything()));
    await waitFor(() => expect(onPitch()).toHaveLength(8));
  });

  it('another format suggests a new lineup for that many players, with undo', async () => {
    renderView();
    const editor = await openRow();
    fireEvent.click(editor.getByRole('button', { name: '5v5' }));
    expect(editor.getByTestId('formation-5v5-1-2-1')).toHaveAttribute('aria-pressed', 'true');
    await act(async () => { fireEvent.click(editor.getByRole('button', { name: 'Save' })); });

    await waitFor(() => expect(game().formationId).toBe('5v5-1-2-1'));
    await waitFor(() => expect(onPitch()).toHaveLength(5));
    const [message, , options] = mockShowToast.mock.calls[mockShowToast.mock.calls.length - 1];
    expect(message).toBe('New lineup made');
    await act(async () => options.action.onClick());
    await waitFor(() => expect(game().formationId).toBe(plan.games[0].formationId));
  });

  it('Cancel leaves the plan as it was', async () => {
    renderView();
    const editor = await openRow();
    fireEvent.click(editor.getByRole('button', { name: '11v11' }));
    fireEvent.click(editor.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('plan-quick-formation-editor')).not.toBeInTheDocument();
    expect(game()).toEqual(plan.games[0]);
    expect(mockShowToast).not.toHaveBeenCalled();
  });
});

/** Who is in the match, and single changes: what the full planner was needed for. @critical */
describe('PlanQuickView: players and single changes', () => {
  const stored = () => mockPlanStore[plan.id];
  const storedGame = () => stored().games[0];
  const onPitchOrComingOn = () => [
    ...ensureStartingSlots(storedGame()).map((s) => s.playerId),
    ...storedGame().subs.map((s) => s.inPlayerId),
  ];
  const open = async (name: RegExp) => {
    renderView();
    await screen.findByTestId('plan-quick-view');
    fireEvent.click(screen.getByRole('button', { name }));
  };
  const openPlayers = () => open(/^Choose who is in the match/);
  const openSubs = () => open(/^Edit the changes/);
  const undoOf = (message: string) =>
    mockShowToast.mock.calls.filter((c) => c[0] === message).at(-1)![2].action.onClick as () => void;
  const starterNotInGoal = () => {
    const keeper = keeperOf(plan);
    const id = ensureStartingSlots(plan.games[0]).find((s) => s.playerId && s.playerId !== keeper)!.playerId!;
    return squad.find((p) => p.id === id)!;
  };

  it('a player away leaves the plan and the match; the other starters stay; Undo brings all back', async () => {
    const away = starterNotInGoal();
    const startersBefore = ensureStartingSlots(plan.games[0]);
    await openPlayers();
    expect(screen.getByTestId('plan-quick-players')).toHaveTextContent('10 in');
    fireEvent.click(within(screen.getByTestId('plan-quick-players-editor')).getByRole('button', { name: away.name }));

    expect(screen.getByTestId('plan-quick-players')).toHaveTextContent('9 in, 1 away');
    await waitFor(() => expect(storedGame().absentIds).toEqual([away.id]));
    expect(onPitchOrComingOn()).not.toContain(away.id);
    expect(ensureStartingSlots(storedGame()).every((s) => s.playerId)).toBe(true);
    for (const slot of startersBefore) {
      if (slot.playerId === away.id) continue;
      expect(ensureStartingSlots(storedGame()).find((s) => s.slotId === slot.slotId)?.playerId).toBe(slot.playerId);
    }
    await waitFor(() => expect(mockGameStore['game-1'].selectedPlayerIds).not.toContain(away.id));

    await act(async () => undoOf(`${away.name} away`)());
    await waitFor(() => expect(stored()).toEqual(plan));
    await waitFor(() => expect(mockGameStore['game-1'].selectedPlayerIds).toContain(away.id));
  });

  it('a player back in gets minutes again', async () => {
    const away = starterNotInGoal();
    await openPlayers();
    const chip = () => within(screen.getByTestId('plan-quick-players-editor')).getByRole('button', { name: new RegExp(`^${away.name}`) });
    fireEvent.click(chip());
    expect(chip()).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(chip());
    expect(chip()).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(storedGame().absentIds).toEqual([]));
    expect(onPitchOrComingOn()).toContain(away.id);
  });

  it('a player of the shared list joins the match with a share of it', async () => {
    mockRoster = [...squad, { id: 'r1', name: 'Väinö' }, { id: 'r2', name: 'Vanha', archived: true }];
    await openPlayers();
    fireEvent.click(screen.getByRole('button', { name: 'Add a player' }));
    const list = await screen.findByTestId('plan-add-player-list');
    expect(within(list).getAllByRole('button')).toHaveLength(1); // not those who are in, not archived
    fireEvent.click(within(list).getByRole('button', { name: /Väinö/ }));
    await waitFor(() => expect(stored().players.map((p) => p.id)).toContain('r1'));
    expect(onPitchOrComingOn()).toContain('r1');
    await waitFor(() => expect(mockGameStore['game-1'].selectedPlayerIds).toContain('r1'));
    expect(mockAddPlayer).not.toHaveBeenCalled();
  });

  it('a new name goes into the shared list first, then into the match', async () => {
    mockRoster = squad;
    await openPlayers();
    fireEvent.click(screen.getByRole('button', { name: 'Add a player' }));
    fireEvent.change(await screen.findByLabelText("Player's name"), { target: { value: 'Sisu' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Add a new player: Sisu' }));
    await waitFor(() => expect(stored().players.map((p) => p.id)).toContain('new-1'));
    expect(mockAddPlayer).toHaveBeenCalledWith({ name: 'Sisu' });
  });

  it('says so when adding fails, and keeps the name', async () => {
    mockRoster = squad;
    mockAddPlayer.mockRejectedValueOnce(new Error('storage'));
    await openPlayers();
    fireEvent.click(screen.getByRole('button', { name: 'Add a player' }));
    fireEvent.change(await screen.findByLabelText("Player's name"), { target: { value: 'Sisu' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Add a new player: Sisu' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Adding the player failed. Please try again.');
    expect(screen.getByLabelText("Player's name")).toHaveValue('Sisu');
    expect(stored()).toEqual(plan);
  });

  it('a near-same name asks first, and "Same player" adds nobody new', async () => {
    mockRoster = [...squad, { id: 'r1', name: 'Emmi Korhonen' }];
    await openPlayers();
    fireEvent.click(screen.getByRole('button', { name: 'Add a player' }));
    fireEvent.change(await screen.findByLabelText("Player's name"), { target: { value: 'Emmi K.' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Add a new player: Emmi K.' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Same player' }));
    await waitFor(() => expect(stored().players.map((p) => p.id)).toContain('r1'));
    expect(mockAddPlayer).not.toHaveBeenCalled();
  });

  it('one planned change gets another minute; removing it can be undone', async () => {
    const sub = [...plan.games[0].subs].sort((a, b) => a.timeSeconds - b.timeSeconds)[0];
    const minute = sub.timeSeconds / 60;
    await openSubs();
    const row = () => within(screen.getByTestId('plan-quick-subs-editor')).getAllByRole('button', { name: /^Edit sub/ })[0];
    fireEvent.click(row());
    fireEvent.click(screen.getByRole('button', { name: '+1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(storedGame().subs.find((s) => s.id === sub.id)?.timeSeconds).toBe((minute + 1) * 60));
    const moved = stored();

    fireEvent.click(
      within(screen.getByTestId('plan-quick-subs-editor')).getByRole('button', { name: new RegExp(`^Edit sub: ${minute + 1}' `) }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove sub' }));
    await waitFor(() => expect(storedGame().subs.some((s) => s.id === sub.id)).toBe(false));
    await act(async () => undoOf(mockShowToast.mock.calls.at(-1)![0])());
    await waitFor(() => expect(stored()).toEqual(moved));
  });

  it('a new change: who comes off, then who comes on', async () => {
    const off = starterNotInGoal();
    const slotId = ensureStartingSlots(plan.games[0]).find((s) => s.playerId === off.id)!.slotId;
    plan = { ...plan, games: [{ ...plan.games[0], subs: [] }] };
    mockPlanStore = { [plan.id]: plan };
    const game = mockGameStore['game-1'];
    mockGameStore = { 'game-1': { ...game, ...buildReapplyPatch(game, plan, plan.games[0], squad).patch! } };
    await openSubs();
    expect(screen.getByTestId('plan-quick-subs')).toHaveTextContent(/^ChangesNone/);
    fireEvent.click(screen.getByRole('button', { name: 'Add a change' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Who comes off?' })).getByRole('button', { name: off.name }));
    const sheet = screen.getByRole('dialog', { name: `Substitution · ${off.name}` });
    const bench = squad.find((p) => !ensureStartingSlots(plan.games[0]).some((s) => s.playerId === p.id))!;
    fireEvent.click(within(sheet).getByRole('button', { name: new RegExp(`^${bench.name}`) }));
    await waitFor(() =>
      expect(storedGame().subs).toEqual([expect.objectContaining({ slotId, inPlayerId: bench.id, timeSeconds: 25 * 60 })]),
    );
  });
});
