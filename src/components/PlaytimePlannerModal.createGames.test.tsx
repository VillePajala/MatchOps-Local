/**
 * Planner -> real games: the per-game "Created / Create match" status, the
 * plan's "N/M games created" line, "Create match" (hands the planned game to
 * the host's new-game form) and the Games tab's footer "Create matches (N)"
 * (the batch sheet), with its "all created" state.
 */
import React from 'react';
import '@testing-library/jest-dom';
import { render, screen, waitFor, fireEvent, act, cleanup, within } from '@testing-library/react';
import PlaytimePlannerModal from './PlaytimePlannerModal';
import { AndroidBackHistory } from '../../tests/utils/androidBackHistory';
import { __resetModalHardwareBackForTests } from '@/hooks/useModalHardwareBack';
import { todayIso } from '@/utils/todayIso';
import { buildReapplyPatch } from '@/utils/playtimePlanner/reapply';
import type { PlaytimePlan } from '@/utils/playtimePlanner/types';
import type { AppState, Player } from '@/types';

const interpolate = (template: string, options?: Record<string, unknown>): string =>
  options
    ? template.replace(/\{\{(\w+)\}\}/g, (_m, k) => (options[k] !== undefined ? String(options[k]) : `{{${k}}}`))
    : template;

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, defaultValueOrOptions?: string | Record<string, unknown>, maybeOptions?: Record<string, unknown>) => {
      if (typeof defaultValueOrOptions === 'string') return interpolate(defaultValueOrOptions, maybeOptions);
      const dv = defaultValueOrOptions?.defaultValue;
      return typeof dv === 'string' ? interpolate(dv, defaultValueOrOptions) : '';
    },
    i18n: { language: 'en', changeLanguage: jest.fn() },
  }),
}));

jest.mock('@/contexts/AuthProvider', () => ({ useAuth: () => ({ user: null }) }));

const mockShowToast = jest.fn();
const mockDismissToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: mockShowToast, dismissToast: mockDismissToast }) }));

// Storage the planner reads: saved games + plan links. The batch persist adds to both.
let mockGames: Record<string, unknown> = {};
let mockLinks: Record<string, { planId: string; planGameId: string }> = {};
jest.mock('@/utils/savedGames', () => ({
  getSavedGames: jest.fn(async () => ({ ...mockGames })),
  saveGame: jest.fn(async (_id: string, g: unknown) => g),
  deleteGame: jest.fn(async () => null),
}));
jest.mock('@/utils/playtimePlanner/planLinks', () => ({
  getAllPlanLinks: jest.fn(async () => ({ ...mockLinks })),
  deletePlanLinksForPlan: jest.fn(async () => true),
  setPlanLink: jest.fn(async () => true),
}));
jest.mock('@/utils/playtimePlanner/gameSubs', () => ({
  setGameSubs: jest.fn(async () => true),
  getGameSubs: jest.fn(async () => []),
}));

const mockInvalidate = jest.fn(async () => undefined);
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: mockInvalidate }) }));

// The game write itself (covered in newGameHandlers.test.ts): record what the
// planner asked for and "persist" it into the mocked storage above.
const mockPersist = jest.fn();
jest.mock('@/components/HomePage/utils/newGameHandlers', () => ({
  persistGameFromPlan: (...args: unknown[]) => mockPersist(...args),
}));

const roster: Player[] = [
  { id: 'p1', name: 'Alex', isGoalie: false, receivedFairPlayCard: false, jerseyNumber: '1' },
  { id: 'p2', name: 'Sam', isGoalie: false, receivedFairPlayCard: false, jerseyNumber: '2' },
];
jest.mock('@/utils/masterRosterManager', () => ({ getMasterRoster: jest.fn(async () => roster) }));

jest.mock('@/utils/teams', () => ({
  getTeams: jest.fn(async () => [{ id: 'team1', name: 'FC Koti', createdAt: '', updatedAt: '' }]),
  getTeamRoster: jest.fn(async () => []),
  getTeamDisplayName: jest.requireActual('@/utils/teams').getTeamDisplayName,
  sortTeamsByName: jest.requireActual('@/utils/teams').sortTeamsByName,
}));
jest.mock('@/utils/appSettings', () => ({ getAppSettings: jest.fn(async () => ({ knownVenues: [] })) }));
jest.mock('@/utils/seasons', () => ({ getSeasons: jest.fn(async () => []) }));
jest.mock('@/utils/tournaments', () => ({ getTournaments: jest.fn(async () => []) }));

const game = (id: string, label: string) => ({
  id,
  label,
  formationId: '8v8-2-1-2-1-1',
  numberOfPeriods: 2,
  periodMinutes: 12,
  included: true,
  // The plan's only player starts: nobody is left for Auto-fill, so the bottom
  // row is the matches row.
  startingSlots: [{ slotId: 's0', playerId: 'p1' }] as unknown[],
  subs: [] as unknown[],
});
const plan = {
  id: 'cup',
  name: 'Saved Cup',
  version: 1,
  createdAt: '2024-01-01T00:00:00.000Z',
  updatedAt: '2024-01-01T00:00:00.000Z',
  teamId: 'team1',
  players: [{ id: 'p1', name: 'Alex' }],
  games: [game('g1', 'Game 1'), game('g2', 'HJK'), game('g3', 'Game 3')],
};

