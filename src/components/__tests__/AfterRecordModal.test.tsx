/**
 * "Kirjaa tulos": recording a match afterwards. Every edit is saved at once as
 * a draft that counts nowhere; "Valmis" records it.
 * @critical
 */
import React from 'react';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import AfterRecordModal, { type AfterRecordDeps } from '../AfterRecordModal';
import { buildFirstPlan } from '@/services/nextGamePair';
import { buildReapplyPatch } from '@/utils/playtimePlanner/reapply';
import { TestFixtures } from '../../../tests/fixtures';
import type { AppState, Player } from '@/types';

jest.mock('@/utils/logger', () => {
  const log = { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), info: jest.fn() };
  return { __esModule: true, default: log, createLogger: () => log };
});
jest.mock('@/datastore/factory', () => ({ getDataStore: jest.fn() }));
const mockShowToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: mockShowToast }) }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (key: string, fallbackOrOptions?: string | Record<string, unknown>, maybeOptions?: Record<string, unknown>) => {
      const options = (typeof fallbackOrOptions === 'object' ? fallbackOrOptions : maybeOptions) ?? {};
      let text = typeof fallbackOrOptions === 'string' ? fallbackOrOptions : undefined;
      if (text === undefined) {
        const plural = options.count === 1 ? options.defaultValue_one : options.defaultValue_other;
        text = (plural as string | undefined) ?? (options.defaultValue as string | undefined) ?? key;
      }
      return text.replace(/\{\{(\w+)\}\}/g, (_m: string, n: string) => String(options[n] ?? ''));
    },
  }),
}));

const squad: Player[] = ['Lumi', 'Eetu', 'Helmi', 'Onni', 'Siiri', 'Aino', 'Veeti', 'Iida', 'Leo', 'Niilo'].map(
  (name, i) => ({ id: `p${i + 1}`, name }),
);

function makeDeps(over: Partial<AppState> = {}, withPlan = false) {
  const plan = buildFirstPlan({
    team: { id: 't', name: 'Kotkat' },
    players: squad,
    fieldSize: '5v5',
    gameType: 'soccer',
    ageGroup: '',
    numberOfPeriods: 2,
    periodMinutes: 15,
    gameDate: '2027-01-09',
    opponentName: 'Pallo-Veikot',
  });
  const base = TestFixtures.games.newGame({
    teamName: 'Kotkat',
    opponentName: 'Pallo-Veikot',
    gameDate: '2027-01-09',
    homeOrAway: 'home',
    availablePlayers: squad,
    selectedPlayerIds: squad.map((p) => p.id),
    gameStatus: 'notStarted',
    timeElapsedInSeconds: 0,
    completedIntervalDurations: [],
    homeScore: 0,
    awayScore: 0,
    isPlayed: false,
    gameEvents: [],
  });
  let game: AppState = withPlan ? { ...base, ...buildReapplyPatch(base, plan, plan.games[0], squad).patch! } : base;
  game = { ...game, ...over };
  const saves: AppState[] = [];
  const deps: AfterRecordDeps = {
    getGame: jest.fn(async () => game),
    saveGame: jest.fn(async (_id, g) => {
      game = g;
      saves.push(g);
      return g;
    }),
    getMasterRoster: jest.fn(async () => squad),
    getPlanLink: jest.fn(async () => (withPlan ? { planId: plan.id, planGameId: plan.games[0].id } : null)),
    getPlan: jest.fn(async () => plan),
  };
  return { deps, saves, stored: () => game };
}

const open = async (deps: AfterRecordDeps, props: Partial<React.ComponentProps<typeof AfterRecordModal>> = {}) => {
  const utils = render(<AfterRecordModal gameId="g" userId="u" onClose={jest.fn()} deps={deps} {...props} />);
  await waitFor(() => expect(screen.getByTestId('after-record-header')).toBeInTheDocument());
  return utils;
};

