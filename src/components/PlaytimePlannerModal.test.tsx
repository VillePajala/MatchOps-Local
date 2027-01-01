import React from 'react';
import '@testing-library/jest-dom';
import { render, screen, waitFor, fireEvent, act, cleanup, within } from '@testing-library/react';
import PlaytimePlannerModal from './PlaytimePlannerModal';
import { __resetModalHardwareBackForTests } from '@/hooks/useModalHardwareBack';
import type { Player } from '@/types';

// Interpolating t mock: resolves the default string and substitutes {{vars}}
// from the options object, so interpolated strings get real coverage.
const interpolate = (template: string, options?: Record<string, unknown>): string =>
  options
    ? template.replace(/\{\{(\w+)\}\}/g, (_m, k) =>
        options[k] !== undefined ? String(options[k]) : `{{${k}}}`,
      )
    : template;

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, defaultValueOrOptions?: string | Record<string, unknown>, maybeOptions?: Record<string, unknown>) => {
      if (typeof defaultValueOrOptions === 'string') {
        return interpolate(defaultValueOrOptions, maybeOptions);
      }
      const dv = defaultValueOrOptions?.defaultValue;
      return typeof dv === 'string' ? interpolate(dv, defaultValueOrOptions) : '';
    },
    i18n: { language: 'en', changeLanguage: jest.fn() },
  }),
}));

jest.mock('@/contexts/AuthProvider', () => ({
  useAuth: () => ({ user: null }),
}));

const mockShowToast = jest.fn();
const mockDismissToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({
  useToast: () => ({ showToast: mockShowToast, dismissToast: mockDismissToast }),
}));

// The planner reads saved games to count/bulk-update plan-linked games (Phase 3.4).
const mockGetSavedGames = jest.fn((..._args: unknown[]) => Promise.resolve<Record<string, unknown>>({}));
const mockSaveGameUtil = jest.fn(async (_id: string, g: unknown) => g);
jest.mock('@/utils/savedGames', () => ({
  getSavedGames: (...args: unknown[]) => mockGetSavedGames(...args),
  saveGame: (...args: unknown[]) => mockSaveGameUtil(...(args as [string, unknown])),
}));

// The planner invalidates the saved-games query cache after a bulk re-apply.
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));

// Bulk re-apply stores the recomputed planned subs per game.
jest.mock('@/utils/playtimePlanner/gameSubs', () => ({
  setGameSubs: jest.fn(async () => true),
  getGameSubs: jest.fn(async () => []),
}));

// Linked games are found via the local plan-link store (not the game blob).
const mockGetAllPlanLinks = jest.fn(async (): Promise<Record<string, { planId: string; planGameId: string }>> => ({}));
jest.mock('@/utils/playtimePlanner/planLinks', () => ({
  getAllPlanLinks: () => mockGetAllPlanLinks(),
  deletePlanLinksForPlan: jest.fn(async () => true),
}));

const roster: Player[] = [
  { id: 'p1', name: 'Alex', isGoalie: false, receivedFairPlayCard: false, jerseyNumber: '1' },
  { id: 'p2', name: 'Sam', isGoalie: false, receivedFairPlayCard: false, jerseyNumber: '2' },
];

jest.mock('@/utils/masterRosterManager', () => ({
  getMasterRoster: jest.fn(async () => roster),
}));

const mockGetTeams = jest.fn();
const mockGetTeamRoster = jest.fn();
const mockGetSeasons = jest.fn();
const mockGetTournaments = jest.fn();
jest.mock('@/utils/teams', () => ({
  getTeams: (...a: unknown[]) => mockGetTeams(...a),
  getTeamRoster: (...a: unknown[]) => mockGetTeamRoster(...a),
  // Pure formatter - use the real one so option labels are tested for real.
  getTeamDisplayName: jest.requireActual('@/utils/teams').getTeamDisplayName,
  sortTeamsByName: jest.requireActual('@/utils/teams').sortTeamsByName,
}));
jest.mock('@/utils/seasons', () => ({ getSeasons: (...a: unknown[]) => mockGetSeasons(...a) }));
jest.mock('@/utils/tournaments', () => ({ getTournaments: (...a: unknown[]) => mockGetTournaments(...a) }));

// Fully mock storage to decouple the modal from the IndexedDB layer. The real
// createPlan is covered in storage.test.ts; here we only need its shape.
const mockGetPlans = jest.fn();
const mockGetPlan = jest.fn();
const mockSavePlan = jest.fn();
const mockDeletePlan = jest.fn();
const mockImportPlan = jest.fn();
jest.mock('@/utils/playtimePlanner/storage', () => ({
  getPlans: (...a: unknown[]) => mockGetPlans(...a),
  getPlan: (...a: unknown[]) => mockGetPlan(...a),
  savePlan: (...a: unknown[]) => mockSavePlan(...a),
  deletePlan: (...a: unknown[]) => mockDeletePlan(...a),
  importPlan: (...a: unknown[]) => mockImportPlan(...a),
  serializePlan: (plan: unknown) => JSON.stringify(plan),
  duplicatePlan: (plan: { name: string }) => ({ ...plan, id: 'dup-1', name: `${plan.name} (copy)` }),
  createPlan: (opts: {
    name: string;
    players: { id: string; name: string }[];
    gameCount: number;
    formationId: string;
    numberOfPeriods: number;
    periodMinutes: number;
    teamId?: string;
    competition?: unknown;
  }) => ({
    id: 'plan-1',
    name: opts.name,
    version: 1,
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
    players: opts.players,
    ...(opts.teamId ? { teamId: opts.teamId } : {}),
    ...(opts.competition ? { competition: opts.competition } : {}),
    games: Array.from({ length: Math.max(1, opts.gameCount) }, (_, i) => ({
      id: `g${i}`,
      label: `Game ${i + 1}`,
      formationId: opts.formationId,
      numberOfPeriods: opts.numberOfPeriods,
      periodMinutes: opts.periodMinutes,
      included: true,
      startingSlots: [],
      subs: [],
    })),
  }),
}));

jest.mock('@/utils/logger', () => {
  const mockLogger = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() };
  return { __esModule: true, default: mockLogger, createLogger: () => mockLogger };
});

beforeEach(() => {
  jest.clearAllMocks();
  mockSaveGameUtil.mockImplementation(async (_id: string, g: unknown) => g);
  // The planner persists the open plan id per session (resume-from-background);
  // stale keys must not leak a previous test's plan into the next render.
  sessionStorage.clear();
  mockGetPlans.mockResolvedValue({});
  // Mirror real storage: getPlan reads the same collection getPlans serves, so
  // opening a plan from the manager resolves without per-test wiring.
  mockGetPlan.mockImplementation(async (id: string) => {
    const all = (await mockGetPlans()) as Record<string, unknown>;
    return (all?.[id] as never) ?? null;
  });
  mockSavePlan.mockImplementation(async (plan) => plan);
  mockDeletePlan.mockResolvedValue(true);
  mockImportPlan.mockResolvedValue(null);
  mockGetTeams.mockResolvedValue([]);
  mockGetTeamRoster.mockResolvedValue([]);
  mockGetSeasons.mockResolvedValue([]);
  mockGetTournaments.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
});

// The planner now opens on the plan MANAGER; tests that work inside a plan
// enter it by tapping its row first.
const openPlanTab = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
  });
};

const openPlanMenu = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Plan actions' }));
  });
};

const enterPlan = async (name: string | RegExp = /Saved Cup/) => {
  const pattern = typeof name === 'string' ? new RegExp(name) : name;
  // Each manager row has TWO buttons matching the plan name: the open button
  // (name from content, no aria-label) and the trash icon (aria-label
  // "Delete: <name>"). Pick the open one.
  const row = (await screen.findAllByRole('button', { name: pattern })).find(
    (b) => !b.getAttribute('aria-label'),
  )!;
  await act(async () => {
    fireEvent.click(row);
  });
};

