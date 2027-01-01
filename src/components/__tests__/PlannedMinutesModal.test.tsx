/**
 * "Suunnitellut peliajat": the page over the real calculation, from a store
 * with plans, links and matches.
 */
import React from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import PlannedMinutesModal from '../PlannedMinutesModal';
import { usePlannedMinutesCount } from '@/hooks/usePlannedMinutes';
import { getDataStore } from '@/datastore/factory';
import { createPlan } from '@/utils/playtimePlanner/storage';
import { ensureStartingSlots } from '@/utils/playtimePlanner/lineup';
import { buildPrefillFromPlan } from '@/utils/playtimePlanner/prefill';
import type { PlaytimePlan } from '@/utils/playtimePlanner/types';
import type { AppState, Player } from '@/types';
import { __resetModalHardwareBackForTests } from '@/hooks/useModalHardwareBack';
import { AndroidBackHistory } from '../../../tests/utils/androidBackHistory';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (_key: string, fallback: string, opts?: Record<string, unknown>) =>
      fallback.replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(opts?.[name] ?? '')),
  }),
}));
jest.mock('@/datastore/factory', () => ({ getDataStore: jest.fn() }));
jest.mock('@/utils/todayIso', () => ({ ...jest.requireActual('@/utils/todayIso'), todayIso: () => '2027-01-01' }));

const roster: Player[] = ['Veeti Maali', 'Onni Koivu', 'Pihla Salo', 'Roope Aho', 'Niilo Lehto', 'Onni Ranta'].map(
  (name, i) => ({ id: `p${i}`, name }),
);

/** p0 in goal, p1-p4 outfield; p5 comes on for p1 at `minute` of 2 x 10. */
const planWithSub = (id: string, minute: number): PlaytimePlan => {
  const plan = createPlan({ name: id, players: roster, gameCount: 1, formationId: '5v5-2-2', numberOfPeriods: 2, periodMinutes: 10 });
  const slots = ensureStartingSlots(plan.games[0]);
  const ordered = [...slots.filter((s) => s.slotId === 'gk'), ...slots.filter((s) => s.slotId !== 'gk')];
  return {
    ...plan,
    id,
    games: [
      {
        ...plan.games[0],
        startingSlots: ordered.map((s, i) => ({ ...s, playerId: `p${i}` })),
        subs: [{ id: 's1', slotId: ordered[1].slotId, timeSeconds: minute * 60, inPlayerId: 'p5' }],
      },
    ],
  };
};

const makeStore = (matches: { id: string; teamId: string; date: string; plan: PlaytimePlan }[]) => {
  const built = matches.map((m) => ({ ...m, prefill: buildPrefillFromPlan(m.plan, m.plan.games[0], roster) }));
  return {
    getGames: jest.fn(async () =>
      Object.fromEntries(
        built.map((m) => [
          m.id,
          {
            teamId: m.teamId,
            opponentName: m.id,
            gameDate: m.date,
            gameStatus: 'notStarted',
            gameEvents: [],
            numberOfPeriods: 2,
            periodDurationMinutes: 10,
            availablePlayers: roster,
            selectedPlayerIds: m.prefill.selectedPlayerIds,
            playersOnField: m.prefill.playersOnField,
          } as unknown as AppState,
        ]),
      ),
    ),
    getPlaytimePlanLinks: async () => Object.fromEntries(built.map((m) => [m.id, { planId: m.plan.id, planGameId: m.plan.games[0].id }])),
    getPlaytimePlans: async () => Object.fromEntries(built.map((m) => [m.plan.id, m.plan])),
    getAllPlaytimeGameSubs: async () => Object.fromEntries(built.map((m) => [m.id, m.prefill.plannedSubs])),
    getTeams: async () => [{ id: 'sin', name: 'Kuusilahti Sininen' }, { id: 'pun', name: 'Kuusilahti Punainen' }],
    getAllTeamRosters: async () => ({}),
    getSeasons: async () => [],
    getTournaments: async () => [],
    getPlayers: async () => roster,
    getSettings: async () => ({ clubSeasonStartDate: '2000-10-01' }),
  };
};
const useStore = (store: unknown) => jest.mocked(getDataStore).mockResolvedValue(store as Awaited<ReturnType<typeof getDataStore>>);