const mockSavePlan = jest.fn(async (p: unknown) => p);
jest.mock('@/utils/playtimePlanner/storage', () => ({
  getPlans: jest.fn(async () => ({ cup: plan })),
  getPlan: jest.fn(async () => plan),
  savePlan: (p: unknown) => mockSavePlan(p),
  deletePlan: jest.fn(async () => true),
  importPlan: jest.fn(async () => null),
  serializePlan: (p: unknown) => JSON.stringify(p),
  duplicatePlan: (p: unknown) => p,
  createPlan: jest.fn(),
}));

jest.mock('@/utils/logger', () => {
  const mockLogger = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() };
  return { __esModule: true, default: mockLogger, createLogger: () => mockLogger };
});

/** A match not yet started, exactly as the plan builds it. */
const matchOf = (planGameId: string) => {
  const blank = { gameStatus: 'notStarted', gameEvents: [], availablePlayers: roster } as unknown as AppState;
  const typed = plan as unknown as PlaytimePlan;
  return { ...blank, ...buildReapplyPatch(blank, typed, typed.games.find((g) => g.id === planGameId)!, roster).patch };
};

beforeEach(() => {
  jest.clearAllMocks();
  sessionStorage.clear();
  // g1 has a game; g2's game was deleted (link outlived it); g3 never created.
  mockGames = { game_1_a: { ...matchOf('g1'), opponentName: 'X' } };
  mockLinks = {
    game_1_a: { planId: 'cup', planGameId: 'g1' },
    game_2_b: { planId: 'cup', planGameId: 'g2' },
  };
  mockPersist.mockImplementation(
    async (_deps: unknown, request: { prefill: { sourcePlanGameId: string } }, createdAtMs: number) => {
      const id = `game_${createdAtMs}_${request.prefill.sourcePlanGameId}`;
      mockGames[id] = matchOf(request.prefill.sourcePlanGameId);
      mockLinks[id] = { planId: 'cup', planGameId: request.prefill.sourcePlanGameId };
      return id;
    },
  );
});

afterEach(() => cleanup());

const openPlanSettings = async (props: Partial<React.ComponentProps<typeof PlaytimePlannerModal>> = {}) => {
  render(<PlaytimePlannerModal isOpen onClose={jest.fn()} {...props} />);
  const row = (await screen.findAllByRole('button', { name: /Saved Cup/ })).find((b) => !b.getAttribute('aria-label'))!;
  await act(async () => {
    fireEvent.click(row);
  });
  await act(async () => {
    fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
  });
};

/** From the Settings tab: back to the Games tab and its footer's "Create matches (N)". */
const openCreateSheetFromFooter = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('tab', { name: 'Games' }));
  });
  await act(async () => {
    fireEvent.click(await screen.findByTestId('planner-footer-create'));
  });
};