const addGoal = async (scorer: string, assist: string | null) => {
  fireEvent.click(screen.getByTestId('after-record-add-goal'));
  const sheet = screen.getByTestId('after-record-goal-sheet');
  expect(within(sheet).getByText('Who scored?')).toBeInTheDocument();
  await act(async () => {
    fireEvent.click(within(sheet).getByRole('button', { name: scorer }));
  });
  const sheet2 = screen.getByTestId('after-record-goal-sheet');
  expect(within(sheet2).getByText('Who assisted?')).toBeInTheDocument();
  await act(async () => {
    fireEvent.click(assist ? within(sheet2).getByRole('button', { name: assist }) : within(sheet2).getByTestId('after-record-no-assist'));
  });
};

beforeEach(() => jest.clearAllMocks());

describe('AfterRecordModal', () => {
  it('opens on the finish screen with a 0–0 score counted from no goals', async () => {
    const { deps } = makeDeps();
    await open(deps);
    expect(screen.getByText('Finish this game')).toBeInTheDocument();
    expect(screen.getByTestId('after-record-score')).toHaveTextContent('0–0');
    expect(screen.getByTestId('after-record-squad-line')).toHaveTextContent('10 players took part');
    expect(screen.getByText('The match is marked as played when you press Done.')).toBeInTheDocument();
  });

  /** @critical drafts: saved at once, still notStarted, isPlayed false, no score written */
  it('saves a goal at once as a draft that counts nowhere', async () => {
    const { deps, stored } = makeDeps();
    await open(deps);
    await addGoal('Siiri', 'Aino');
    await waitFor(() => expect(deps.saveGame).toHaveBeenCalled());
    const g = stored();
    expect(g.gameStatus).toBe('notStarted');
    expect(g.isPlayed).toBe(false);
    expect(g.homeScore).toBe(0);
    expect(g.awayScore).toBe(0);
    expect(g.gameEvents).toEqual([
      expect.objectContaining({ type: 'goal', time: 0, timeUnknown: true, scorerId: 'p5', assisterId: 'p6' }),
    ]);
    // The header follows the goals at once.
    expect(screen.getByTestId('after-record-score')).toHaveTextContent('1–0');
    const row = screen.getByTestId('after-record-goal-row');
    expect(row).toHaveTextContent('Siiri');
    expect(row).toHaveTextContent('Assist: Aino');
  });

  it('"Not known" saves the goal at once with no assist step', async () => {
    const { deps, stored } = makeDeps();
    await open(deps);
    fireEvent.click(screen.getByTestId('after-record-add-goal'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('after-record-unknown-scorer'));
    });
    expect(screen.queryByTestId('after-record-goal-sheet')).not.toBeInTheDocument();
    await waitFor(() => expect(stored().gameEvents).toHaveLength(1));
    expect(stored().gameEvents[0].scorerId).toBeUndefined();
    expect(screen.getByTestId('after-record-goal-row')).toHaveTextContent('Scorer not known');
  });

  it('leaves the scorer out of the assist choices', async () => {
    const { deps } = makeDeps();
    await open(deps);
    fireEvent.click(screen.getByTestId('after-record-add-goal'));
    fireEvent.click(within(screen.getByTestId('after-record-goal-sheet')).getByRole('button', { name: 'Siiri' }));
    const sheet = screen.getByTestId('after-record-goal-sheet');
    expect(within(sheet).queryByRole('button', { name: 'Siiri' })).not.toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Aino' })).toBeInTheDocument();
  });

  /** @critical "−" stops at zero (it removes only untimed opponent goals) */
  it('steps the opponent goals and never below zero', async () => {
    const { deps, stored } = makeDeps();
    await open(deps);
    const minus = screen.getByTestId('after-record-opponent-minus');
    expect(minus).toBeDisabled();
    await act(async () => {
      fireEvent.click(screen.getByTestId('after-record-opponent-plus'));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('after-record-opponent-plus'));
    });
    expect(screen.getByTestId('after-record-opponent-count')).toHaveTextContent('2');
    // A colour of its own (it was near-black on navy on a phone in light mode).
    expect(screen.getByTestId('after-record-opponent-count')).toHaveClass('text-ink');
    expect(screen.getByTestId('after-record-score')).toHaveTextContent('0–2');
    await act(async () => {
      fireEvent.click(minus);
    });
    await waitFor(() => expect(stored().gameEvents).toHaveLength(1));
    expect(stored().gameEvents[0]).toMatchObject({ type: 'opponentGoal', time: 0, timeUnknown: true });
    expect(screen.getByTestId('after-record-opponent-count')).toHaveTextContent('1');
  });

  /** @critical Valmis: gameEnd, played, score from goals by homeOrAway, squad written, toast, callbacks */
  it('"Done" records the match: gameEnd, played, score by home/away, squad, then closes', async () => {
    const { deps, stored } = makeDeps({ homeOrAway: 'away' });
    const onClose = jest.fn();
    const onRecorded = jest.fn();
    await open(deps, { onClose, onRecorded });
    await addGoal('Siiri', null);
    await act(async () => {
      fireEvent.click(screen.getByTestId('after-record-opponent-plus'));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('after-record-done'));
    });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const g = stored();
    expect(g.gameStatus).toBe('gameEnd');
    expect(g.isPlayed).toBe(true);
    // Away: our goal is the away score.
    expect(g.homeScore).toBe(1);
    expect(g.awayScore).toBe(1);
    expect(g.selectedPlayerIds).toEqual(squad.map((p) => p.id));
    expect(onRecorded).toHaveBeenCalledWith('g');
    expect(mockShowToast).toHaveBeenCalledWith('Match saved', 'success');
  });

  it('records 0–0 when nothing was entered', async () => {
    const { deps, stored } = makeDeps();
    await open(deps);
    await act(async () => {
      fireEvent.click(screen.getByTestId('after-record-done'));
    });
    await waitFor(() => expect(stored().gameStatus).toBe('gameEnd'));
    expect(stored()).toMatchObject({ isPlayed: true, homeScore: 0, awayScore: 0 });
  });

  it('keeps a scorer in the squad when the coach unticks them', async () => {
    const { deps, stored } = makeDeps();
    await open(deps);
    await addGoal('Siiri', null);
    fireEvent.click(screen.getByTestId('after-record-squad-change'));
    const sheet = screen.getByTestId('after-record-squad-sheet');
    // Untick Siiri (the scorer) and Leo.
    fireEvent.click(within(sheet).getByText('Siiri'));
    fireEvent.click(within(sheet).getByText('Leo'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('after-record-squad-save'));
    });
    await waitFor(() => expect(stored().selectedPlayerIds).toHaveLength(9));
    expect(stored().selectedPlayerIds).toContain('p5');
    expect(stored().selectedPlayerIds).not.toContain('p9');
    expect(screen.getByTestId('after-record-squad-line')).toHaveTextContent('9 players took part');
  });

  it('shows the plan\'s minutes, and "not in the squad" for a player taken out', async () => {
    const { deps } = makeDeps({}, true);
    await open(deps);
    fireEvent.click(screen.getByTestId('after-record-planned-toggle'));
    const rows = screen.getAllByTestId('after-record-planned-row');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]).toHaveTextContent(/\d+ min/);
    const name = rows[0].firstElementChild?.textContent ?? '';

    fireEvent.click(screen.getByTestId('after-record-squad-change'));
    fireEvent.click(within(screen.getByTestId('after-record-squad-sheet')).getByText(name));
    await act(async () => {
      fireEvent.click(screen.getByTestId('after-record-squad-save'));
    });
    expect(screen.getAllByTestId('after-record-planned-row')[0]).toHaveTextContent(`${name}not in the squad`);
  });

  it('has no planned section without a plan', async () => {
    const { deps } = makeDeps();
    await open(deps);
    expect(screen.queryByTestId('after-record-planned')).not.toBeInTheDocument();
  });

  it('an already recorded match keeps its record while edited, and drops the "marked as played" line', async () => {
    const { deps, stored } = makeDeps({ gameStatus: 'gameEnd', isPlayed: true });
    await open(deps);
    expect(screen.queryByText('The match is marked as played when you press Done.')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('after-record-opponent-plus'));
    });
    await waitFor(() => expect(stored().awayScore).toBe(1));
    expect(stored()).toMatchObject({ gameStatus: 'gameEnd', isPlayed: true });
  });
});