const open = (teamId?: string) => {
  const onClose = jest.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PlannedMinutesModal userId="u1" teamId={teamId} onClose={onClose} />
    </QueryClientProvider>,
  );
  return onClose;
};

const twoMatches = () =>
  makeStore([
    { id: 'g1', teamId: 'sin', date: '2026-12-01', plan: planWithSub('plan1', 15) },
    { id: 'g2', teamId: 'sin', date: '2026-12-08', plan: planWithSub('plan2', 10) },
  ]);

const threeMatches = () =>
  makeStore([
    { id: 'g1', teamId: 'sin', date: '2026-12-01', plan: planWithSub('plan1', 15) },
    { id: 'g2', teamId: 'sin', date: '2026-12-08', plan: planWithSub('plan2', 10) },
    { id: 'g3', teamId: 'sin', date: '2026-12-15', plan: planWithSub('plan3', 10) },
  ]);

describe('PlannedMinutesModal', () => {
  it('lists the players by share, names the lowest and says what is not counted', async () => {
    useStore(threeMatches());
    open('sin');
    const rows = within(await screen.findByTestId('planned-minutes-list')).getAllByRole('listitem');
    // Per match: p5 (5 + 10 + 10) / 3 = 8 min, p1 (15 + 10 + 10) / 3 = 12 min, the rest 20.
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual([
      'planned-minutes-p5', 'planned-minutes-p1', 'planned-minutes-p0', 'planned-minutes-p2', 'planned-minutes-p3', 'planned-minutes-p4',
    ]);
    expect(rows[0]).toHaveTextContent(/Onni Ranta\s*avg\.\s*8\D.*3 games · 25′ in total/);
    expect(rows[1]).toHaveTextContent(/Onni Koivu\s*avg\.\s*12\D.*3 games · 35′ in total/);
    expect(rows.map((r) => r.hasAttribute('data-low'))).toEqual([true, false, false, false, false, false]);
    expect(screen.getByTestId('planned-minutes-p0')).toHaveTextContent('goalkeeper');
    // Two players called Onni: the headline needs the full name.
    expect(screen.getByTestId('planned-minutes-headline')).toHaveTextContent('Clearly below the average: Onni Ranta');
    const summary = screen.getByTestId('planned-minutes-summary');
    expect(summary).toHaveTextContent('Season 26/27');
    expect(summary).toHaveTextContent('Average planned playing time per game. From the earlier plans of the season (3 games).');
    expect(summary).toHaveTextContent("This is a rough guide: changes made during a game and the players' games in other teams are not included.");
    expect(screen.getByTestId('planned-minutes')).not.toHaveTextContent(/\bplayed\b|actual/i);
  });

  /** The coach looked for the player with the least: whoever was ill every time was not on the page at all. */
  it('names a player who was away from every match, outside the list', async () => {
    const awayOf = (plan: PlaytimePlan): PlaytimePlan => ({ ...plan, games: [{ ...plan.games[0], subs: [], absentIds: ['p5'] }] });
    useStore(makeStore([
      { id: 'g1', teamId: 'sin', date: '2026-12-01', plan: awayOf(planWithSub('plan1', 15)) },
      { id: 'g2', teamId: 'sin', date: '2026-12-08', plan: awayOf(planWithSub('plan2', 10)) },
    ]));
    open('sin');
    expect(await screen.findByTestId('planned-minutes-never-there')).toHaveTextContent('Away from every gameOnni Ranta');
    expect(screen.queryByTestId('planned-minutes-p5')).not.toBeInTheDocument();
  });

  it('marks nobody and says when comparing starts before the third match', async () => {
    useStore(twoMatches());
    open('sin');
    const list = await screen.findByTestId('planned-minutes-list');
    expect(within(list).getAllByRole('listitem').some((r) => r.hasAttribute('data-low'))).toBe(false);
    expect(screen.getByTestId('planned-minutes-headline')).toHaveTextContent('Players are compared from the third game on');
  });

  it('switches team, and says how the list fills for a team without matches', async () => {
    useStore(twoMatches());
    open('sin');
    const picker = await screen.findByRole('combobox', { name: "Which team's playing times are shown" });
    expect(within(picker).queryByRole('option', { name: 'All teams' })).not.toBeInTheDocument();
    fireEvent.change(picker, { target: { value: 'pun' } });
    expect(screen.getByTestId('planned-minutes-empty')).toHaveTextContent('Its planned playing times appear here after the game.');
    fireEvent.change(picker, { target: { value: 'sin' } });
    expect(screen.getByTestId('planned-minutes-list')).toBeInTheDocument();
  });

  it('opens on the team of the newest match when none is asked for', async () => {
    useStore(makeStore([
      { id: 'g1', teamId: 'sin', date: '2026-12-01', plan: planWithSub('plan1', 15) },
      { id: 'g2', teamId: 'pun', date: '2026-12-08', plan: planWithSub('plan2', 10) },
    ]));
    open();
    expect(await screen.findByRole('combobox')).toHaveValue('pun');
    expect(screen.getByTestId('planned-minutes-summary')).toHaveTextContent('earlier plans of the season (1 games)');
  });

  /** @edge-case the match of a deleted team still has its list, never another team's. */
  it("counts a deleted team's matches as those without a team", async () => {
    const count = async (asked: string) => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const { result, unmount } = renderHook(() => usePlannedMinutesCount('u1', asked), {
        wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
      });
      await waitFor(() => expect(result.current).not.toBeNull());
      const value = result.current;
      unmount();
      return value;
    };
    useStore(
      makeStore([
        { id: 'g1', teamId: 'deleted', date: '2026-12-01', plan: planWithSub('plan1', 15) },
        { id: 'g2', teamId: 'sin', date: '2026-12-08', plan: planWithSub('plan2', 10) },
      ]),
    );
    expect(await count('deleted')).toMatchObject({ isAsked: true, matchCount: 1 });
    expect(await count('sin')).toMatchObject({ teamId: 'sin', isAsked: true, matchCount: 1 });

    // Nothing filed without a team: the newest match's team answers, and says it is not the asked one.
    useStore(twoMatches());
    expect(await count('deleted')).toMatchObject({ teamId: 'sin', isAsked: false });
  });

  it('leaves last season out once this one has a match', async () => {
    useStore(makeStore([
      { id: 'g1', teamId: 'sin', date: '2026-03-01', plan: planWithSub('plan1', 15) },
      { id: 'g2', teamId: 'sin', date: '2026-12-08', plan: planWithSub('plan2', 10) },
    ]));
    open('sin');
    expect(await screen.findByTestId('planned-minutes-summary')).toHaveTextContent(/Season 26\/27.*earlier plans of the season \(1 games\)/);
  });

  it('says a failed read failed, and reads again', async () => {
    const store = twoMatches();
    store.getGames.mockRejectedValueOnce(new Error('disk'));
    useStore(store);
    open('sin');
    expect(await screen.findByTestId('planned-minutes-failed')).toBeInTheDocument();
    expect(screen.queryByTestId('planned-minutes-empty')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('planned-minutes-list')).toBeInTheDocument();
  });

  it("closes with the phone's back, Escape and its own back button", async () => {
    const history = new AndroidBackHistory().install();
    try {
      useStore(twoMatches());
      const onClose = open('sin');
      await screen.findByTestId('planned-minutes-list');
      fireEvent.click(screen.getByTestId('planned-minutes-back'));
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(2);
      await act(async () => history.userBack());
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(3));
      expect(history.exited).toBe(false);
    } finally {
      history.uninstall();
      __resetModalHardwareBackForTests();
    }
  });
});