describe('planner: games created from the plan', () => {
  /** @critical one planned game, one game: created games show it, the rest offer creating */
  it('shows the created status per planned game and the plan summary', async () => {
    const onOpenGame = jest.fn();
    await openPlanSettings({ onOpenGame, onCreateGame: jest.fn() });

    await waitFor(() => expect(screen.getByTestId('planner-created-summary')).toHaveTextContent('1/3 games created'));
    // g1: created, can be opened, cannot be created again.
    expect(within(screen.getByTestId('planner-created-g1')).getByText('Created')).toBeInTheDocument();
    expect(screen.queryByTestId('planner-create-game-g1')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('planner-open-game-g1'));
    });
    expect(onOpenGame).toHaveBeenCalledWith('game_1_a');
    // g2's game was deleted -> free again; g3 never created.
    expect(screen.getByTestId('planner-create-game-g2')).toHaveTextContent('Create match');
    expect(screen.getByTestId('planner-create-game-g3')).toBeInTheDocument();
    expect(screen.queryByTestId('planner-created-g2')).not.toBeInTheDocument();
  });

  it('"Create match" saves the plan first, then hands the planned game to the host', async () => {
    const onCreateGame = jest.fn();
    await openPlanSettings({ onCreateGame });
    const button = await screen.findByTestId('planner-create-game-g3');
    await act(async () => {
      fireEvent.click(button);
    });
    await waitFor(() => expect(onCreateGame).toHaveBeenCalledTimes(1));
    expect(onCreateGame.mock.calls[0][0]).toMatchObject({ id: 'cup' });
    expect(onCreateGame.mock.calls[0][1]).toBe('g3');
  });

  it('offers no per-game create without a host handler, but still the footer\'s "Create matches"', async () => {
    await openPlanSettings();
    await screen.findByTestId('planner-created-summary');
    expect(screen.queryByTestId('planner-create-game-g3')).not.toBeInTheDocument();
    // The batch lives in the Games tab's footer only (the ghost on Settings is gone).
    expect(screen.queryByTestId('planner-create-all')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'Games' }));
    });
    expect(await screen.findByTestId('planner-footer-create')).toHaveTextContent('Create matches (2)');
  });

  /** @critical the batch: validate first, create the rest in plan order, link them */
  it('"Create matches" validates, creates the not-created games and updates the status', async () => {
    await openPlanSettings({ onCreateGame: jest.fn() });
    await openCreateSheetFromFooter();
    const dialog = await screen.findByRole('dialog', { name: 'Create matches' });
    expect(within(dialog).getByTestId('plan-create-games-count')).toHaveTextContent('2 matches from the plan');
    // Only the not-created games, g2 prefilled from its label, g3 (placeholder) empty.
    expect(within(dialog).queryByTestId('plan-create-row-g1')).not.toBeInTheDocument();
    // The first game is open; open the second too.
    await act(async () => {
      fireEvent.click(within(dialog).getByTestId('plan-create-toggle-g3'));
    });
    const opponents = within(dialog).getAllByLabelText('Opponent') as HTMLInputElement[];
    expect(opponents.map((i) => i.value)).toEqual(['HJK', '']);

    // Every game starts on the new-game form's default date (no competition:
    // today), so only the missing opponent stops the batch.
    expect((within(dialog).getAllByLabelText('Date') as HTMLInputElement[]).map((d) => d.value)).toEqual([
      todayIso(),
      todayIso(),
    ]);
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create 2 matches' }));
    });
    expect(within(dialog).getByText('Enter the opponent.')).toBeInTheDocument();
    expect(within(dialog).queryByText('Choose the date.')).not.toBeInTheDocument();
    expect(mockPersist).not.toHaveBeenCalled();

    // A date typed into the first row fills the rows after it that nobody typed.
    const dates = within(dialog).getAllByLabelText('Date') as HTMLInputElement[];
    await act(async () => {
      fireEvent.change(dates[0], { target: { value: '2026-12-06' } });
      fireEvent.change(opponents[1], { target: { value: 'PK-35' } });
    });
    expect((within(dialog).getAllByLabelText('Date') as HTMLInputElement[]).map((d) => d.value)).toEqual([
      '2026-12-06',
      '2026-12-06',
    ]);
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create 2 matches' }));
    });

    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('2 matches created.', 'success'));
    expect(mockPersist.mock.calls.map((c) => c[1].prefill.sourcePlanGameId)).toEqual(['g2', 'g3']);
    expect(mockPersist.mock.calls[1][1]).toMatchObject({ opponentName: 'PK-35', teamId: 'team1', homeTeamName: 'FC Koti', gameTime: '' });
    expect(mockInvalidate).toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'Create matches' })).not.toBeInTheDocument();
    // Every counted game exists now: the toast said so, the row gives its room to
    // the pitch and the ribbon has a check on every game.
    await waitFor(() => expect(screen.queryByTestId('planner-matches-footer')).not.toBeInTheDocument());
    for (const id of ['g1', 'g2', 'g3']) expect(screen.getByTestId(`planner-ribbon-created-${id}`)).toBeInTheDocument();
  });

  /** @edge-case a failed game keeps its row and inputs; the created ones drop out */
  it('reports a failed game by name and keeps only its row', async () => {
    const real = mockPersist.getMockImplementation()!;
    mockPersist.mockImplementation(async (deps: unknown, request: { prefill: { sourcePlanGameId: string } }, ms: number) =>
      request.prefill.sourcePlanGameId === 'g3' ? null : real(deps, request, ms),
    );
    await openPlanSettings({ onCreateGame: jest.fn() });
    await openCreateSheetFromFooter();
    const dialog = await screen.findByRole('dialog', { name: 'Create matches' });
    await act(async () => {
      fireEvent.click(within(dialog).getByTestId('plan-create-toggle-g3'));
    });
    const opponents = within(dialog).getAllByLabelText('Opponent');
    await act(async () => {
      fireEvent.change(within(dialog).getAllByLabelText('Date')[0], { target: { value: '2026-12-06' } });
      fireEvent.change(opponents[1], { target: { value: 'PK-35' } });
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create 2 matches' }));
    });

    await waitFor(() =>
      expect(within(dialog).getByRole('alert')).toHaveTextContent('These games could not be created: Game 3.'),
    );
    expect(within(dialog).queryByTestId('plan-create-row-g2')).not.toBeInTheDocument();
    expect((within(dialog).getByLabelText('Opponent') as HTMLInputElement).value).toBe('PK-35');
    expect(within(dialog).getByRole('button', { name: 'Create 1 matches' })).toBeInTheDocument();
    expect(mockShowToast).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByTestId('planner-matches-footer-text')).toHaveTextContent('2/3 matches created'),
    );
  });

  /** @critical the plan -> matches route: the Games tab's footer leads to creating the matches */
  it('ends the Games tab with one row, "Create matches (N)", while matches are missing, and marks the ribbon', async () => {
    const onClose = jest.fn();
    render(<PlaytimePlannerModal isOpen onClose={onClose} />);
    const row = (await screen.findAllByRole('button', { name: /Saved Cup/ })).find((b) => !b.getAttribute('aria-label'))!;
    await act(async () => {
      fireEvent.click(row);
    });
    const footer = await screen.findByTestId('planner-matches-footer');
    expect(footer).toHaveAttribute('data-state', 'missing');
    expect(screen.getByTestId('planner-matches-footer-text')).toHaveTextContent('1/3 matches created');
    // The ribbon: a check on the created game, a dot on the others.
    expect(screen.getByTestId('planner-ribbon-created-g1')).toBeInTheDocument();
    expect(screen.getByTestId('planner-ribbon-missing-g2')).toBeInTheDocument();
    expect(screen.getByTestId('planner-ribbon-missing-g3')).toBeInTheDocument();
    // The old ghost button at the bottom of the tab is gone.
    expect(screen.queryByTestId('planner-games-create-all')).not.toBeInTheDocument();
    const button = screen.getByTestId('planner-footer-create');
    expect(button).toHaveTextContent('Create matches (2)');
    // One way out, and it is in the header.
    const close = screen.getByRole('button', { name: 'Close' });
    expect(screen.getByTestId('planner-header')).toContainElement(close);
    expect(footer).not.toContainElement(close);
    await act(async () => {
      fireEvent.click(close);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => {
      fireEvent.click(button);
    });
    const dialog = await screen.findByRole('dialog', { name: 'Create matches' });
    expect(within(dialog).getByTestId('plan-create-games-count')).toHaveTextContent('2 matches from the plan');
  });

  /** A "Not counted" game is never offered for creating. */
  it('counts and offers only counted games', async () => {
    const { getPlans, getPlan } = jest.requireMock('@/utils/playtimePlanner/storage') as {
      getPlans: jest.Mock;
      getPlan: jest.Mock;
    };
    const partly = { ...plan, games: [plan.games[0], plan.games[1], { ...plan.games[2], included: false }] };
    getPlans.mockImplementation(async () => ({ cup: partly }));
    getPlan.mockImplementation(async () => partly);
    try {
      render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
      const row = (await screen.findAllByRole('button', { name: /Saved Cup/ })).find((b) => !b.getAttribute('aria-label'))!;
      await act(async () => {
        fireEvent.click(row);
      });
      expect(await screen.findByTestId('planner-footer-create')).toHaveTextContent('Create matches (1)');
      expect(screen.getByTestId('planner-matches-footer-text')).toHaveTextContent('1/2 matches created');
      await act(async () => {
        fireEvent.click(screen.getByTestId('planner-footer-create'));
      });
      const dialog = await screen.findByRole('dialog', { name: 'Create matches' });
      expect(within(dialog).queryByTestId('plan-create-row-g3')).not.toBeInTheDocument();
      expect(within(dialog).getByTestId('plan-create-games-count')).toHaveTextContent('1 matches from the plan');
    } finally {
      getPlans.mockImplementation(async () => ({ cup: plan }));
      getPlan.mockImplementation(async () => plan);
    }
  });

  /** A started match keeps the plan it started with: nothing left to create or update, so no row. */
  it.each([
    ['one game', 1],
    ['several games', 3],
  ])('with a started match offers neither creating nor updating (%s)', async (_what, n) => {
    const { getPlans, getPlan } = jest.requireMock('@/utils/playtimePlanner/storage') as { getPlans: jest.Mock; getPlan: jest.Mock };
    const started = { ...plan, games: plan.games.slice(0, n) };
    getPlans.mockImplementation(async () => ({ cup: started }));
    getPlan.mockImplementation(async () => started);
    mockGames = Object.fromEntries(started.games.map((g) => [`game_${g.id}`, { gameStatus: 'inProgress', gameEvents: [] }]));
    mockLinks = Object.fromEntries(started.games.map((g) => [`game_${g.id}`, { planId: 'cup', planGameId: g.id }]));
    try {
      render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
      const row = (await screen.findAllByRole('button', { name: /Saved Cup/ })).find((b) => !b.getAttribute('aria-label'))!;
      await act(async () => {
        fireEvent.click(row);
      });
      // The ribbon's checks show the matches have been read, so the row had its chance.
      expect(await screen.findByTestId('planner-ribbon-created-g1')).toBeInTheDocument();
      expect(screen.queryByTestId('planner-matches-footer')).not.toBeInTheDocument();
    } finally {
      getPlans.mockImplementation(async () => ({ cup: plan }));
      getPlan.mockImplementation(async () => plan);
    }
  });

  /** @critical an edited plan: the matches still carry the old version, one press updates them */
  it('says "Plan changed" when the matches differ from the plan and updates them on "Update matches (N)"', async () => {
    const { saveGame } = jest.requireMock('@/utils/savedGames') as { saveGame: jest.Mock };
    // Every planned game has a match, but none carries the plan's field yet.
    const blank = { gameStatus: 'notStarted', gameEvents: [], availablePlayers: roster, playersOnField: [], formationSnapPoints: [] };
    mockGames = { game_1_a: { ...blank }, game_2_b: { ...blank }, game_3_c: { ...blank } };
    mockLinks = {
      game_1_a: { planId: 'cup', planGameId: 'g1' },
      game_2_b: { planId: 'cup', planGameId: 'g2' },
      game_3_c: { planId: 'cup', planGameId: 'g3' },
    };
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    const row = (await screen.findAllByRole('button', { name: /Saved Cup/ })).find((b) => !b.getAttribute('aria-label'))!;
    await act(async () => {
      fireEvent.click(row);
    });
    await waitFor(() => expect(screen.getByTestId('planner-matches-footer')).toHaveAttribute('data-state', 'stale'));
    expect(screen.getByTestId('planner-matches-footer-text')).toHaveTextContent('Plan changed');
    expect(screen.getByTestId('planner-footer-update')).toHaveTextContent('Update matches (3)');
    await act(async () => {
      fireEvent.click(screen.getByTestId('planner-footer-update'));
    });
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Updated 3 games from the plan.', 'success'));
    expect(saveGame.mock.calls.map((c) => c[0]).sort()).toEqual(['game_1_a', 'game_2_b', 'game_3_c']);
  });

  /** @edge-case the toast is gone in seconds: the row keeps saying the update failed, and offers it again */
  it('keeps saying that the update failed until the next try', async () => {
    const { saveGame } = jest.requireMock('@/utils/savedGames') as { saveGame: jest.Mock };
    const realSave = saveGame.getMockImplementation();
    const blank = { gameStatus: 'notStarted', gameEvents: [], availablePlayers: roster, playersOnField: [], formationSnapPoints: [] };
    mockGames = { game_1_a: { ...blank }, game_2_b: { ...blank }, game_3_c: { ...blank } };
    mockLinks = {
      game_1_a: { planId: 'cup', planGameId: 'g1' },
      game_2_b: { planId: 'cup', planGameId: 'g2' },
      game_3_c: { planId: 'cup', planGameId: 'g3' },
    };
    saveGame.mockRejectedValue(new Error('offline'));
    try {
      render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
      const row = (await screen.findAllByRole('button', { name: /Saved Cup/ })).find((b) => !b.getAttribute('aria-label'))!;
      await act(async () => {
        fireEvent.click(row);
      });
      await act(async () => {
        fireEvent.click(await screen.findByTestId('planner-footer-update'));
      });
      await waitFor(() =>
        expect(screen.getByTestId('planner-matches-footer-text')).toHaveTextContent('The update failed'),
      );
      expect(screen.getByTestId('planner-footer-update')).toBeEnabled();
      // The next try starts clean.
      let finish: (value: unknown) => void = () => {};
      saveGame.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
      await act(async () => {
        fireEvent.click(screen.getByTestId('planner-footer-update'));
      });
      expect(screen.getByTestId('planner-matches-footer-text')).toHaveTextContent('Plan changed');
      saveGame.mockResolvedValue(null);
      await act(async () => {
        finish(null);
      });
      await waitFor(() => expect(screen.getByTestId('planner-footer-update')).toBeEnabled());
    } finally {
      saveGame.mockReset();
      if (realSave) saveGame.mockImplementation(realSave);
    }
  });

  /** @edge-case the failure belongs to the version that was tried, not to a later edit */
  it('says "Plan changed", not "failed", once the plan has been edited since', async () => {
    const { saveGame } = jest.requireMock('@/utils/savedGames') as { saveGame: jest.Mock };
    const realSave = saveGame.getMockImplementation();
    const blank = { gameStatus: 'notStarted', gameEvents: [], availablePlayers: roster, playersOnField: [], formationSnapPoints: [] };
    mockGames = { game_1_a: { ...blank }, game_2_b: { ...blank }, game_3_c: { ...blank } };
    mockLinks = {
      game_1_a: { planId: 'cup', planGameId: 'g1' },
      game_2_b: { planId: 'cup', planGameId: 'g2' },
      game_3_c: { planId: 'cup', planGameId: 'g3' },
    };
    saveGame.mockRejectedValue(new Error('offline'));
    try {
      render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
      const row = (await screen.findAllByRole('button', { name: /Saved Cup/ })).find((b) => !b.getAttribute('aria-label'))!;
      await act(async () => {
        fireEvent.click(row);
      });
      await act(async () => {
        fireEvent.click(await screen.findByTestId('planner-footer-update'));
      });
      const text = () => screen.getByTestId('planner-matches-footer-text');
      await waitFor(() => expect(text()).toHaveTextContent('The update failed'));
      const name = screen.getByLabelText('Game name') as HTMLInputElement;
      const before = name.value;
      await act(async () => {
        fireEvent.change(name, { target: { value: `${before} B` } });
      });
      expect(text()).toHaveTextContent('Plan changed');
      // Back at the version that failed: still true of it.
      await act(async () => {
        fireEvent.change(name, { target: { value: before } });
      });
      expect(text()).toHaveTextContent('The update failed');
    } finally {
      saveGame.mockReset();
      if (realSave) saveGame.mockImplementation(realSave);
    }
  });

  /**
   * The actions of a selected position used to float over the pitch's bottom
   * edge, on top of the keeper: the tap meant for the keeper opened the sub sheet.
   * @critical
   */
  it('gives the bottom row to the selected position, and back when the selection ends', async () => {
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} initialTarget={{ planId: 'cup', planGameId: 'g2' }} />);
    const matches = await screen.findByTestId('planner-matches-footer');
    const bottom = screen.getByTestId('planner-bottom-row');
    expect(matches).not.toHaveClass('invisible');
    const spot = within(screen.getByTestId('planner-scroll')).getByLabelText(/^GK: /);
    await act(async () => {
      fireEvent.click(spot);
    });
    const actions = screen.getByTestId('plan-field-actions');
    expect(bottom).toContainElement(actions);
    expect(within(actions).getByRole('button', { name: 'Sub…' })).toBeInTheDocument();
    // Still there underneath, so the row - and the pitch - keep their size.
    expect(screen.getByTestId('planner-matches-footer')).toHaveClass('invisible');
    await act(async () => {
      fireEvent.click(within(screen.getByTestId('planner-scroll')).getByLabelText(/^GK: /));
    });
    expect(screen.getByTestId('planner-matches-footer')).not.toHaveClass('invisible');
    expect(bottom.querySelector('[data-testid="plan-field-actions"]')).toBeNull();
  });

  describe('Auto-fill in the bottom row', () => {
    const useRoster = async (n: number, run: () => Promise<void>, rowId = 'planner-matches-footer') => {
      const { getPlans, getPlan } = jest.requireMock('@/utils/playtimePlanner/storage') as {
        getPlans: jest.Mock;
        getPlan: jest.Mock;
      };
      const wide = {
        ...plan,
        players: Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, name: `Player${i + 1}` })),
      };
      getPlans.mockImplementation(async () => ({ cup: wide }));
      getPlan.mockImplementation(async () => wide);
      try {
        render(<PlaytimePlannerModal isOpen onClose={jest.fn()} initialTarget={{ planId: 'cup', planGameId: 'g2' }} />);
        await screen.findByTestId(rowId);
        await run();
      } finally {
        getPlans.mockImplementation(async () => ({ cup: plan }));
        getPlan.mockImplementation(async () => plan);
      }
    };
    const click = async (el: HTMLElement) => {
      await act(async () => {
        fireEvent.click(el);
      });
    };
    const spot = (name: RegExp) => within(screen.getByTestId('planner-scroll')).getByLabelText(name);

    /** @critical filling is offered first, and the matches can always be made */
    it('stands beside the matches button while positions are empty, and leaves when all are filled', async () => {
      await useRoster(10, async () => {
        const row = screen.getByTestId('planner-matches-footer');
        // 8 positions, one filled. Both buttons, no text.
        const fill = within(row).getByRole('button', { name: 'Fill positions (7) automatically' });
        expect(fill).toHaveTextContent('Fill positions (7)');
        expect(within(row).getByTestId('planner-footer-create')).toHaveTextContent('Create matches (2)');
        expect(screen.queryByTestId('planner-matches-footer-text')).not.toBeInTheDocument();
        // Not a second one under the pitch.
        expect(screen.queryByRole('button', { name: 'Auto-fill' })).not.toBeInTheDocument();
        // A selected player's actions come first.
        await click(spot(/: Player1$/));
        expect(row).toHaveClass('invisible');
        expect(screen.getByTestId('planner-bottom-row')).toContainElement(screen.getByTestId('plan-field-actions'));
        await click(spot(/: Player1$/));
        expect(row).not.toHaveClass('invisible');

        await click(fill);
        expect(screen.queryByTestId('planner-fill-button')).not.toBeInTheDocument();
        expect(screen.getByTestId('planner-matches-footer-text')).toHaveTextContent('1/3 matches created');
        // The game on screen is filled; the other games are not touched.
        await waitFor(() => expect(mockSavePlan).toHaveBeenCalled());
        const saved = mockSavePlan.mock.calls.at(-1)![0] as PlaytimePlan;
        expect(saved.games.map((g) => g.startingSlots.filter((s) => s.playerId).length)).toEqual([1, 8, 1]);
      });
    });

    it('a selected empty position brings only its own action to the row', async () => {
      await useRoster(10, async () => {
        await click(spot(/^GK: empty$/));
        const actions = within(screen.getByTestId('planner-bottom-row')).getByTestId('plan-field-actions');
        expect(within(actions).getAllByRole('button').map((b) => b.textContent)).toEqual(['Sub…']);
      });
    });

    it('counts what it can place, and is gone when the players run out before the positions', async () => {
      await useRoster(3, async () => {
        const fill = screen.getByTestId('planner-fill-button');
        expect(fill).toHaveTextContent('Fill positions (2)');
        await click(fill);
        expect(screen.queryByTestId('planner-fill-button')).not.toBeInTheDocument();
        expect(screen.getByTestId('planner-matches-footer-text')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Auto-fill' })).not.toBeInTheDocument();
      });
    });

    /** @edge-case the failure text is not pushed out by the fill button */
    it('stands beside "Update matches", and gives way to the text of a failed update', async () => {
      const { saveGame } = jest.requireMock('@/utils/savedGames') as { saveGame: jest.Mock };
      const realSave = saveGame.getMockImplementation();
      const blank = { gameStatus: 'notStarted', gameEvents: [], availablePlayers: roster, playersOnField: [], formationSnapPoints: [] };
      mockGames = { game_1_a: { ...blank }, game_2_b: { ...blank }, game_3_c: { ...blank } } as unknown as typeof mockGames;
      mockLinks = {
        game_1_a: { planId: 'cup', planGameId: 'g1' },
        game_2_b: { planId: 'cup', planGameId: 'g2' },
        game_3_c: { planId: 'cup', planGameId: 'g3' },
      };
      saveGame.mockRejectedValue(new Error('offline'));
      try {
        await useRoster(10, async () => {
          const row = screen.getByTestId('planner-matches-footer');
          expect(within(row).getByTestId('planner-fill-button')).toHaveTextContent('Fill positions (7)');
          await click(within(row).getByTestId('planner-footer-update'));
          await waitFor(() =>
            expect(screen.getByTestId('planner-matches-footer-text')).toHaveTextContent('The update failed'),
          );
          expect(screen.queryByTestId('planner-fill-button')).not.toBeInTheDocument();
          expect(screen.getByTestId('planner-footer-update')).toBeEnabled();
          // Meanwhile Auto-fill is under the pitch; the filled plan is a new version to try.
          await click(within(screen.getByTestId('planner-scroll')).getByRole('button', { name: 'Auto-fill' }));
          expect(screen.getByTestId('planner-matches-footer-text')).toHaveTextContent('Plan changed');
        });
      } finally {
        saveGame.mockReset();
        if (realSave) saveGame.mockImplementation(realSave);
      }
    });

    it('without a matches row it says how many positions are empty', async () => {
      const include = (on: boolean) => plan.games.forEach((g) => (g.included = on));
      include(false);
      try {
        await useRoster(
          10,
          async () => {
            const row = await screen.findByTestId('planner-fill-row');
            expect(screen.queryByTestId('planner-matches-footer')).not.toBeInTheDocument();
            expect(row).toHaveTextContent('7 positions empty');
            await click(within(row).getByTestId('planner-fill-button'));
            expect(screen.queryByTestId('planner-bottom-row')).not.toBeInTheDocument();
          },
          'planner-fill-row',
        );
      } finally {
        include(true);
      }
    });

    it('a sideways drag that starts on the row never switches the game', async () => {
      await useRoster(10, async () => {
        const drag = async (el: HTMLElement) => {
          await act(async () => {
            fireEvent.touchStart(el, { touches: [{ clientX: 300, clientY: 660 }] });
            fireEvent.touchMove(el, { touches: [{ clientX: 180, clientY: 660 }] });
            fireEvent.touchEnd(el, { changedTouches: [{ clientX: 100, clientY: 660 }] });
          });
        };
        const label = () => (screen.getByLabelText('Game name') as HTMLInputElement).value;
        expect(label()).toBe('HJK');
        await drag(screen.getByTestId('planner-fill-button'));
        await click(spot(/: Player1$/));
        await drag(screen.getByRole('button', { name: 'Sub…' }));
        expect(label()).toBe('HJK');
        // The same drag on the pitch does.
        await drag(spot(/: Player1$/));
        expect(label()).toBe('Game 3');
      });
    });
  });

  /** Home's "Luo ottelut" lands on the plan's Games tab with the sheet open. */
  it('opens the create sheet on landing when the target asks for it', async () => {
    render(
      <PlaytimePlannerModal isOpen onClose={jest.fn()} initialTarget={{ planId: 'cup', planGameId: 'g2', openCreate: true }} />,
    );
    const dialog = await screen.findByRole('dialog', { name: 'Create matches' });
    // Only the games without a match - the created g1 is not offered again.
    expect(within(dialog).getByTestId('plan-create-games-count')).toHaveTextContent('2 matches from the plan');
    expect(within(dialog).queryByTestId('plan-create-row-g1')).not.toBeInTheDocument();
  });

  /** @critical the games use the plan's competition, and its opponents are offered */
  it("creates the games in the plan's competition and offers that competition's opponents", async () => {
    const { getSeasons } = jest.requireMock('@/utils/seasons') as { getSeasons: jest.Mock };
    getSeasons.mockResolvedValueOnce([{ id: 's1', name: 'Spring League', opponents: ['Ilves'] }]);
    const { getPlans, getPlan } = jest.requireMock('@/utils/playtimePlanner/storage') as {
      getPlans: jest.Mock;
      getPlan: jest.Mock;
    };
    const withCompetition = { ...plan, competition: { kind: 'season', id: 's1' } };
    getPlans.mockImplementation(async () => ({ cup: withCompetition }));
    getPlan.mockImplementation(async () => withCompetition);
    mockGames = { ...mockGames, old_1: { opponentName: 'KuPS', seasonId: 's1' } };
    try {
      await openPlanSettings({ onCreateGame: jest.fn() });
      // The header names the competition.
      expect(screen.getByTestId('planner-plan-competition')).toHaveTextContent('Spring League');
      await openCreateSheetFromFooter();
      const dialog = await screen.findByRole('dialog', { name: 'Create matches' });
      expect(within(dialog).getByLabelText('League or tournament')).toHaveValue('season:s1');
      await act(async () => {
        fireEvent.click(within(dialog).getByTestId('plan-create-toggle-g3'));
      });
      // The league's own list first, then the teams it has played.
      await waitFor(() =>
        expect(
          within(within(dialog).getByTestId('plan-create-opponent-options-g3'))
            .getAllByRole('button')
            .map((b) => b.textContent),
        ).toEqual(['Ilves', 'KuPS', 'X']),
      );
      await act(async () => {
        fireEvent.click(within(within(dialog).getByTestId('plan-create-opponent-options-g3')).getByRole('button', { name: 'Ilves' }));
      });
      await act(async () => {
        fireEvent.click(within(dialog).getByRole('button', { name: 'Create 2 matches' }));
      });
      await waitFor(() => expect(mockPersist).toHaveBeenCalledTimes(2));
      expect(mockPersist.mock.calls[1][1]).toMatchObject({ opponentName: 'Ilves', seasonId: 's1', teamId: 'team1' });
    } finally {
      getPlans.mockImplementation(async () => ({ cup: plan }));
      getPlan.mockImplementation(async () => plan);
    }
  });
});