// Stepping back to the manager is now hardware-back only (the on-screen Back
// button was removed in the chrome sweep). Flush the sentinel re-arm macrotask.
const hardwareBack = async () => {
  await act(async () => {
    window.dispatchEvent(new PopStateEvent('popstate'));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
};

describe('PlaytimePlannerModal', () => {
  // Deep-review F1: the planner registers on the hardware-back stack now;
  // jsdom's REAL history.back() fires an ASYNC popstate that races the next
  // test (same guard as ClubModalsHost.test / ModalManager.test).
  let hwBackSpy: jest.SpyInstance;
  beforeEach(() => {
    __resetModalHardwareBackForTests();
    hwBackSpy = jest.spyOn(window.history, 'back').mockImplementation(() => {});
  });
  afterEach(() => {
    hwBackSpy.mockRestore();
  });

  /** @edge-case a failed read is not "add players first" */
  it('says the plans could not be loaded instead of asking for players', async () => {
    mockGetPlans.mockRejectedValue(new Error('storage down'));
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    expect(await screen.findByTestId('planner-load-error')).toHaveTextContent('Could not load your plans');
    expect(screen.queryByTestId('planner-no-players')).not.toBeInTheDocument();
  });

  it('renders nothing when closed', () => {
    const { container } = render(<PlaytimePlannerModal isOpen={false} onClose={jest.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the setup form with the roster when there are no plans', async () => {
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByText('Create plan')).toBeInTheDocument());
    expect(screen.getByText('Alex')).toBeInTheDocument();
    expect(screen.getByText('Sam')).toBeInTheDocument();
    // All players selected by default (interpolated count).
    expect(screen.getByText('selected', { exact: false }).parentElement?.textContent).toContain('2 / 2');
  });

  /** Owner's final review 2026-12-30: the setup form and the plan share one scroller, so a new plan opened at the bottom. */
  it('opens a new plan at the top, however far down the setup form was scrolled', async () => {
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByText('Create plan')).toBeInTheDocument());
    screen.getByTestId('planner-scroll').scrollTop = 334;
    await act(async () => {
      fireEvent.click(screen.getByText('Create plan'));
    });
    await waitFor(() => expect(screen.getByLabelText('Game name')).toBeInTheDocument());
    expect(screen.getByTestId('planner-scroll').scrollTop).toBe(0);
  });

  it('creates a plan (3 games, 2 selected players) and moves to the overview', async () => {
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByText('Create plan')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByText('Create plan'));
    });

    await waitFor(() => expect(mockSavePlan).toHaveBeenCalledTimes(1));
    const savedPlan = mockSavePlan.mock.calls[0][0];
    expect(savedPlan.players).toHaveLength(2);
    // No competition: a tournament-day default of three games.
    expect(savedPlan.games).toHaveLength(3);
    expect(savedPlan.competition).toEqual({ kind: 'none' });

    // The created plan opens straight onto its Games tab.
    await waitFor(() => expect(screen.getByLabelText('Game name')).toBeInTheDocument());
    await openPlanTab();
    // Named "Plan <date>" without a team or competition, not a generic name.
    expect(screen.getByDisplayValue(/^Plan \S+/)).toBeInTheDocument();
    // Export lives in the plan's ⋮ menu on the Settings tab.
    await openPlanMenu();
    expect(screen.getByText('Export plan to file')).toBeInTheDocument();
  });

  it('a new plan neither shows nor includes archived players', async () => {
    const { getMasterRoster } = jest.requireMock('@/utils/masterRosterManager') as { getMasterRoster: jest.Mock };
    getMasterRoster.mockResolvedValueOnce([...roster, { id: 'p9', name: 'Left Club', isGoalie: false, archived: true }]);
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByText('Create plan')).toBeInTheDocument());
    expect(screen.queryByText('Left Club')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByText('Create plan'));
    });
    await waitFor(() => expect(mockSavePlan).toHaveBeenCalledTimes(1));
    expect(mockSavePlan.mock.calls[0][0].players.map((p: { id: string }) => p.id)).toEqual(['p1', 'p2']);
  });

  it('disables create when no players are selected', async () => {
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByText('Create plan')).toBeInTheDocument());

    fireEvent.click(screen.getByLabelText('Select All'));
    await waitFor(() =>
      expect(screen.getByText('Create plan').closest('button')).toBeDisabled(),
    );
  });

  const existingPlan = {
    id: 'existing',
    name: 'Saved Cup',
    version: 1,
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
    players: [{ id: 'p1', name: 'Alex' }],
    games: [
      {
        id: 'g1',
        label: 'Game 1',
        formationId: '8v8-2-1-2-1-1',
        numberOfPeriods: 2,
        periodMinutes: 12,
        included: true,
        startingSlots: [] as unknown[],
        subs: [] as unknown[],
      },
    ],
  };

  it('resumes straight into the open plan after a background remount', async () => {
    // GameContainer restores the modal itself; the session key restores WHICH
    // plan was open, skipping the manager.
    sessionStorage.setItem('matchops_planner_active_plan', 'existing');
    mockGetPlans.mockResolvedValue({ existing: existingPlan });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    // Lands on the Games tab of the remembered plan - no manager row tap.
    await screen.findByLabelText('Game name');
    expect(screen.getByRole('tab', { name: 'Games' })).toHaveAttribute('aria-selected', 'true');
    // Hardware back to the manager clears the resume key.
    await hardwareBack();
    expect(sessionStorage.getItem('matchops_planner_active_plan')).toBeNull();
  });

  /**
   * @critical - the match-side "this game's plan" link. It shipped landing on
   * the Settings tab (the plan's ROSTER), which is not a game at all, so the
   * one thing the coach asked to see was the one thing not shown.
   */
  describe('arriving from a match via initialTarget', () => {
    const twoGamePlan = {
      ...existingPlan,
      games: [
        existingPlan.games[0],
        { ...existingPlan.games[0], id: 'g2', label: 'Game 2' },
      ],
    };

    it('opens the Games tab on the requested game', async () => {
      mockGetPlans.mockResolvedValue({ existing: twoGamePlan });
      render(
        <PlaytimePlannerModal
          isOpen
          onClose={jest.fn()}
          initialTarget={{ planId: 'existing', planGameId: 'g2' }}
        />,
      );

      const nameInput = await screen.findByLabelText('Game name');
      expect(screen.getByRole('tab', { name: 'Games' })).toHaveAttribute('aria-selected', 'true');
      expect(nameInput).toHaveValue('Game 2');
    });

    /** An explicit request beats wherever the coach happened to be last. */
    it('wins over the session resume', async () => {
      sessionStorage.setItem('matchops_planner_active_plan', 'existing');
      mockGetPlans.mockResolvedValue({ existing: twoGamePlan });
      render(
        <PlaytimePlannerModal
          isOpen
          onClose={jest.fn()}
          initialTarget={{ planId: 'existing', planGameId: 'g2' }}
        />,
      );

      // Resume alone would open the plan on its FIRST game.
      expect(await screen.findByLabelText('Game name')).toHaveValue('Game 2');
    });

    /** A deleted planned game must not strand the coach on the roster tab. */
    it('falls back to the first game when the planned game is gone', async () => {
      mockGetPlans.mockResolvedValue({ existing: twoGamePlan });
      render(
        <PlaytimePlannerModal
          isOpen
          onClose={jest.fn()}
          initialTarget={{ planId: 'existing', planGameId: 'deleted' }}
        />,
      );

      expect(await screen.findByLabelText('Game name')).toHaveValue('Game 1');
      expect(screen.getByRole('tab', { name: 'Games' })).toHaveAttribute('aria-selected', 'true');
    });

    it('reports the target consumed so it is not replayed', async () => {
      const onTargetConsumed = jest.fn();
      mockGetPlans.mockResolvedValue({ existing: twoGamePlan });
      render(
        <PlaytimePlannerModal
          isOpen
          onClose={jest.fn()}
          initialTarget={{ planId: 'existing', planGameId: 'g2' }}
          onTargetConsumed={onTargetConsumed}
        />,
      );

      await screen.findByLabelText('Game name');
      expect(onTargetConsumed).toHaveBeenCalled();
    });
  });

  it('a background-resume remount still loads team data for the Settings tab', async () => {
    // The resume path used to early-return out of the load effect BEFORE the
    // team/season/tournament block, leaving those selectors empty for the rest
    // of the modal instance after every background -> foreground remount.
    sessionStorage.setItem('matchops_planner_active_plan', 'existing');
    mockGetPlans.mockResolvedValue({ existing: existingPlan });
    mockGetTeams.mockResolvedValue([{ id: 't1', name: 'U10' }]);
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await screen.findByLabelText('Game name'); // resumed straight into the plan

    await openPlanTab();
    // The selector sits inside the collapsed "Games & format" fold-out.
    await act(async () => {
      fireEvent.click(screen.getByText('Games & format'));
    });
    // The team selector renders only when teams actually loaded.
    const teamSelect = await screen.findByLabelText('Team (optional)');
    expect(teamSelect).toContainHTML('U10');
  });

  describe('Escape ladder', () => {
    /** Visual step 11: the sub sheet is the shared BottomSheet; the planner still owns both ways out of it. @critical */
    it.each(['back', 'Escape'] as const)('over the sub sheet, %s closes the sheet and leaves the plan open', async (way) => {
      const onClose = jest.fn();
      mockGetPlans.mockResolvedValue({ existing: existingPlan });
      render(<PlaytimePlannerModal isOpen onClose={onClose} />);
      await enterPlan();
      await screen.findByLabelText('Game name');
      fireEvent.click(screen.getByLabelText('GK: empty'));
      fireEvent.click(screen.getAllByRole('button', { name: /^Alex/ }).find((b) => b.className.includes('rounded-full'))!);
      fireEvent.click(screen.getByLabelText('GK: Alex'));
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Sub…' }));
      });
      expect(screen.getByRole('dialog', { name: /Substitution · GK/ })).toHaveFocus();
      if (way === 'back') await hardwareBack();
      else await act(async () => void fireEvent.keyDown(document, { key: 'Escape' }));
      expect(screen.queryByRole('dialog', { name: /Substitution · GK/ })).not.toBeInTheDocument();
      expect(screen.getByLabelText('Game name')).toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('steps back one level: games tab -> manager -> close', async () => {
      const onClose = jest.fn();
      mockGetPlans.mockResolvedValue({ existing: existingPlan });
      render(<PlaytimePlannerModal isOpen onClose={onClose} />);
      await enterPlan();
      await screen.findByLabelText('Game name');

      // From a plan tab: Escape returns to the manager, not out of the modal.
      await act(async () => {
        fireEvent.keyDown(document, { key: 'Escape' });
      });
      expect(onClose).not.toHaveBeenCalled();
      expect((await screen.findAllByRole('button', { name: /Saved Cup/ })).length).toBeGreaterThan(0);

      // From the manager: Escape closes.
      await act(async () => {
        fireEvent.keyDown(document, { key: 'Escape' });
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    /**
     * Onboarding v3: opened as a layer over one plan (the compact plan
     * screen's "Tarkempi muokkaus"), Escape/back closes straight back to the
     * caller - and the caller hears about the plan it was showing.
     */
    it('as a single-plan layer, closes from the plan and reports the open plan', async () => {
      const onClose = jest.fn();
      const onActivePlanChange = jest.fn();
      mockGetPlans.mockResolvedValue({ existing: existingPlan });
      render(
        <PlaytimePlannerModal
          isOpen
          onClose={onClose}
          initialTarget={{ planId: 'existing', planGameId: existingPlan.games[0].id }}
          singlePlanLayer
          onActivePlanChange={onActivePlanChange}
        />,
      );
      await screen.findByLabelText('Game name');
      expect(onActivePlanChange).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'existing' }));

      await act(async () => {
        fireEvent.keyDown(document, { key: 'Escape' });
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    /**
     * Onboarding v3: on phones the X is hidden (hardware back is the norm), but
     * the layer a new coach was sent into from the plan screen must still have a
     * visible way back.
     * @critical
     */
    it('as a single-plan layer with the X hidden, shows a Back that returns to the caller', async () => {
      const original = window.matchMedia;
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: () => ({ matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn() }),
      });
      try {
        const onClose = jest.fn();
        mockGetPlans.mockResolvedValue({ existing: existingPlan });
        render(
          <PlaytimePlannerModal
            isOpen
            onClose={onClose}
            initialTarget={{ planId: 'existing', planGameId: existingPlan.games[0].id }}
            singlePlanLayer
          />,
        );
        await screen.findByLabelText('Game name');
        expect(screen.getByTestId('planner-layer-back')).toHaveTextContent('Back');

        await act(async () => {
          fireEvent.click(screen.getByTestId('planner-layer-back'));
        });
        expect(onClose).toHaveBeenCalledTimes(1);
      } finally {
        Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: original });
      }
    });

    /** @critical the plan's tabs have no Close at the bottom: the X must be there on a touch phone too */
    it('without the layer, an open plan shows its X on every tab even where other popups hide it', async () => {
      const original = window.matchMedia;
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: () => ({ matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn() }),
      });
      try {
        mockGetPlans.mockResolvedValue({ existing: existingPlan });
        render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
        await enterPlan();
        await screen.findByLabelText('Game name');
        expect(screen.queryByTestId('planner-layer-back')).not.toBeInTheDocument();
        for (const tab of ['Games', 'Balance', 'Settings']) {
          await act(async () => {
            fireEvent.click(screen.getByRole('tab', { name: tab }));
          });
          const close = screen.getByRole('button', { name: 'Close' });
          expect(close).toHaveClass('flex');
          expect(close).not.toHaveClass('hidden');
        }
      } finally {
        Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: original });
      }
    });

    it('only blurs a focused input - never navigates mid-edit', async () => {
      const onClose = jest.fn();
      mockGetPlans.mockResolvedValue({ existing: existingPlan });
      render(<PlaytimePlannerModal isOpen onClose={onClose} />);
      await enterPlan();
      const nameInput = await screen.findByLabelText('Game name');
      nameInput.focus();
      expect(document.activeElement).toBe(nameInput);

      await act(async () => {
        fireEvent.keyDown(document, { key: 'Escape' });
      });
      // Field dismissed, still on the games tab, modal open.
      expect(document.activeElement).not.toBe(nameInput);
      expect(screen.getByLabelText('Game name')).toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
    });
  });

  it('explicit Close from an open plan clears the resume key', async () => {
    // The key exists so BACKGROUNDING resumes the workspace; a deliberate
    // Close must not make the next open jump back into the plan.
    const onClose = jest.fn();
    mockGetPlans.mockResolvedValue({ existing: existingPlan });
    render(<PlaytimePlannerModal isOpen onClose={onClose} />);
    await enterPlan();
    await screen.findByLabelText('Game name');
    expect(sessionStorage.getItem('matchops_planner_active_plan')).toBe('existing');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem('matchops_planner_active_plan')).toBeNull();
  });

  it('opens on the plan manager and enters a plan on tap', async () => {
    mockGetPlans.mockResolvedValue({ existing: existingPlan });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    // Manager first: the plan is a row with its meta, not an open workspace.
    const row = (await screen.findAllByRole('button', { name: /Saved Cup/ })).find(
      (b) => !b.getAttribute('aria-label'),
    )!;
    expect(row).toHaveTextContent('1 games · 1 players');
    expect(screen.queryByDisplayValue('Saved Cup')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(row);
    });
    // Inside: the Games tab with the editable game-name header and the tabs.
    expect(screen.getByLabelText('Game name')).toHaveValue('Game 1');
    expect(screen.getByRole('tab', { name: 'Settings' })).toBeInTheDocument();
    // Hardware back returns to the manager.
    await hardwareBack();
    expect(screen.getAllByRole('button', { name: /Saved Cup/ }).length).toBeGreaterThan(0);
  });

  /** Robot coach "returning": every row read "Our team –..." @critical */
  it('the list names the opponent and the day, and marks a copy', async () => {
    const auto = { ...existingPlan, name: 'Our Team – Lake Rovers', games: [{ ...existingPlan.games[0], label: 'Lake Rovers' }] };
    mockGetPlans.mockResolvedValue({ existing: auto, copy: { ...auto, id: 'copy', name: 'Our Team – Lake Rovers (copy)' } });
    mockGetTeams.mockResolvedValue([{ id: 't1', name: 'Our Team' }]);
    mockGetAllPlanLinks.mockResolvedValueOnce({ game_1: { planId: 'existing', planGameId: 'g1' } });
    mockGetSavedGames.mockResolvedValueOnce({ game_1: { teamName: 'Our Team', opponentName: 'Lake Rovers', gameDate: '2027-01-09' } } as never);
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    const rows = () => screen.getAllByRole('button', { name: /Lake Rovers/ }).filter((b) => !b.getAttribute('aria-label'));
    await waitFor(() => expect(rows()[0]).toHaveTextContent(/^Lake Rovers.*9/));
    expect(rows()[1]).toHaveTextContent('Lake Rovers(copy) ·');
    expect(screen.queryByText(/Our Team/)).not.toBeInTheDocument();
  });

  it('bulk re-applies the plan to linked unplayed games (Phase 3.4)', async () => {
    const onLinkedGamesUpdated = jest.fn();
    mockGetPlans.mockResolvedValue({ existing: existingPlan });
    // One saved game was created from planned game g1 (link in the link store)
    // and is still unplayed.
    mockGetAllPlanLinks.mockResolvedValue({
      game_1: { planId: 'existing', planGameId: 'g1' },
    });
    mockGetSavedGames.mockResolvedValue({
      game_1: {
        gameStatus: 'notStarted',
        gameEvents: [],
        availablePlayers: [{ id: 'p1', name: 'Alex' }],
        selectedPlayerIds: [],
        playersOnField: [],
      },
    } as never);

    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} onLinkedGamesUpdated={onLinkedGamesUpdated} />);
    await enterPlan();
    await openPlanTab();

    // The "update N games" affordance appears once the linked count resolves.
    const button = await screen.findByText('Update 1 games created from this');
    await act(async () => {
      fireEvent.click(button);
    });

    // Guarded behind the app's ConfirmationModal - nothing runs until confirmed.
    expect(mockShowToast).not.toHaveBeenCalled();
    const confirm = await screen.findByRole('button', { name: 'Update' });
    await act(async () => {
      fireEvent.click(confirm);
    });

    await waitFor(() =>
      expect(mockShowToast).toHaveBeenCalledWith('Updated 1 games from the plan.', 'success'),
    );
    // The host is told which games changed so it can refresh live state.
    expect(onLinkedGamesUpdated).toHaveBeenCalledWith(['game_1']);
  });

  it('bulk re-apply reports PARTIAL success when some writes fail', async () => {
    mockGetPlans.mockResolvedValue({ existing: existingPlan });
    mockGetAllPlanLinks.mockResolvedValue({
      game_1: { planId: 'existing', planGameId: 'g1' },
      game_2: { planId: 'existing', planGameId: 'g1' },
    });
    const unplayed = {
      gameStatus: 'notStarted',
      gameEvents: [],
      availablePlayers: [{ id: 'p1', name: 'Alex' }],
      selectedPlayerIds: [],
      playersOnField: [],
    };
    mockGetSavedGames.mockResolvedValue({ game_1: unplayed, game_2: unplayed } as never);
    // The second game's storage write fails (the seam contract: failures throw).
    mockSaveGameUtil.mockImplementation(async (id: string, g: unknown) => {
      if (id === 'game_2') throw new Error('write failed');
      return g;
    });

    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await openPlanTab();
    await act(async () => {
      fireEvent.click(await screen.findByText('Update 2 games created from this'));
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Update' }));
    });

    // Partial outcome is an ERROR toast naming both counts - never a clean success.
    await waitFor(() =>
      expect(mockShowToast).toHaveBeenCalledWith('Updated 1 games; 1 could not be updated.', 'error'),
    );
  });

  it('bulk re-apply re-adds a plan player missing from a game roster (no "skipped" toast)', async () => {
    mockGetPlans.mockResolvedValue({ existing: existingPlan });
    mockGetAllPlanLinks.mockResolvedValue({
      game_1: { planId: 'existing', planGameId: 'g1' },
    });
    // The game's roster does NOT contain plan player Alex (p1) - roster drift. The
    // re-apply now re-syncs the roster from the plan, so Alex is re-added and placed
    // rather than skipped as "missing".
    mockGetSavedGames.mockResolvedValue({
      game_1: {
        gameStatus: 'notStarted',
        gameEvents: [],
        availablePlayers: [{ id: 'p9', name: 'Visitor' }],
        selectedPlayerIds: [],
        playersOnField: [],
      },
    } as never);
    // Give the plan a lineup so Alex is actually expected somewhere.
    const planWithLineup = {
      ...existingPlan,
      games: [{ ...existingPlan.games[0], startingSlots: [{ slotId: 'gk', playerId: 'p1' }] }],
    };
    mockGetPlans.mockResolvedValue({ existing: planWithLineup });

    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await openPlanTab();
    await act(async () => {
      fireEvent.click(await screen.findByText('Update 1 games created from this'));
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Update' }));
    });

    await waitFor(() =>
      expect(mockShowToast).toHaveBeenCalledWith('Updated 1 games from the plan.', 'success'),
    );
  });

  it('bulk re-apply surfaces a hard failure as the re-apply error toast', async () => {
    mockGetPlans.mockResolvedValue({ existing: existingPlan });
    mockGetAllPlanLinks.mockResolvedValue({
      game_1: { planId: 'existing', planGameId: 'g1' },
    });
    mockGetSavedGames.mockResolvedValue({
      game_1: {
        gameStatus: 'notStarted',
        gameEvents: [],
        availablePlayers: [{ id: 'p1', name: 'Alex' }],
        selectedPlayerIds: [],
        playersOnField: [],
      },
    } as never);

    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await openPlanTab();
    const button = await screen.findByText('Update 1 games created from this');
    // The linked-count refresh also reads saved games - storage goes down only
    // now, so the re-apply itself is what hits the failure.
    mockGetSavedGames.mockRejectedValue(new Error('storage down'));
    await act(async () => {
      fireEvent.click(button);
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Update' }));
    });

    await waitFor(() =>
      expect(mockShowToast).toHaveBeenCalledWith('Could not update the linked games.', 'error'),
    );
  });

  it('autosaves a plan-tab edit (debounced) to the plan name', async () => {
    mockGetPlans.mockResolvedValue({ existing: existingPlan });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await openPlanTab();
    const nameInput = await screen.findByDisplayValue('Saved Cup');

    await act(async () => {
      fireEvent.change(nameInput, { target: { value: 'Renamed Cup' } });
    });

    // Debounced save (600ms) eventually fires with the new name.
    await waitFor(() => expect(mockSavePlan).toHaveBeenCalled(), { timeout: 2000 });
    const lastCall = mockSavePlan.mock.calls[mockSavePlan.mock.calls.length - 1][0];
    expect(lastCall.name).toBe('Renamed Cup');
  });

  it('shows an error toast when create fails to save', async () => {
    mockSavePlan.mockResolvedValue(null); // storage failure
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByText('Create plan')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByText('Create plan'));
    });

    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(expect.any(String), 'error'));
    // Stays on setup (no overview) since the save failed.
    expect(screen.queryByText('Delete')).not.toBeInTheDocument();
  });

  it('edits a lineup end-to-end: assign a player and the placed count updates', async () => {
    mockGetPlans.mockResolvedValue({ existing: existingPlan });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    // 8v8-2-1-2-1-1 => GK + 7 = 8 slots, none placed yet (plan tab shows it).
    await openPlanTab();
    expect(screen.getByText('0/8 placed')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'Games' }));
    });

    // Assign the one roster player (Alex) to the goalkeeper slot.
    await act(async () => {
      fireEvent.click(screen.getByLabelText('GK: empty'));
    });
    await act(async () => {
      // Both the fairness strip and the bench render an "Alex" button; the
      // bench chip is the pill-shaped one (rounded-full).
      fireEvent.click(
        screen
          .getAllByRole('button', { name: /^Alex/ })
          .find((b) => b.className.includes('rounded-full'))!,
      );
    });

    // The plan tab's game row reflects the assignment.
    await openPlanTab();
    await waitFor(() => expect(screen.getByText('1/8 placed')).toBeInTheDocument());
  });

  it('replaces a plan player from the plan tab and re-adds via checkbox (Phase 4)', async () => {
    // Plan holds only Alex; master roster also has Sam -> Sam is the candidate.
    mockGetPlans.mockResolvedValue({ existing: existingPlan });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await openPlanTab();

    // Replace: expand the section; Alex's spots + subs hand over to Sam.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Replace a player/ }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sam' }));
    });
    // Sam is now the plan member; Alex left (checkbox unchecked).
    expect(screen.getByRole('checkbox', { name: 'Sam' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Alex' })).not.toBeChecked();

    // Add: Alex rejoins via the roster checkbox -> no replace-candidates left.
    await act(async () => {
      fireEvent.click(screen.getByRole('checkbox', { name: 'Alex' }));
    });
    expect(screen.getByText('Everyone from your roster is already in this plan.')).toBeInTheDocument();
  });

  it('removes a ZERO-impact player silently via the roster checkboxes', async () => {
    mockGetPlans.mockResolvedValue({ existing: existingPlan });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await openPlanTab();

    // Alex holds no lineup spots -> unchecking removes without a confirm
    // (impacted removals are covered by the impact-confirm test).
    await act(async () => {
      fireEvent.click(screen.getByRole('checkbox', { name: 'Alex' }));
    });
    expect(screen.queryByText('Remove player?')).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Alex' })).not.toBeChecked();
  });

  /** The pitch gets the screen first; a coach who opens the totals finds them open next time. */
  it('starts with the playing-time totals folded and remembers them opened', async () => {
    mockGetPlans.mockResolvedValue({ existing: existingPlan });
    const first = render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    const toggle = await screen.findByRole('button', { name: 'Playing-time totals' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('group', { name: 'Playing-time totals' })).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(toggle);
    });
    expect(screen.getByRole('group', { name: 'Playing-time totals' })).toBeInTheDocument();
    first.unmount();

    sessionStorage.removeItem('matchops_planner_active_plan');
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    expect(await screen.findByRole('group', { name: 'Playing-time totals' })).toBeInTheDocument();
  });

  it('swiping ON the fairness strip does NOT flip the game (touch isolation)', async () => {
    const twoGamePlan = {
      ...existingPlan,
      games: [existingPlan.games[0], { ...existingPlan.games[0], id: 'g2', label: 'Game 2' }],
    };
    mockGetPlans.mockResolvedValue({ existing: twoGamePlan });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Playing-time totals' }));
    });
    await screen.findByLabelText('Game name');

    // A horizontal swipe starting on a strip cell must stay in the strip.
    const stripCell = screen
      .getAllByRole('button', { name: /Alex/ })
      .find((b) => b.getAttribute('title') === 'Alex')!;
    await act(async () => {
      fireEvent.touchStart(stripCell, { touches: [{ clientX: 300, clientY: 100 }] });
      fireEvent.touchEnd(stripCell, { changedTouches: [{ clientX: 100, clientY: 100 }] });
    });
    expect(screen.getByDisplayValue('Game 1')).toBeInTheDocument();
  });

  /** The side-by-side view and its button were removed (owner 2026-12-31). */
  it('shows one game at a time, and the game row holds nothing but the games', async () => {
    const twoGamePlan = {
      ...existingPlan,
      games: [existingPlan.games[0], { ...existingPlan.games[0], id: 'g2', label: 'Game 2' }],
    };
    mockGetPlans.mockResolvedValue({ existing: twoGamePlan });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    expect(await screen.findByLabelText('Game name')).toHaveValue('Game 1');
    expect(screen.queryByRole('button', { name: 'Side by side' })).not.toBeInTheDocument();
    expect(screen.getAllByTestId('planner-fill-button')).toHaveLength(1);

    await act(async () => {
      fireEvent.click(screen.getByTitle('Game 2'));
    });
    expect(screen.getByLabelText('Game name')).toHaveValue('Game 2');
  });

  it('suggests fair lineups behind a confirm', async () => {
    // Plan has one game with an empty lineup; the generator fills it.
    mockGetPlans.mockResolvedValue({ existing: existingPlan });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await openPlanTab();
    await screen.findByDisplayValue('Saved Cup');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Suggest lineups' }));
    });
    // Nothing changes until confirmed.
    expect(screen.getByText(/0\/\d+ placed/)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Suggest' }));
    });
    // 8v8 formation, but only 1 roster player -> exactly 1 placed.
    await waitFor(() => expect(screen.getByText(/1\/\d+ placed/)).toBeInTheDocument());
    expect(mockShowToast).toHaveBeenCalledWith(
      'Lineups and substitutions are ready. See the minutes on the Balance tab.',
      'success',
      expect.objectContaining({ action: expect.objectContaining({ label: 'Undo' }) }),
    );
  });

  // NOTE: the undo/redo buttons were removed from the planner (owner: not
  // needed, and the chrome row was reclaimed). The former undo/redo coverage
  // (edit revert/redo, keystroke coalescing, cross-plan isolation) was deleted
  // with the feature.

  it('swiping ON the game-tab strip does not ALSO flip via the swipe handler', async () => {
    const threeGamePlan = {
      ...existingPlan,
      games: [
        existingPlan.games[0],
        { ...existingPlan.games[0], id: 'g2', label: 'Game 2' },
        { ...existingPlan.games[0], id: 'g3', label: 'Game 3' },
      ],
    };
    mockGetPlans.mockResolvedValue({ existing: threeGamePlan });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await screen.findByLabelText('Game name');

    // A drag that starts on the tab strip stays in the strip (it scrolls it,
    // never triggers the lineup's game-flip).
    const tabs = screen.getByRole('navigation', { name: 'Switch game' });
    await act(async () => {
      fireEvent.touchStart(tabs, { touches: [{ clientX: 300, clientY: 100 }] });
      fireEvent.touchEnd(tabs, { changedTouches: [{ clientX: 100, clientY: 100 }] });
    });
    expect(screen.getByDisplayValue('Game 1')).toBeInTheDocument();
  });

  it('overview roster checkboxes add instantly and route impacted removals through the confirm', async () => {
    const planWithLineup = {
      ...existingPlan,
      games: [{ ...existingPlan.games[0], startingSlots: [{ slotId: 'gk', playerId: 'p1' }] }],
    };
    mockGetPlans.mockResolvedValue({ existing: planWithLineup });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await openPlanTab();

    // Sam (master roster, not in the plan) joins with one tap - no confirm.
    await act(async () => {
      fireEvent.click(screen.getByRole('checkbox', { name: 'Sam' }));
    });
    expect(screen.getByRole('checkbox', { name: 'Sam' })).toBeChecked();

    // Alex holds a lineup spot - unchecking names the damage before it happens.
    await act(async () => {
      fireEvent.click(screen.getByRole('checkbox', { name: 'Alex' }));
    });
    expect(screen.getByText('Remove player?')).toBeInTheDocument();
    expect(screen.getByText(/starting spots: 1, planned subs: 0/)).toBeInTheDocument();
    const removeButtons = screen.getAllByRole('button', { name: 'Remove' });
    await act(async () => {
      fireEvent.click(removeButtons[removeButtons.length - 1]);
    });
    expect(screen.getByRole('checkbox', { name: 'Alex' })).not.toBeChecked();
  });

  it('toggles a game in/out of totals via the tab include dot', async () => {
    const twoGamePlan = {
      ...existingPlan,
      games: [existingPlan.games[0], { ...existingPlan.games[0], id: 'g2', label: 'Game 2' }],
    };
    mockGetPlans.mockResolvedValue({ existing: twoGamePlan });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await screen.findByLabelText('Game name');

    // The dot is the ONLY inclusion toggle (the overview checkbox is gone).
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: 'Counted in totals - tap to exclude: Game 2' }),
      );
    });
    expect(
      screen.getByRole('button', { name: 'Excluded from totals - tap to include: Game 2' }),
    ).toBeInTheDocument();

    // The plan tab mirrors the exclusion on the game row.
    await openPlanTab();
    expect(screen.getByText(/Not counted/)).toBeInTheDocument();
  });

  it('a horizontal swipe on the lineup flips to the next game', async () => {
    const twoGamePlan = {
      ...existingPlan,
      games: [existingPlan.games[0], { ...existingPlan.games[0], id: 'g2', label: 'Game 2' }],
    };
    mockGetPlans.mockResolvedValue({ existing: twoGamePlan });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await screen.findByLabelText('Game name');
    expect(screen.getByDisplayValue('Game 1')).toBeInTheDocument();

    const area = screen.getByTestId('lineup-swipe-area');
    await act(async () => {
      fireEvent.touchStart(area, { touches: [{ clientX: 300, clientY: 200 }] });
      fireEvent.touchEnd(area, { changedTouches: [{ clientX: 120, clientY: 210 }] });
    });
    expect(screen.getByDisplayValue('Game 2')).toBeInTheDocument();

    // Swiping right at the LAST game clamps (no wrap) - stays on Game 2... swipe
    // right goes BACK to Game 1.
    await act(async () => {
      fireEvent.touchStart(area, { touches: [{ clientX: 120, clientY: 200 }] });
      fireEvent.touchEnd(area, { changedTouches: [{ clientX: 300, clientY: 210 }] });
    });
    expect(screen.getByDisplayValue('Game 1')).toBeInTheDocument();
  });

  it('switches between games with one tap via the lineup game tabs', async () => {
    // Two-game plan: the tab strip renders (hidden for single-game plans) and
    // jumping Game 1 -> Game 2 is a single tap, no round trip via the overview.
    const twoGamePlan = {
      ...existingPlan,
      games: [
        existingPlan.games[0],
        { ...existingPlan.games[0], id: 'g2', label: 'Game 2' },
      ],
    };
    mockGetPlans.mockResolvedValue({ existing: twoGamePlan });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await screen.findByLabelText('Game name');
    expect(screen.getByDisplayValue('Game 1')).toBeInTheDocument();

    // Ribbon tabs carry the game name (the opponent) only.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Game 2/ }));
    });
    expect(screen.getByDisplayValue('Game 2')).toBeInTheDocument();
    // Current tab is marked for assistive tech.
    expect(screen.getByRole('button', { name: /^Game 2/ })).toHaveAttribute('aria-current', 'true');
  });

  it('marks a placed player absent: slot clears, bench hides them, toggle restores', async () => {
    const planWithLineup = {
      ...existingPlan,
      players: [{ id: 'p1', name: 'Alex' }, { id: 'p2', name: 'Sam' }],
      games: [{ ...existingPlan.games[0], startingSlots: [{ slotId: 'gk', playerId: 'p1' }] }],
    };
    mockGetPlans.mockResolvedValue({ existing: planWithLineup });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await screen.findByLabelText('GK: Alex');

    // Open the availability fold-out and mark the PLACED starter absent.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Absent from this game/ }));
    });
    const group = screen.getByRole('group', { name: 'Absent from this game' });
    await act(async () => {
      fireEvent.click(within(group).getByRole('button', { name: 'Alex' }));
    });

    // The goalkeeper slot is empty again and Alex is NOT offered on the bench.
    expect(screen.getByLabelText('GK: empty')).toBeInTheDocument();
    expect(within(group).getByRole('button', { name: 'Alex' })).toHaveAttribute('aria-pressed', 'true');

    // Toggle back: Alex returns as a bench candidate (disc outside the group).
    await act(async () => {
      fireEvent.click(within(group).getByRole('button', { name: 'Alex' }));
    });
    const alexButtons = screen.getAllByRole('button', { name: /^Alex/ });
    expect(alexButtons.some((b) => !group.contains(b))).toBe(true);
  });

  it('renames a game by editing the header title in the game view', async () => {
    const twoGamePlan = {
      ...existingPlan,
      games: [existingPlan.games[0], { ...existingPlan.games[0], id: 'g2', label: 'Game 2' }],
    };
    mockGetPlans.mockResolvedValue({ existing: twoGamePlan });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await screen.findByLabelText('Game name');

    // The header IS the game name - tap-editable, no separate row.
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Game name'), { target: { value: 'Final' } });
    });
    // The ribbon tab picks up the new name; switching games swaps the header.
    // Tabs show the game's name only (no "G1" prefix).
    expect(screen.getByRole('button', { name: /^Final/ })).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Game 2/ }));
    });
    expect(screen.getByDisplayValue('Game 2')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Final')).not.toBeInTheDocument();
  });

  it('adds and removes substitutions from the lineup view, announcing EVERY change (repeats included)', async () => {
    mockGetPlans.mockResolvedValue({
      existing: {
        ...existingPlan,
        players: [{ id: 'p1', name: 'Alex' }, { id: 'p2', name: 'Sam' }, { id: 'p3', name: 'Jo' }],
      },
    });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await screen.findByLabelText('Game name');
    const announcement = () => document.querySelector('[data-announcement-nonce]');

    // Place Alex as goalkeeper so there is a starter to sub off.
    await act(async () => {
      fireEvent.click(screen.getByLabelText('GK: empty'));
    });
    await act(async () => {
      // Both the fairness strip and the bench render an "Alex" button; the
      // bench chip is the pill-shaped one (rounded-full).
      fireEvent.click(
        screen
          .getAllByRole('button', { name: /^Alex/ })
          .find((b) => b.className.includes('rounded-full'))!,
      );
    });

    // Select the GK slot, open the sub sheet, tap Sam -> first sub.
    await act(async () => {
      fireEvent.click(screen.getByLabelText('GK: Alex'));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sub…' }));
    });
    expect(screen.getByRole('dialog', { name: 'Substitution · GK (Alex)' })).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(within(screen.getByRole('dialog', { name: 'Substitution · GK (Alex)' })).getByRole('button', { name: /Sam/ }));
    });
    await waitFor(() => expect(screen.getByText(/Sam in for Alex \(GK\)/)).toBeInTheDocument());
    expect(announcement()).toHaveTextContent('Substitution added');
    expect(announcement()).toHaveAttribute('data-announcement-nonce', '1');

    // Second sub onto the same slot (Jo) at a LATER minute - the stacked-pill
    // flow (half-time is Sam's, so the sheet opens 5' later; +5 on top). The
    // saved sheet let go of the position, so it is picked again.
    expect(screen.queryByRole('button', { name: 'Sub…' })).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByLabelText('GK: Alex'));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sub…' }));
    });
    await act(async () => {
      fireEvent.click(within(screen.getByRole('dialog', { name: /Substitution · GK/ })).getByRole('button', { name: '+5' }));
    });
    await act(async () => {
      fireEvent.click(within(screen.getByRole('dialog', { name: /Substitution · GK/ })).getByRole('button', { name: /Jo/ }));
    });
    expect(announcement()).toHaveAttribute('data-announcement-nonce', '2');

    // Remove BOTH from their own edit sheets. Each says so in a toast (a live
    // region of its own) that carries the undo.
    for (const name of [/12' Sam in for/, /22' Jo in for/]) {
      mockShowToast.mockClear();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name }));
      });
      const sheet = screen.getByRole('dialog', { name: 'Edit sub · GK' });
      await act(async () => {
        fireEvent.click(within(sheet).getByRole('button', { name: 'Remove sub' }));
      });
      expect(mockShowToast).toHaveBeenCalledWith(
        'Substitution removed',
        'success',
        expect.objectContaining({ action: expect.objectContaining({ label: 'Undo' }) }),
      );
    }
    expect(screen.getByText('No substitutions yet.')).toBeInTheDocument();
  });

  /** The planner's edit sheet and the undo toasts, end to end in the plan. @critical */
  describe('editing a planned change, and undo', () => {
    const gameOne = {
      ...existingPlan.games[0],
      startingSlots: [{ slotId: 'gk', playerId: 'p1' }],
      subs: [
        { id: 'x1', slotId: 'gk', timeSeconds: 12 * 60, inPlayerId: 'p2' },
        { id: 'x2', slotId: 'gk', timeSeconds: 18 * 60, inPlayerId: 'p1' },
      ],
    };
    const plan = {
      ...existingPlan,
      players: [{ id: 'p1', name: 'Alex' }, { id: 'p2', name: 'Sam' }, { id: 'p3', name: 'Jo' }],
      games: [gameOne, { ...gameOne, id: 'g2', label: 'Game 2' }],
    };
    const lastSaved = () => mockSavePlan.mock.calls[mockSavePlan.mock.calls.length - 1]?.[0];
    const open = async () => {
      mockGetPlans.mockResolvedValue({ existing: plan });
      mockShowToast.mockReturnValue('toast-1');
      const view = render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
      await enterPlan();
      await screen.findByLabelText('Game name');
      return view;
    };
    const tap = async (name: string | RegExp) => {
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name }));
      });
    };
    const lastUndo = () =>
      mockShowToast.mock.calls[mockShowToast.mock.calls.length - 1][2].action.onClick as () => void;

    it('the field opens the edit; saving touches only this game and keeps the id', async () => {
      await open();
      await tap("12' Sam (GK)");
      await tap('Edit sub');
      const sheet = screen.getByRole('dialog', { name: 'Game 1, Edit sub · GK' });
      await act(async () => {
        fireEvent.click(within(sheet).getByRole('button', { name: '-5' }));
      });
      await act(async () => {
        fireEvent.click(within(sheet).getByRole('button', { name: /^Jo/ }));
      });
      await act(async () => {
        fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
      });
      await waitFor(() =>
        expect(lastSaved()?.games[0].subs).toEqual([
          { id: 'x1', slotId: 'gk', timeSeconds: 7 * 60, inPlayerId: 'p3' },
          gameOne.subs[1],
        ]),
      );
      expect(lastSaved().games[1]).toEqual(plan.games[1]);
    });

    /**
     * 5 of 9 test coaches: after a saved change the next tap on the pitch
     * swapped two players. Saving and closing both end the selection.
     * @critical
     */
    it.each(['Save', 'a tap beside it'])('after "%s" on the sub sheet the next tap only selects, it swaps nobody', async (how) => {
      mockGetPlans.mockResolvedValue({
        existing: { ...plan, games: [{ ...gameOne, startingSlots: [{ slotId: 'gk', playerId: 'p1' }, { slotId: 's0', playerId: 'p3' }] }] },
      });
      render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
      await enterPlan();
      await screen.findByLabelText('Game name');
      await tap("12' Sam (GK)");
      await tap('Edit sub');
      const sheet = screen.getByRole('dialog', { name: 'Edit sub · GK' });
      if (how === 'Save') {
        await act(async () => {
          fireEvent.click(within(sheet).getByRole('button', { name: '-5' }));
        });
      }
      await act(async () => {
        fireEvent.click(
          how === 'Save' ? within(sheet).getByRole('button', { name: how }) : screen.getByTestId('plan-sub-sheet-backdrop'),
        );
      });
      const starters = () => screen.getAllByRole('button', { name: /^(GK|#1): / }).map((b) => b.getAttribute('aria-label'));
      const before = starters();
      expect(screen.getAllByRole('button', { pressed: true }).map((b) => b.getAttribute('aria-label'))).not.toContain("12' Sam (GK)");
      await tap('#1: Jo');
      expect(starters()).toEqual(before);
      expect(screen.getByRole('button', { name: '#1: Jo' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('a row of the add sheet turns it into the edit of that change', async () => {
      await open();
      await tap('GK: Alex');
      await tap('Sub…');
      const add = screen.getByRole('dialog', { name: /^Game 1, Substitution/ });
      await act(async () => {
        fireEvent.click(within(add).getByRole('button', { name: "Edit sub: 18' Alex" }));
      });
      const edit = screen.getByRole('dialog', { name: 'Game 1, Edit sub · GK' });
      expect(within(edit).getByRole('button', { name: 'Alex' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('removing names the change that goes with it, and undo restores the exact plan', async () => {
      await open();
      await tap("12' Sam (GK)");
      await tap('Remove sub');
      // Alex's return at 18' would do nothing without Sam's change.
      expect(mockShowToast.mock.calls[0][0]).toBe("Removed: 12' Sam, 18' Alex");
      await waitFor(() => expect(lastSaved()?.games[0].subs).toEqual([]));
      await act(async () => lastUndo()());
      await waitFor(() => expect(lastSaved()?.games).toEqual(plan.games));
    });

    it('the undo is withdrawn by the next edit and can then restore nothing', async () => {
      await open();
      await tap("12' Sam (GK)");
      await tap('Remove sub');
      const undo = lastUndo();
      expect(mockDismissToast).not.toHaveBeenCalled();
      await tap('Clear field');
      expect(mockDismissToast).toHaveBeenCalledWith('toast-1');
      await act(async () => undo());
      expect(screen.getByRole('button', { name: 'GK: empty' })).toBeInTheDocument();
    });

    /**
     * Two undoable edits in a row with DIFFERENT words: the toast provider only
     * replaces identical ones, so the first undo stayed on screen, dead.
     * @edge-case
     */
    it('a new undo offer takes the old toast down; the new one works', async () => {
      await open();
      mockShowToast.mockReturnValueOnce('toast-a').mockReturnValueOnce('toast-b');
      await tap("18' Alex (GK)");
      await tap('Remove sub');
      expect(mockShowToast.mock.calls[0][0]).toBe('Substitution removed');
      await openPlanTab();
      await tap('Remove game: Game 2');
      const confirm = screen.getAllByRole('button', { name: 'Delete' });
      await act(async () => {
        fireEvent.click(confirm[confirm.length - 1]);
      });
      expect(mockShowToast.mock.calls[1][0]).toBe('Removed: Game 2');
      expect(mockDismissToast.mock.calls).toEqual([['toast-a']]);
      await act(async () => lastUndo()());
      await waitFor(() => expect(lastSaved()?.games.map((g: { id: string }) => g.id)).toEqual(['g1', 'g2']));
      expect(lastSaved().games[0].subs).toEqual([gameOne.subs[0]]);
    });

    it('removing two games in a row leaves one undo, for the last one', async () => {
      mockGetPlans.mockResolvedValue({ existing: { ...plan, games: [...plan.games, { ...gameOne, id: 'g3', label: 'Game 3' }] } });
      render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
      await enterPlan();
      await openPlanTab();
      mockShowToast.mockReturnValueOnce('toast-a').mockReturnValueOnce('toast-b');
      for (const name of ['Game 1', 'Game 2']) {
        await tap(`Remove game: ${name}`);
        const confirm = screen.getAllByRole('button', { name: 'Delete' });
        await act(async () => {
          fireEvent.click(confirm[confirm.length - 1]);
        });
      }
      expect(mockDismissToast.mock.calls).toEqual([['toast-a']]);
      await act(async () => lastUndo()());
      await waitFor(() => expect(lastSaved()?.games.map((g: { id: string }) => g.id)).toEqual(['g2', 'g3']));
    });

    it('an undo that takes the edited change away closes its sheet', async () => {
      const players = Array.from({ length: 12 }, (_, i) => ({ id: `p${i + 1}`, name: `Player ${i + 1}` }));
      mockGetPlans.mockResolvedValue({ existing: { ...plan, players, games: [{ ...gameOne, subs: [] }] } });
      mockShowToast.mockReturnValue('toast-1');
      render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
      await enterPlan();
      await openPlanTab();
      await tap(/Suggest lineups/);
      await tap('Suggest');
      const undo = lastUndo();
      await act(async () => {
        fireEvent.click(screen.getByRole('tab', { name: 'Games' }));
      });
      await act(async () => {
        fireEvent.click(screen.getAllByRole('button', { name: /^Edit sub: / })[0]);
      });
      expect(screen.getByRole('dialog', { name: /Edit sub/ })).toBeInTheDocument();
      await act(async () => undo());
      expect(screen.queryByTestId('plan-sub-sheet-backdrop')).not.toBeInTheDocument();
    });

    /** @critical a planned change was lost without a word */
    it('moving a change onto an empty spot never replaces the change planned there at that minute', async () => {
      const game = {
        ...gameOne,
        startingSlots: [{ slotId: 'gk', playerId: 'p1' }, { slotId: 's0', playerId: 'p3' }],
        subs: [
          { id: 'x1', slotId: 'gk', timeSeconds: 12 * 60, inPlayerId: 'p2' },
          { id: 'x2', slotId: 's1', timeSeconds: 12 * 60, inPlayerId: 'p4' },
          { id: 'x3', slotId: 's0', timeSeconds: 18 * 60, inPlayerId: 'p4' },
        ],
      };
      mockGetPlans.mockResolvedValue({
        existing: { ...plan, players: [...plan.players, { id: 'p4', name: 'Kim' }], games: [game] },
      });
      render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
      await enterPlan();
      await screen.findByLabelText('Game name');
      mockSavePlan.mockClear();
      await tap("12' Sam (GK)");
      await tap('#2: empty');
      expect(mockShowToast).toHaveBeenCalledWith(
        "This position already has a sub at 12' (Kim). Pick another minute.",
        'info',
      );
      expect(screen.getByRole('button', { name: "12' Kim (#2)" })).toBeInTheDocument();
      expect(mockSavePlan).not.toHaveBeenCalled();
    });

    it('the undo goes with the planner when it closes', async () => {
      const { rerender } = await open();
      await tap("12' Sam (GK)");
      await tap('Remove sub');
      const undo = lastUndo();
      await act(async () => {
        rerender(<PlaytimePlannerModal isOpen={false} onClose={jest.fn()} />);
      });
      expect(mockDismissToast).toHaveBeenCalledWith('toast-1');
      await waitFor(() => expect(lastSaved()?.games[0].subs).toEqual([]));
      const saves = mockSavePlan.mock.calls.length;
      await act(async () => undo());
      expect(mockSavePlan.mock.calls.length).toBe(saves);
    });

    it('clear all games: undo restores every game, also after changing tabs', async () => {
      await open();
      await openPlanTab();
      await tap('Clear all games');
      expect(screen.getByText('After clearing, an Undo button shows for 10 seconds.')).toBeInTheDocument();
      await tap('Clear');
      await act(async () => {
        fireEvent.click(screen.getByRole('tab', { name: 'Games' }));
      });
      expect(screen.getByRole('button', { name: 'GK: empty' })).toBeInTheDocument();
      expect(mockDismissToast).not.toHaveBeenCalled();
      await act(async () => lastUndo()());
      await waitFor(() => expect(lastSaved()?.games).toEqual(plan.games));
    });

    it('remove game: undo brings it back in its place', async () => {
      await open();
      await openPlanTab();
      await tap('Remove game: Game 1');
      const confirm = screen.getAllByRole('button', { name: 'Delete' });
      await act(async () => {
        fireEvent.click(confirm[confirm.length - 1]);
      });
      expect(mockShowToast.mock.calls[0][0]).toBe('Removed: Game 1');
      await waitFor(() => expect(lastSaved()?.games.map((g: { id: string }) => g.id)).toEqual(['g2']));
      await act(async () => lastUndo()());
      await waitFor(() => expect(lastSaved()?.games).toEqual(plan.games));
    });
  });

  /**
   * Audit bug 3: changing the game length scales the planned sub times
   * (2x12 -> 2x6: half time 12' -> 6', 18' -> 9') and says so.
   * @edge-case
   */
  it('changing minutes per period rescales sub times and shows a notice', async () => {
    mockGetPlans.mockResolvedValue({
      existing: {
        ...existingPlan,
        players: [{ id: 'p1', name: 'Alex' }, { id: 'p2', name: 'Sam' }, { id: 'p3', name: 'Jo' }],
        games: [
          {
            ...existingPlan.games[0],
            startingSlots: [{ slotId: 'gk', playerId: 'p1' }],
            subs: [
              { id: 'x1', slotId: 'gk', timeSeconds: 12 * 60, inPlayerId: 'p2' },
              { id: 'x2', slotId: 'gk', timeSeconds: 18 * 60, inPlayerId: 'p3' },
            ],
          },
        ],
      },
    });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await openPlanTab();
    await screen.findByDisplayValue('Saved Cup');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Games & format/ }));
    });
    const input = screen.getByLabelText('Minutes per period');
    // Typing alone does not apply the length (no rescale per keystroke).
    await act(async () => {
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: '6' } });
    });
    expect(mockShowToast).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.blur(input);
    });
    expect(mockShowToast).toHaveBeenCalledWith('Substitution times were adjusted to the new game length.', 'info');
    const lastSaved = () => mockSavePlan.mock.calls[mockSavePlan.mock.calls.length - 1]?.[0];
    await waitFor(() => expect(lastSaved()?.games[0].periodMinutes).toBe(6));
    expect(lastSaved().games[0].subs.map((s: { timeSeconds: number }) => s.timeSeconds / 60)).toEqual([6, 9]);
  });

  /**
   * Review R13: a player is never in two slots at once. Alex is scheduled to
   * come into s0 at 6' but starts nowhere; placed as the keeper (on for the
   * whole game) that change would put him in goal AND in s0, so it goes. A
   * return after a player comes off is kept (placePlayerInSlot unit tests).
   * @critical
   */
  /**
   * Audit bug 2: a player due on as a sub is NOT on the bench - placing them
   * at an empty kickoff spot would silently drop their planned change. They
   * are listed apart ("Coming on as a sub") and the change stays.
   * @edge-case
   */
  it('a player coming on as a sub is listed apart and cannot be placed over their planned change', async () => {
    mockGetPlans.mockResolvedValue({
      existing: {
        ...existingPlan,
        players: [{ id: 'p1', name: 'Alex' }, { id: 'p2', name: 'Sam' }],
        games: [
          {
            ...existingPlan.games[0],
            startingSlots: [],
            subs: [{ id: 'x1', slotId: 's0', timeSeconds: 360, inPlayerId: 'p1' }],
          },
        ],
      },
    });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await screen.findByLabelText('Game name');

    expect(screen.getByRole('button', { name: "6' Alex (#1)" })).toBeInTheDocument();
    const comingOn = screen.getByTestId('plan-coming-on');
    const alexDisc = within(comingOn).getByRole('button', { name: /^Alex/ });
    expect(alexDisc).toHaveAccessibleName(/Comes on as a sub at 6'/);

    // Select the empty GK spot, then Alex: nothing happens (no target).
    await act(async () => {
      fireEvent.click(screen.getByLabelText('GK: empty'));
    });
    expect(alexDisc).toBeDisabled();
    await act(async () => {
      fireEvent.click(alexDisc);
    });
    expect(screen.getByLabelText('GK: empty')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: "6' Alex (#1)" })).toBeInTheDocument();
  });

  it('swaps two players whole-game by tapping one placement then another', async () => {
    mockGetPlans.mockResolvedValue({
      existing: {
        ...existingPlan,
        players: [{ id: 'p1', name: 'Alex' }, { id: 'p2', name: 'Sam' }, { id: 'p3', name: 'Jo' }],
        games: [
          {
            ...existingPlan.games[0],
            // The suggestion had put them in goal itself.
            suggestedKeepers: ['p1', 'p2'],
            // Alex starts GK and is subbed for Sam at 12'; Jo starts s0.
            startingSlots: [
              { slotId: 'gk', playerId: 'p1' },
              { slotId: 's0', playerId: 'p3' },
            ],
            subs: [{ id: 'x1', slotId: 'gk', timeSeconds: 720, inPlayerId: 'p2' }],
          },
        ],
      },
    });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await screen.findByLabelText('Game name');
    const announcement = () => document.querySelector('[data-announcement-nonce]');

    // Direct manipulation: tap the GK starter segment, then tap Jo's disc.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'GK: Alex' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '#1: Jo' }));
    });

    // Whole-game identity swap: Jo now starts GK (Sam still comes in at 12'),
    // Alex holds s0 for the full game.
    expect(screen.getByRole('button', { name: 'GK: Jo' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: "12' Sam (GK)" })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '#1: Alex' })).toBeInTheDocument();
    expect(announcement()).toHaveTextContent('Swapped Alex and Jo');
    // The coach put Jo in goal: the next suggestion keeps them (noteKeeperPicks).
    await waitFor(() => expect(mockSavePlan).toHaveBeenCalled(), { timeout: 2000 });
    expect(mockSavePlan.mock.calls[mockSavePlan.mock.calls.length - 1][0].games[0].suggestedKeepers).toEqual([]);
  });

  it('clears the whole field from the lineup actions', async () => {
    mockGetPlans.mockResolvedValue({
      existing: {
        ...existingPlan,
        players: [{ id: 'p1', name: 'Alex' }, { id: 'p2', name: 'Sam' }],
        games: [
          {
            ...existingPlan.games[0],
            startingSlots: [{ slotId: 'gk', playerId: 'p1' }],
            subs: [{ id: 'x1', slotId: 'gk', timeSeconds: 720, inPlayerId: 'p2' }],
          },
        ],
      },
    });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await screen.findByLabelText('Game name');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Clear field' }));
    });
    // Starter AND the scheduled sub are gone.
    expect(screen.getByRole('button', { name: 'GK: empty' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: "12' Sam (GK)" })).not.toBeInTheDocument();
  });

  it('clears EVERY game behind a confirm (Clear all games)', async () => {
    mockGetPlans.mockResolvedValue({
      existing: {
        ...existingPlan,
        players: [{ id: 'p1', name: 'Alex' }, { id: 'p2', name: 'Sam' }],
        games: [
          {
            ...existingPlan.games[0],
            startingSlots: [{ slotId: 'gk', playerId: 'p1' }],
            subs: [{ id: 'x1', slotId: 'gk', timeSeconds: 720, inPlayerId: 'p2' }],
          },
          {
            ...existingPlan.games[0],
            id: 'g2',
            label: 'Game 2',
            startingSlots: [{ slotId: 'gk', playerId: 'p2' }],
            subs: [],
          },
        ],
      },
    });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await screen.findByLabelText('Game name');
    // Clear all games is a plan-level action on the Settings tab (round 2);
    // the Games tab keeps only Clear field.
    expect(screen.queryByRole('button', { name: 'Clear all games' })).not.toBeInTheDocument();
    const openGamesTab = async () => {
      await act(async () => {
        fireEvent.click(screen.getByRole('tab', { name: 'Games' }));
      });
    };

    await openPlanTab();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Clear all games' }));
    });
    // Confirmed flow - cancel leaves everything untouched first.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    });
    await openGamesTab();
    expect(screen.getByRole('button', { name: 'GK: Alex' })).toBeInTheDocument();

    await openPlanTab();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Clear all games' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    });
    await openGamesTab();
    // Current game emptied (starter + sub) and said in a toast with undo; the OTHER game's
    // field emptied too (visible via its game tab).
    expect(screen.getByRole('button', { name: 'GK: empty' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: "12' Sam (GK)" })).not.toBeInTheDocument();
    expect(mockShowToast).toHaveBeenCalledWith('All games cleared', 'success', expect.objectContaining({ action: expect.anything() }));
  });

  it('clearing ONE position announces it and removes its subs', async () => {
    mockGetPlans.mockResolvedValue({
      existing: {
        ...existingPlan,
        players: [{ id: 'p1', name: 'Alex' }, { id: 'p2', name: 'Sam' }],
        games: [
          {
            ...existingPlan.games[0],
            startingSlots: [{ slotId: 'gk', playerId: 'p1' }],
            subs: [{ id: 'x1', slotId: 'gk', timeSeconds: 720, inPlayerId: 'p2' }],
          },
        ],
      },
    });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await screen.findByLabelText('Game name');
    const announcement = () => document.querySelector('[data-announcement-nonce]');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'GK: Alex' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    });
    expect(screen.getByRole('button', { name: 'GK: empty' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: "12' Sam (GK)" })).not.toBeInTheDocument();
    expect(announcement()).toHaveTextContent('Position cleared');
  });

  it('announces stint move, hand-over and promote (direct-manipulation a11y)', async () => {
    mockGetPlans.mockResolvedValue({
      existing: {
        ...existingPlan,
        players: [{ id: 'p1', name: 'Alex' }, { id: 'p2', name: 'Sam' }, { id: 'p3', name: 'Jo' }],
        games: [
          {
            ...existingPlan.games[0],
            startingSlots: [{ slotId: 'gk', playerId: 'p1' }],
            subs: [{ id: 'x1', slotId: 'gk', timeSeconds: 720, inPlayerId: 'p2' }],
          },
        ],
      },
    });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await screen.findByLabelText('Game name');
    const announcement = () => document.querySelector('[data-announcement-nonce]');

    // 1. Move the stint to an empty position -> "Substitution moved".
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: "12' Sam (GK)" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '#1: empty' }));
    });
    expect(announcement()).toHaveTextContent('Substitution moved');
    expect(screen.getByRole('button', { name: "12' Sam (#1)" })).toBeInTheDocument();

    // 2. Hand the stint to a bench player -> "Substitution updated".
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: "12' Sam (#1)" }));
    });
    await act(async () => {
      fireEvent.click(
        screen
          .getAllByRole('button', { name: /^Jo/ })
          .find((b) => b.className.includes('rounded-full'))!,
      );
    });
    expect(announcement()).toHaveTextContent('Substitution updated');
    expect(screen.getByRole('button', { name: "12' Jo (#1)" })).toBeInTheDocument();

    // 3. Promote the incomer to starter of its own (empty) slot.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: "12' Jo (#1)" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '#1: empty' }));
    });
    expect(announcement()).toHaveTextContent('Jo promoted to starter');
    expect(screen.getByRole('button', { name: '#1: Jo' })).toBeInTheDocument();
  });

  it('team options carry their binding context, matching New Game creation', async () => {
    // A bare "U10" is ambiguous when a club runs several U10 squads across
    // competitions - the option label must say which context the team lives
    // in, exactly like the New Game team dropdown does.
    mockGetTeams.mockResolvedValue([{ id: 't1', name: 'U10', boundSeasonId: 's1' }]);
    mockGetSeasons.mockResolvedValue([{ id: 's1', name: 'Spring', periodCount: 1, periodDuration: 20 }]);
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByText('Team (optional)')).toBeInTheDocument());
    expect(screen.getByRole('option', { name: 'U10 (Spring)' })).toBeInTheDocument();
  });

  it('prefills roster selection and durations from a chosen team, and stamps teamId', async () => {
    // Two teams: none is preselected (a single team is - tested below).
    mockGetTeams.mockResolvedValue([{ id: 't1', name: 'U10', boundSeasonId: 's1' }, { id: 't9', name: 'Zeta' }]);
    mockGetSeasons.mockResolvedValue([{ id: 's1', name: 'Spring', periodCount: 1, periodDuration: 20 }]);
    mockGetTeamRoster.mockResolvedValue([{ id: 'tp1', name: 'Alex' }]); // only Alex is on the team
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByText('Team (optional)')).toBeInTheDocument());

    // Both players selected by default (freehand).
    expect(screen.getByText('selected', { exact: false }).parentElement?.textContent).toContain('2 / 2');

    // Choose the team (the select currently shows the "No team" option text).
    await act(async () => {
      fireEvent.change(screen.getByDisplayValue('No team - all players'), { target: { value: 't1' } });
    });

    // Roster narrows to the team's matching players; durations come from its season.
    await waitFor(() => expect(screen.getByText('selected', { exact: false }).parentElement?.textContent).toContain('1 / 2'));
    expect(screen.getByDisplayValue('20')).toBeInTheDocument(); // periodDuration inherited

    // Creating the plan stamps the teamId.
    await act(async () => {
      fireEvent.click(screen.getByText('Create plan'));
    });
    await waitFor(() =>
      expect(mockSavePlan.mock.calls.some((c) => c[0]?.teamId === 't1')).toBe(true),
    );
  });

  it('toasts and leaves selection + durations unchanged when the team roster fails to load', async () => {
    mockGetTeams.mockResolvedValue([{ id: 't1', name: 'U10', boundSeasonId: 's1' }, { id: 't9', name: 'Zeta' }]);
    mockGetSeasons.mockResolvedValue([{ id: 's1', name: 'Spring', periodCount: 1, periodDuration: 20 }]);
    mockGetTeamRoster.mockRejectedValue(new Error('boom'));
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByText('Team (optional)')).toBeInTheDocument());
    expect(screen.getByText('selected', { exact: false }).parentElement?.textContent).toContain('2 / 2');

    await act(async () => {
      fireEvent.change(screen.getByDisplayValue('No team - all players'), { target: { value: 't1' } });
    });

    await waitFor(() =>
      expect(mockShowToast).toHaveBeenCalledWith("Could not load the team's players.", 'error'),
    );
    // Durations are deferred until the roster loads, so nothing half-applied.
    expect(screen.getByText('selected', { exact: false }).parentElement?.textContent).toContain('2 / 2');
    expect(screen.queryByDisplayValue('20')).not.toBeInTheDocument();

    // teamId must NOT be stamped after a failed load: creating yields a plan without one.
    await act(async () => {
      fireEvent.click(screen.getByText('Create plan'));
    });
    await waitFor(() => expect(mockSavePlan).toHaveBeenCalled());
    expect(mockSavePlan.mock.calls.every((c) => c[0]?.teamId === undefined)).toBe(true);
  });

  it('discards a stale team-roster response when a newer team is picked first', async () => {
    mockGetTeams.mockResolvedValue([
      { id: 't1', name: 'Alpha' },
      { id: 't2', name: 'Bravo' },
    ]);
    let resolveT1: (() => void) | undefined;
    mockGetTeamRoster.mockImplementation((id: string) => {
      if (id === 't1') {
        return new Promise((res) => {
          resolveT1 = () => res([{ id: 'tp1', name: 'Alex' }, { id: 'tp2', name: 'Sam' }]);
        });
      }
      return Promise.resolve([{ id: 'tp1', name: 'Alex' }]); // t2 -> only Alex
    });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByText('Team (optional)')).toBeInTheDocument());
    const sel = screen.getByDisplayValue('No team - all players');

    // Pick t1 (roster stays pending), then t2 (resolves -> 1 selected).
    await act(async () => {
      fireEvent.change(sel, { target: { value: 't1' } });
    });
    await act(async () => {
      fireEvent.change(sel, { target: { value: 't2' } });
    });
    await waitFor(() => expect(screen.getByText('selected', { exact: false }).parentElement?.textContent).toContain('1 / 2'));

    // t1's late response must be discarded (selection stays at t2's 1, not 2).
    await act(async () => {
      resolveT1?.();
    });
    await waitFor(() => expect(screen.getByText('selected', { exact: false }).parentElement?.textContent).toContain('1 / 2'));
    expect(screen.getByText('selected', { exact: false }).parentElement?.textContent).not.toContain('2 / 2');
  });

  it('reverts roster AND durations to defaults when switching back to "No team"', async () => {
    mockGetTeams.mockResolvedValue([{ id: 't1', name: 'U10', boundSeasonId: 's1' }, { id: 't9', name: 'Zeta' }]);
    mockGetSeasons.mockResolvedValue([{ id: 's1', name: 'Spring', periodCount: 1, periodDuration: 20 }]);
    mockGetTeamRoster.mockResolvedValue([{ id: 'tp1', name: 'Alex' }]);
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByText('Team (optional)')).toBeInTheDocument());

    // Pick the team: roster narrows to 1 and durations inherit (20 min).
    await act(async () => {
      fireEvent.change(screen.getByDisplayValue('No team - all players'), { target: { value: 't1' } });
    });
    await waitFor(() => expect(screen.getByText('selected', { exact: false }).parentElement?.textContent).toContain('1 / 2'));
    expect(screen.getByDisplayValue('20')).toBeInTheDocument();

    // Deselect: full roster back AND durations revert to the default 12.
    await act(async () => {
      fireEvent.change(screen.getByDisplayValue(/U10/), { target: { value: '' } });
    });
    await waitFor(() => expect(screen.getByText('selected', { exact: false }).parentElement?.textContent).toContain('2 / 2'));
    expect(screen.getByDisplayValue('12')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('20')).not.toBeInTheDocument();
  });

  it('resets durations to defaults when switching to an unbound team (no stale carry-over)', async () => {
    mockGetTeams.mockResolvedValue([
      { id: 't1', name: 'Alpha', boundSeasonId: 's1' },
      { id: 't2', name: 'Bravo' }, // unbound - no competition
    ]);
    mockGetSeasons.mockResolvedValue([{ id: 's1', name: 'Spring', periodCount: 1, periodDuration: 20 }]);
    mockGetTeamRoster.mockResolvedValue([{ id: 'tp1', name: 'Alex' }]);
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByText('Team (optional)')).toBeInTheDocument());

    // Bound team A -> inherits 20 min.
    await act(async () => {
      fireEvent.change(screen.getByDisplayValue('No team - all players'), { target: { value: 't1' } });
    });
    await waitFor(() => expect(screen.getByDisplayValue('20')).toBeInTheDocument());

    // Switch to unbound team B -> durations revert to the default 12, not stale 20.
    await act(async () => {
      fireEvent.change(screen.getByDisplayValue(/Alpha/), { target: { value: 't2' } });
    });
    await waitFor(() => expect(screen.getByDisplayValue('12')).toBeInTheDocument());
    expect(screen.queryByDisplayValue('20')).not.toBeInTheDocument();
  });

  /** @critical setup audit: the only team is chosen for the coach, with its competition */
  it('preselects the only team, takes its linked competition, and names the plan after it', async () => {
    mockGetTeams.mockResolvedValue([{ id: 't1', name: 'U10', boundTournamentId: 'tn1' }]);
    mockGetTournaments.mockResolvedValue([
      { id: 'tn1', name: 'Winter Cup', periodCount: 2, periodDuration: 10, startDate: '2099-02-28' },
    ]);
    mockGetTeamRoster.mockResolvedValue([{ id: 'tp1', name: 'Alex' }]);
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);

    // The team, its players and its competition arrive without a tap.
    await waitFor(() => expect(screen.getByLabelText('Team (optional)')).toHaveValue('t1'));
    await waitFor(() => expect(screen.getByLabelText('League or tournament')).toHaveValue('tournament:tn1'));
    expect(screen.getByText('selected', { exact: false }).parentElement?.textContent).toContain('1 / 2');
    // "<competition> <date>": the tournament's (future) start date.
    expect(screen.getByDisplayValue(/^Winter Cup .*28/)).toBeInTheDocument();
    expect(screen.getByLabelText('Number of games')).toHaveValue('3');
    expect(screen.getByDisplayValue('10')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByText('Create plan'));
    });
    await waitFor(() => expect(mockSavePlan).toHaveBeenCalled());
    expect(mockSavePlan.mock.calls[0][0]).toMatchObject({
      teamId: 't1',
      competition: { kind: 'tournament', id: 'tn1', seriesId: null },
    });
    expect(mockSavePlan.mock.calls[0][0].name).toMatch(/^Winter Cup /);
  });

  /** @edge-case the preselect arrives late: it never overwrites what the coach already did */
  it('does not preselect the only team once the coach has edited the form', async () => {
    let resolveTeams: ((v: unknown) => void) | undefined;
    mockGetTeams.mockImplementation(() => new Promise((res) => { resolveTeams = res; }));
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByText('Create plan')).toBeInTheDocument());
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Plan name'), { target: { value: 'Mine' } });
    });
    await act(async () => {
      resolveTeams?.([{ id: 't1', name: 'U10' }]);
    });
    await waitFor(() => expect(screen.getByLabelText('Team (optional)')).toBeInTheDocument());
    expect(screen.getByLabelText('Team (optional)')).toHaveValue('');
    expect(mockGetTeamRoster).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('Mine')).toBeInTheDocument();
  });

  /** @edge-case a team created without players must not leave the plan with nobody */
  it('keeps every player selected when the chosen team has no players listed yet', async () => {
    mockGetTeams.mockResolvedValue([{ id: 't1', name: 'U10' }]);
    mockGetTeamRoster.mockResolvedValue([]);
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByLabelText('Team (optional)')).toHaveValue('t1'));
    expect(screen.getByText('selected', { exact: false }).parentElement?.textContent).toContain('2 / 2');
    // Named after the team (no competition linked).
    await waitFor(() => expect(screen.getByDisplayValue(/^U10 /)).toBeInTheDocument());
  });

  /** @critical a plan is not limited to the one competition its team is linked to */
  it('lets the plan choose another competition than the team\'s, keeping a typed name', async () => {
    mockGetTeams.mockResolvedValue([{ id: 't1', name: 'U10', boundTournamentId: 'tn1' }]);
    mockGetTournaments.mockResolvedValue([{ id: 'tn1', name: 'Winter Cup' }]);
    mockGetSeasons.mockResolvedValue([{ id: 's1', name: 'Spring League', periodCount: 2, periodDuration: 25 }]);
    mockGetTeamRoster.mockResolvedValue([{ id: 'tp1', name: 'Alex' }]);
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByLabelText('League or tournament')).toHaveValue('tournament:tn1'));

    // A name the coach typed is theirs: a later competition change keeps it.
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Plan name'), { target: { value: 'Our day' } });
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText('League or tournament'), { target: { value: 'season:s1' } });
    });
    expect(screen.getByDisplayValue('Our day')).toBeInTheDocument();
    // A league round is one game, with the league's length.
    expect(screen.getByLabelText('Number of games')).toHaveValue('1');
    expect(screen.getByDisplayValue('25')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByText('Create plan'));
    });
    await waitFor(() => expect(mockSavePlan).toHaveBeenCalled());
    expect(mockSavePlan.mock.calls[0][0]).toMatchObject({
      name: 'Our day',
      teamId: 't1',
      competition: { kind: 'season', id: 's1' },
    });
    expect(mockSavePlan.mock.calls[0][0].games).toHaveLength(1);
  });

  /** On the Games tab the title is a match, and the line said nothing about that match (owner 2026-12-31). */
  it('names the plan\'s competition under the plan\'s title in Settings, not under a match', async () => {
    mockGetSeasons.mockResolvedValue([{ id: 's1', name: 'Spring League' }]);
    mockGetPlans.mockResolvedValue({ existing: { ...existingPlan, competition: { kind: 'season', id: 's1' } } });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await screen.findByLabelText('Game name');
    expect(screen.queryByTestId('planner-plan-competition')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
    await waitFor(() => expect(screen.getByTestId('planner-plan-competition')).toHaveTextContent('Spring League'));
    fireEvent.click(screen.getByRole('button', { name: /Games & format/ }));
    expect(screen.getByLabelText('League or tournament')).toHaveValue('season:s1');
  });

  it('tab strip tracks scroll pixel-for-pixel: partial hide, full hide, reveal', async () => {
    mockGetPlans.mockResolvedValue({ existing: existingPlan });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await screen.findByLabelText('Game name');

    const scroller = screen.getByTestId('planner-scroll');
    const inner = screen.getByRole('tablist').parentElement!;
    const outer = inner.parentElement!;
    // jsdom has no layout - give the strip a real height.
    Object.defineProperty(inner, 'offsetHeight', { value: 52, configurable: true });
    Object.defineProperty(scroller, 'scrollHeight', { value: 1400, configurable: true });
    Object.defineProperty(scroller, 'clientHeight', { value: 500, configurable: true });

    const scrollTo = async (y: number) => {
      Object.defineProperty(scroller, 'scrollTop', { value: y, configurable: true });
      await act(async () => {
        fireEvent.scroll(scroller);
      });
    };

    // 20px down -> exactly 20px of the strip hidden (follows the finger).
    await scrollTo(20);
    expect(outer.style.height).toBe('32px');
    expect(inner.style.transform).toBe('translateY(-20px)');
    expect(inner).toHaveAttribute('aria-hidden', 'false');

    // Far enough down -> fully hidden (clamped at its own height).
    await scrollTo(200);
    expect(outer.style.height).toBe('0px');
    expect(inner).toHaveAttribute('aria-hidden', 'true');

    // 30px back up -> 30px revealed, same pace.
    await scrollTo(170);
    expect(outer.style.height).toBe('30px');
    expect(inner).toHaveAttribute('aria-hidden', 'false');

    // Back at the top -> always fully shown.
    await scrollTo(0);
    expect(outer.style.height).toBe('52px');
  });

  /**
   * Hiding the strip at the bottom makes the view taller, so the browser pulls
   * the scroll position back. Read as a finger scrolling up, that showed the
   * strip again, and the two took turns on every frame.
   * @edge-case
   */
  it('tab strip does not flicker at the bottom, and stays on content that barely scrolls', async () => {
    mockGetPlans.mockResolvedValue({ existing: existingPlan });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await screen.findByLabelText('Game name');
    const scroller = screen.getByTestId('planner-scroll');
    const inner = screen.getByRole('tablist').parentElement!;
    const outer = inner.parentElement!;
    Object.defineProperty(inner, 'offsetHeight', { value: 65, configurable: true });
    const scrollTo = async (scrollTop: number, clientHeight: number, scrollHeight: number) => {
      for (const [key, value] of Object.entries({ scrollTop, clientHeight, scrollHeight })) {
        Object.defineProperty(scroller, key, { value, configurable: true });
      }
      await act(async () => {
        fireEvent.scroll(scroller);
      });
    };

    await scrollTo(831, 541, 1372);
    expect(outer.style.height).toBe('0px');
    // The browser's own correction, not a finger: the strip stays hidden.
    await scrollTo(766, 606, 1372);
    expect(outer.style.height).toBe('0px');
    // A real scroll up brings it back.
    await scrollTo(746, 606, 1372);
    expect(outer.style.height).toBe('20px');

    // Barely scrollable content: hiding would leave no way to bring it back.
    await scrollTo(0, 541, 600);
    await scrollTo(40, 541, 600);
    expect(outer.style.height).toBe('65px');
  });

  it('switches to the Balance tab and back to Games', async () => {
    mockGetPlans.mockResolvedValue({ existing: existingPlan });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await screen.findByLabelText('Game name');

    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'Balance' }));
    });
    await waitFor(() => expect(screen.getByText('Playing-time balance')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'Games' }));
    });
    await waitFor(() => expect(screen.getByLabelText('Game name')).toBeInTheDocument());
  });

  it('duplicates a plan from the manager 3-dot menu (stays in the manager)', async () => {
    mockGetPlans.mockResolvedValue({ existing: existingPlan });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await screen.findAllByRole('button', { name: /Saved Cup/ });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Plan actions: Saved Cup' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }));
    });

    await waitFor(() =>
      expect(
        mockSavePlan.mock.calls.some((c) => typeof c[0]?.name === 'string' && c[0].name.includes('(copy)')),
      ).toBe(true),
    );
    // Copies start active even off an archived source, and the user stays put.
    expect(mockSavePlan.mock.calls[0][0].archived).toBe(false);
    expect(screen.queryByDisplayValue(/copy/)).not.toBeInTheDocument();
  });

  it('shows an export-specific error toast when export fails', async () => {
    mockGetPlans.mockResolvedValue({ existing: existingPlan });
    const original = URL.createObjectURL;
    URL.createObjectURL = jest.fn(() => {
      throw new Error('blob failed');
    });
    try {
      render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await openPlanTab();
      await openPlanMenu();
      await waitFor(() => expect(screen.getByText('Export plan to file')).toBeInTheDocument());
      await act(async () => {
        fireEvent.click(screen.getByText('Export plan to file'));
      });
      // Must be the export message, NOT the import one (that was the bug).
      await waitFor(() =>
        expect(mockShowToast).toHaveBeenCalledWith('Could not export the plan.', 'error'),
      );
    } finally {
      URL.createObjectURL = original;
    }
  });

  it('shows an import error toast when the chosen file is not a valid plan', async () => {
    mockGetPlans.mockResolvedValue({ existing: existingPlan });
    mockImportPlan.mockResolvedValue(null);
    const { container } = render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    // Import lives in the plan list's ⋮ menu.
    const listMenu = await screen.findByTestId('planner-list-menu');
    await act(async () => {
      fireEvent.click(listMenu);
    });
    expect(screen.getByText('Import plan from file')).toBeInTheDocument();

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['{"bad":true}'], 'plan.json', { type: 'application/json' });
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [file] } });
    });
    await waitFor(() =>
      expect(mockShowToast).toHaveBeenCalledWith('Could not read that file as a plan.', 'error'),
    );
  });

  it('exports the active plan as a sanitized .json download', async () => {
    mockGetPlans.mockResolvedValue({ existing: { ...existingPlan, name: 'Cup A/B' } });
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = jest.fn(() => 'blob:x');
    URL.revokeObjectURL = jest.fn();
    const clicked: string[] = [];
    const clickSpy = jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        clicked.push(this.download);
      });
    try {
      render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan(/Cup A\/B/);
    await openPlanTab();
      await openPlanMenu();
      await waitFor(() => expect(screen.getByText('Export plan to file')).toBeInTheDocument());
      await act(async () => {
        fireEvent.click(screen.getByText('Export plan to file'));
      });
      // '/' and space in the name are sanitized to underscores.
      await waitFor(() => expect(clicked).toEqual(['Cup_A_B.json']));
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
      clickSpy.mockRestore();
    }
  });

  it('deletes a plan from the manager 3-dot menu (menu + confirm)', async () => {
    mockGetPlans.mockResolvedValue({ existing: existingPlan });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await screen.findAllByRole('button', { name: /Saved Cup/ });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Plan actions: Saved Cup' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    });
    // Confirm dialog names the plan; nothing deleted before confirming.
    expect(mockDeletePlan).not.toHaveBeenCalled();
    mockGetPlans.mockResolvedValue({}); // list refresh after delete finds none
    const confirmButtons = screen.getAllByRole('button', { name: 'Delete' });
    await act(async () => {
      fireEvent.click(confirmButtons[confirmButtons.length - 1]);
    });
    expect(mockDeletePlan).toHaveBeenCalledWith('existing');
    // Last plan gone -> falls through to setup.
    await waitFor(() => expect(screen.getByText('Create plan')).toBeInTheDocument());
  });

  it('persists a pending edit before opening another plan from the manager', async () => {
    const planB = { ...existingPlan, id: 'b', name: 'Plan B' };
    mockGetPlans.mockResolvedValue({ existing: existingPlan, b: planB });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await openPlanTab();
    const nameInput = screen.getByDisplayValue('Saved Cup');
    await act(async () => {
      fireEvent.change(nameInput, { target: { value: 'Edited Cup' } });
    });
    // Hardware back to the manager flushes the pending edit before anything reloads.
    await hardwareBack();
    await waitFor(() => expect(mockSavePlan).toHaveBeenCalled());
    expect(mockSavePlan.mock.calls[mockSavePlan.mock.calls.length - 1][0].name).toBe('Edited Cup');
    await enterPlan(/Plan B/);
    await openPlanTab();
    await waitFor(() => expect(screen.getByDisplayValue('Plan B')).toBeInTheDocument());
  });

  it('shows a toast when opening a plan that no longer exists', async () => {
    const planB = { ...existingPlan, id: 'b', name: 'Plan B' };
    mockGetPlans.mockResolvedValue({ existing: existingPlan, b: planB });
    mockGetPlan.mockResolvedValue(null); // storage lost it (e.g. another tab)
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan(/Plan B/);
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(expect.any(String), 'error'));
  });

  it('lists every plan in the manager and opens the chosen one', async () => {
    const planB = { ...existingPlan, id: 'b', name: 'Plan B' };
    mockGetPlans.mockResolvedValue({ existing: existingPlan, b: planB });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await screen.findAllByRole('button', { name: /Saved Cup/ });
    expect(screen.getAllByRole('button', { name: /Plan B/ }).length).toBeGreaterThan(0);
    await enterPlan(/Plan B/);
    await openPlanTab();
    await waitFor(() => expect(screen.getByDisplayValue('Plan B')).toBeInTheDocument());
  });

  it('shows an error toast when delete fails', async () => {
    mockGetPlans.mockResolvedValue({ existing: existingPlan });
    mockDeletePlan.mockResolvedValue(false);
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await screen.findAllByRole('button', { name: /Saved Cup/ });

    // The 3-dot menu opens the ConfirmationModal; the destructive action runs
    // only after the styled confirm (no native window.confirm anymore).
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Plan actions: Saved Cup' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    });
    const confirmButtons = await screen.findAllByRole('button', { name: 'Delete' });
    await act(async () => {
      fireEvent.click(confirmButtons[confirmButtons.length - 1]);
    });

    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(expect.any(String), 'error'));
  });

  it('archives a plan via the 3-dot menu and lists it only behind Show archived', async () => {
    // Live-mirror storage so refreshPlanList sees the archived flag land.
    let stored: Record<string, unknown> = { existing: existingPlan };
    mockGetPlans.mockImplementation(async () => stored);
    mockSavePlan.mockImplementation(async (plan) => {
      stored = { ...stored, [(plan as { id: string }).id]: plan };
      return plan;
    });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await screen.findAllByRole('button', { name: /Saved Cup/ });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Plan actions: Saved Cup' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    });

    // Archived plans leave the default list; the toggle appears.
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Plan actions: Saved Cup' })).not.toBeInTheDocument(),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Show archived' }));
    });
    expect(screen.getByText('Archived')).toBeInTheDocument();

    // The menu now offers Unarchive; using it restores the plan to the list.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Plan actions: Saved Cup' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Unarchive' }));
    });
    await waitFor(() => expect(screen.queryByText('Archived')).not.toBeInTheDocument());
  });

  it('edits games & format after creation: add game, remove-with-confirm, change minutes', async () => {
    const filledGame = {
      ...existingPlan.games[0],
      startingSlots: [{ slotId: 'gk', playerId: 'p1' }],
    };
    mockGetPlans.mockResolvedValue({ existing: { ...existingPlan, games: [filledGame] } });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await openPlanTab();
    await screen.findByDisplayValue('Saved Cup');

    // Add: a second game row appears with the next label.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add game' }));
    });
    expect(screen.getByDisplayValue('Game 2')).toBeInTheDocument();

    // Duration edits apply to every game (summary shows the new minutes);
    // the fields live behind the collapsed Games & format header.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Games & format/ }));
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Minutes per period'), { target: { value: '20' } });
      fireEvent.blur(screen.getByLabelText('Minutes per period'));
    });
    expect(screen.getByText(/2×20 min/)).toBeInTheDocument();

    // Remove: Game 2 is empty -> its row trash removes silently. The last
    // remaining game can never be removed.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove game: Game 2' }));
    });
    expect(screen.queryByDisplayValue('Game 2')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove game: Game 1' })).toBeDisabled();
  });

  it('asks before removing a game that has lineup content', async () => {
    const filled = {
      ...existingPlan.games[0],
      id: 'g2',
      label: 'Game 2',
      startingSlots: [{ slotId: 'gk', playerId: 'p1' }],
    };
    mockGetPlans.mockResolvedValue({
      existing: { ...existingPlan, games: [existingPlan.games[0], filled] },
    });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await openPlanTab();
    await screen.findByDisplayValue('Saved Cup');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove game: Game 2' }));
    });
    // Confirm names the game; nothing removed before confirming.
    expect(screen.getByText('Remove Game 2?')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Game 2')).toBeInTheDocument();
    const deleteButtons = screen.getAllByRole('button', { name: 'Delete' });
    await act(async () => {
      fireEvent.click(deleteButtons[deleteButtons.length - 1]);
    });
    expect(screen.queryByDisplayValue('Game 2')).not.toBeInTheDocument();
  });

  it('changes the source team after creation: matched players join, impacted ones confirm out', async () => {
    mockGetTeams.mockResolvedValue([{ id: 't1', name: 'Reds' }]);
    mockGetTeamRoster.mockResolvedValue([{ id: 'tp1', name: 'Sam' }]);
    const filledGame = {
      ...existingPlan.games[0],
      startingSlots: [{ slotId: 'gk', playerId: 'p1' }],
    };
    mockGetPlans.mockResolvedValue({ existing: { ...existingPlan, games: [filledGame] } });
    render(<PlaytimePlannerModal isOpen onClose={jest.fn()} />);
    await enterPlan();
    await openPlanTab();
    await screen.findByDisplayValue('Saved Cup');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Games & format/ }));
    });

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Team (optional)'), { target: { value: 't1' } });
    });
    // Sam (on the team, name-matched to the master roster) joined instantly.
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Sam' })).toBeChecked());
    // Alex is not on the team and holds a lineup spot -> impact confirm.
    expect(screen.getByText('Remove player?')).toBeInTheDocument();
    const removeButtons = screen.getAllByRole('button', { name: 'Remove' });
    await act(async () => {
      fireEvent.click(removeButtons[removeButtons.length - 1]);
    });
    expect(screen.getByRole('checkbox', { name: 'Alex' })).not.toBeChecked();
  });
});