/**
 * Visual step 11: the sheets are the shared BottomSheet now, and the planner still owns the
 * phone's back and Escape over a plan: each closes the sheet alone, never the plan under it.
 * @critical
 */
describe('planner: back and Escape over a sheet', () => {
  let h: AndroidBackHistory;
  beforeEach(async () => {
    h = new AndroidBackHistory().install();
    // The tests above close planners against jsdom's own history: let their late popstate land first.
    await h.settle();
    __resetModalHardwareBackForTests();
  });
  afterEach(() => {
    cleanup();
    h.uninstall();
    __resetModalHardwareBackForTests();
  });

  const escape = async () => {
    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
  };

  it.each(['back', 'Escape'] as const)('"Create matches": %s closes the sheet and leaves the plan open', async (way) => {
    const onClose = jest.fn();
    await openPlanSettings({ onClose, onCreateGame: jest.fn() });
    fireEvent.click(screen.getByRole('tab', { name: 'Games' }));
    const opener = await screen.findByTestId('planner-footer-create');
    opener.focus();
    await h.tap(opener);
    expect(screen.getByRole('dialog', { name: 'Create matches' })).toHaveFocus();
    await (way === 'back' ? h.userBack() : escape());
    expect(screen.queryByRole('dialog', { name: 'Create matches' })).not.toBeInTheDocument();
    expect(screen.getByTestId('planner-footer-create')).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
    expect(h.exited).toBe(false);
  });

  /**
   * The sheet is the only place that says what was made and what failed, so it
   * stays until the creation is over - and then never holds the coach.
   * @critical
   */
  it.each([
    ['back', 'made'],
    ['Escape', 'made'],
    ['back', 'failed'],
    ['Escape', 'failed'],
  ] as const)('while the matches are being created %s keeps the sheet; matches %s', async (way, outcome) => {
    const onClose = jest.fn();
    const real = mockPersist.getMockImplementation()!;
    let finish: () => void = () => {};
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    mockPersist.mockImplementation(async (...args: unknown[]) => {
      await gate;
      return outcome === 'made' ? real(...args) : null;
    });
    await openPlanSettings({ onClose, onCreateGame: jest.fn() });
    fireEvent.click(screen.getByRole('tab', { name: 'Games' }));
    await h.tap(await screen.findByTestId('planner-footer-create'));
    const sheet = () => screen.queryByRole('dialog', { name: 'Create matches' });
    await h.tap(within(sheet()!).getByTestId('plan-create-toggle-g3'));
    fireEvent.change(within(sheet()!).getAllByLabelText('Opponent')[1], { target: { value: 'PK-35' } });
    await h.tap(within(sheet()!).getByRole('button', { name: 'Create 2 matches' }));
    expect(within(sheet()!).getByRole('button', { name: 'Creating…' })).toBeDisabled();

    const leave = () => (way === 'back' ? h.userBack() : escape());
    for (let i = 0; i < 3; i += 1) await leave();
    expect(sheet()).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(h.exited).toBe(false);

    await act(async () => finish());
    if (outcome === 'failed') {
      await waitFor(() => expect(within(sheet()!).getByRole('alert')).toHaveTextContent('could not be created'));
      await h.settle();
      await leave();
      await h.settle();
    } else {
      await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('2 matches created.', 'success'));
      await h.settle();
    }
    expect(sheet()).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Games' })).toBeInTheDocument();
    // The steps under the sheet are as they were: the plan, then the planner's own way out.
    await h.userBack();
    expect(screen.queryByRole('tab', { name: 'Games' })).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await h.userBack();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(h.exited).toBe(false);
  });
});
