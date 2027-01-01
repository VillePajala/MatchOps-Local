/**
 * The finish screen's Goals card with the real match state behind it (reducer, score
 * rule, toasts): every rule the owner decided for it, as the coach meets it.
 * @critical
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { GoalsCard } from '../GoalsCard';
import { useTimerManagement } from '@/components/HomePage/hooks/useTimerManagement';
import { ToastProvider } from '@/contexts/ToastProvider';
import { gameSessionReducer, initialGameSessionStatePlaceholder, type GameSessionState } from '@/hooks/useGameSessionReducer';
import { __resetModalHardwareBackForTests, useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { OPPONENT_GOAL_DOUBLE_TAP_MS } from '@/config/constants';
import type { GameEvent, Player } from '@/types';
import { AndroidBackHistory } from '../../../../../tests/utils/androidBackHistory';
import { scoreText } from '../../../../../tests/utils/scoreText';

const mockT = (key: string, fallback?: string, options?: Record<string, unknown>) =>
  (fallback ?? key).replace(/\{\{(\w+)\}\}/g, (_m, n: string) => String(options?.[n] ?? ''));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT, i18n: { language: 'en' } }) }));
jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: { debug: jest.fn(), log: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock('@/hooks/useGameTimer', () => ({
  useGameTimer: () => ({ timeElapsedInSeconds: 0, isTimerRunning: false, subAlertLevel: 'none', lastSubConfirmationTimeSeconds: 0 }),
}));

const squad: Player[] = [
  { id: 'p1', name: 'Lumi Aalto' },
  { id: 'p2', name: 'Eetu Kallio', nickname: 'Eetu' },
  { id: 'p3', name: 'Helmi Niemi' },
];
const g = (id: string, time: number, more: Partial<GameEvent> = {}): GameEvent => ({ id, type: 'goal', time, ...more });
const opp = (id: string, time: number): GameEvent => ({ id, type: 'opponentGoal', time, scorerId: 'opponent' });

let state: GameSessionState;
const closeScreen = jest.fn();
const none: Player[] = [];

interface Options {
  players?: Player[];
  masterRoster?: Player[];
  nameStyle?: 'full' | 'nickname';
  onDelete?: () => Promise<boolean>;
}
function Screen({ initial, players = squad, masterRoster = none, nameStyle, onDelete }: Options & { initial: Partial<GameSessionState> }) {
  const [session, dispatch] = React.useReducer(gameSessionReducer, { ...initialGameSessionStatePlaceholder, homeOrAway: 'home', ...initial });
  React.useEffect(() => { state = session; });
  const { goalCardActions } = useTimerManagement({
    gameSessionState: session, dispatchGameSession: dispatch, currentGameId: 'game', setIsGameStatsModalOpen: jest.fn(), setIsPlayerAssessmentModalOpen: jest.fn(),
  });
  useModalHardwareBack(true, closeScreen);
  return (
    <GoalsCard
      gameEvents={session.gameEvents}
      players={players}
      masterRoster={masterRoster}
      homeScore={session.homeScore}
      awayScore={session.awayScore}
      homeOrAway={session.homeOrAway}
      nameStyle={nameStyle}
      actions={goalCardActions}
      onUpdateGoal={(event) => dispatch({ type: 'UPDATE_GAME_EVENT', payload: event })}
      onDeleteGoal={onDelete ?? (async (id) => {
        const goal = session.gameEvents.find((e) => e.id === id);
        if (goal) dispatch({ type: 'DELETE_GAME_EVENT_WITH_SCORE', payload: goal });
        return true;
      })}
    />
  );
}

let h: AndroidBackHistory;
/** The clock stands still between taps, so a test decides how far apart they are. */
let clock = 0;
let view: ReturnType<typeof render>;
const show = (initial: Partial<GameSessionState>, options: Options = {}) => {
  view = render(<ToastProvider><Screen initial={initial} {...options} /></ToastProvider>);
};
beforeEach(() => {
  closeScreen.mockClear();
  clock = new Date(2026, 11, 12, 12).getTime();
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  __resetModalHardwareBackForTests();
  h = new AndroidBackHistory().install();
});
afterEach(() => {
  view.unmount();
  h.uninstall();
  __resetModalHardwareBackForTests();
});

/** A deliberate tap: half a second after the one before. */
const tap = (el: Element) => { clock += 500; return h.tap(el); };
/** The second half of a double tap: 250 ms after the first. */
const tapAgain = (el: Element) => { clock += 250; return h.tap(el); };
const tapName = (name: string) => tap(screen.getByRole('button', { name }));
const rows = () => screen.queryAllByTestId('goal-row').map((row) => row.textContent);
const score = () => `${state.homeScore}-${state.awayScore}`;
const undo = () => screen.queryByRole('button', { name: 'Undo' });
const openRow = (index: number) => tap(within(screen.getAllByTestId('goal-row')[index]).getAllByRole('button')[0]);
const typeTime = (value: string) => act(async () => { fireEvent.change(screen.getByTestId('goal-time'), { target: { value } }); });

const live = { gameStatus: 'inProgress' as const, timeElapsedInSeconds: 1990.4 };
const ended = { gameStatus: 'gameEnd' as const, timeElapsedInSeconds: 3000 };

describe('rule 1: the log and the score stay in step', () => {
  it('a missing goal of ours fills the gap; the next one raises the score', async () => {
    show({ ...live, homeScore: 2, awayScore: 0, gameEvents: [g('a', 60, { scorerId: 'p1' })] });
    expect(screen.getByTestId('goals-mismatch')).toHaveTextContent(scoreText('Score 2–0, goals logged 1–0'));
    await tap(screen.getByTestId('goals-add'));
    await tapName('Helmi Niemi');
    await tap(screen.getByTestId('goal-no-assist'));
    expect(score()).toBe('2-0');
    expect(state.gameEvents).toHaveLength(2);
    expect(screen.queryByTestId('goals-mismatch')).not.toBeInTheDocument();

    await tap(screen.getByTestId('goals-add'));
    await tapName('Helmi Niemi');
    expect(score()).toBe('3-0');
  });

  it('the same for the opponent, in an away game', async () => {
    show({ ...live, homeOrAway: 'away', homeScore: 1, awayScore: 0, gameEvents: [] });
    await tap(screen.getByTestId('goals-add-opponent'));
    expect(score()).toBe('1-0');
    clock += OPPONENT_GOAL_DOUBLE_TAP_MS;
    await tap(screen.getByTestId('goals-add-opponent'));
    expect(score()).toBe('2-0');
  });

  it('undoing a filled gap opens the gap again, it does not lower the score', async () => {
    show({ ...live, homeScore: 1, awayScore: 0, gameEvents: [] });
    await tap(screen.getByTestId('goals-add'));
    await tap(screen.getByTestId('goal-scorer-unknown'));
    expect(score()).toBe('1-0');
    await tap(undo()!);
    expect(score()).toBe('1-0');
    expect(state.gameEvents).toEqual([]);
  });

  it('names both scores home team first in an away game, and fixes the score only after a question', async () => {
    show({ ...live, homeOrAway: 'away', homeScore: 1, awayScore: 3, gameEvents: [g('a', 60)] });
    expect(screen.getByTestId('goals-mismatch')).toHaveTextContent(scoreText('Score 1–3, goals logged 0–1'));
    await tap(screen.getByTestId('goals-fix-score'));
    expect(score()).toBe('1-3');
    await tapName('Change score');
    expect(score()).toBe('0-1');
  });
});

describe('rule 2: the goal is saved when the scorer is tapped', () => {
  it.each(['back', 'X', 'outside'] as const)('closing "Who assisted?" with %s means no assist', async (way) => {
    show({ ...live, homeScore: 0, awayScore: 0, gameEvents: [] });
    await tap(screen.getByTestId('goals-add'));
    expect(screen.getByText('New goal · 33:10')).toBeInTheDocument();
    expect(state.gameEvents).toHaveLength(0);
    await tapName('Lumi Aalto');
    expect(state.gameEvents).toEqual([expect.objectContaining({ type: 'goal', scorerId: 'p1', time: 1990.4 })]);
    expect(score()).toBe('1-0');
    // The scorer cannot assist their own goal.
    expect(within(screen.getByTestId('goal-assist-names')).queryByRole('button', { name: 'Lumi Aalto' })).not.toBeInTheDocument();

    const sheet = screen.getByTestId('goal-assist-sheet');
    if (way === 'back') await h.userBack();
    else await tap(way === 'X' ? within(sheet).getByRole('button', { name: 'Close' }) : sheet.parentElement!);
    expect(screen.queryByTestId('goal-assist-sheet')).not.toBeInTheDocument();
    expect(state.gameEvents).toHaveLength(1);
    expect(state.gameEvents[0].assisterId).toBeUndefined();
    expect(closeScreen).not.toHaveBeenCalled();
  });

  it('closing "Who scored?" logs nothing', async () => {
    show({ ...live, homeScore: 0, awayScore: 0, gameEvents: [] });
    await tap(screen.getByTestId('goals-add'));
    await h.userBack();
    expect(screen.queryByTestId('goal-scorer-sheet')).not.toBeInTheDocument();
    expect(state.gameEvents).toEqual([]);
    expect(undo()).toBeNull();
    expect(closeScreen).not.toHaveBeenCalled();
  });

  it('"Change" corrects the scorer of the same goal', async () => {
    show({ ...live, homeScore: 0, awayScore: 0, gameEvents: [] });
    await tap(screen.getByTestId('goals-add'));
    await tapName('Lumi Aalto');
    await tap(screen.getByTestId('goal-change-scorer'));
    await tapName('Helmi Niemi');
    await tapName('Eetu Kallio');
    expect(state.gameEvents).toEqual([expect.objectContaining({ scorerId: 'p3', assisterId: 'p2' })]);
    expect(score()).toBe('1-0');
  });
});

describe('rule 3: undo', () => {
  it('comes after the last step, never over a sheet, and takes back the goal and its point', async () => {
    show({ ...live, homeScore: 0, awayScore: 0, gameEvents: [] });
    await tap(screen.getByTestId('goals-add'));
    await tapName('Lumi Aalto');
    expect(undo()).toBeNull();
    await tapName('Helmi Niemi');
    expect(screen.getByText('Goal logged')).toBeInTheDocument();
    await tap(undo()!);
    expect(state.gameEvents).toEqual([]);
    expect(score()).toBe('0-0');
  });

  it('goes away when the next sheet opens', async () => {
    show({ ...live, homeScore: 0, awayScore: 0, gameEvents: [] });
    await tap(screen.getByTestId('goals-add-opponent'));
    expect(undo()).toBeInTheDocument();
    await tap(screen.getByTestId('goals-add'));
    expect(undo()).toBeNull();
  });

  it('a deleted goal goes at once and comes back to its place with its score', async () => {
    const events = [g('a', 0, { timeUnknown: true, scorerId: 'p1' }), g('b', 0, { timeUnknown: true, scorerId: 'p2', assisterId: 'p3' }), g('c', 0, { timeUnknown: true, scorerId: 'p3' })];
    show({ ...ended, homeScore: 3, awayScore: 1, gameEvents: events });
    await openRow(1);
    await tap(screen.getByTestId('goal-delete'));
    expect(state.gameEvents.map((e) => e.id)).toEqual(['a', 'c']);
    expect(score()).toBe('2-1');
    await tap(undo()!);
    expect(state.gameEvents).toEqual(events);
    expect(score()).toBe('3-1');
  });

  it('is not offered when the screen closed before the delete was done', async () => {
    let done: (ok: boolean) => void = () => undefined;
    const Host = () => {
      const [open, setOpen] = React.useState(true);
      return (
        <ToastProvider>
          <button type="button" onClick={() => setOpen(false)}>Done</button>
          {open && (
            <Screen
              initial={{ ...ended, homeScore: 1, awayScore: 0, gameEvents: [g('a', 60, { scorerId: 'p1' })] }}
              onDelete={() => new Promise((resolve) => { done = resolve; })}
            />
          )}
        </ToastProvider>
      );
    };
    view = render(<Host />);
    await openRow(0);
    await tap(screen.getByTestId('goal-delete'));
    await tapName('Done');
    await act(async () => done(true));
    expect(screen.queryByText('Goal deleted')).not.toBeInTheDocument();
    expect(undo()).toBeNull();
  });

  it('a delete that fails says so and offers no undo', async () => {
    show({ ...ended, homeScore: 1, awayScore: 0, gameEvents: [g('a', 60, { scorerId: 'p1' })] }, { onDelete: async () => false });
    await openRow(0);
    await tap(screen.getByTestId('goal-delete'));
    expect(await screen.findByText(/could not be deleted/)).toBeInTheDocument();
    expect(undo()).toBeNull();
    expect(rows()).toHaveLength(1);
  });
});

describe('rule 4: the double-tap guard on "Opponent +1"', () => {
  it('two taps in a row are one goal', async () => {
    show({ ...live, homeScore: 0, awayScore: 0, gameEvents: [] });
    await tap(screen.getByTestId('goals-add-opponent'));
    await tap(screen.getByTestId('goals-add-opponent'));
    expect(state.gameEvents).toHaveLength(1);
    expect(score()).toBe('0-1');
  });
});

describe('a double tap answers only one question', () => {
  it.each([
    ['a name', () => screen.getByRole('button', { name: 'Helmi Niemi' })],
    ['"No assist"', () => screen.getByTestId('goal-no-assist')],
  ])('a second tap on the scorer does not pick %s', async (_what, under) => {
    show({ ...live, homeScore: 0, awayScore: 0, gameEvents: [] });
    await tap(screen.getByTestId('goals-add'));
    await tapName('Lumi Aalto');
    await tapAgain(under());
    expect(screen.getByTestId('goal-assist-sheet')).toBeInTheDocument();
    expect(state.gameEvents).toEqual([expect.objectContaining({ scorerId: 'p1' })]);
    expect(state.gameEvents[0].assisterId).toBeUndefined();
    // A deliberate tap right after that counts.
    await tap(under());
    expect(screen.queryByTestId('goal-assist-sheet')).not.toBeInTheDocument();
  });

  it.each([
    ['a name', () => screen.getByRole('button', { name: 'Helmi Niemi' })],
    ['"Not known"', () => screen.getByTestId('goal-scorer-unknown')],
  ])('a second tap on "Goal for us" does not pick %s', async (_what, under) => {
    show({ ...live, homeScore: 0, awayScore: 0, gameEvents: [] });
    await tap(screen.getByTestId('goals-add'));
    await tapAgain(under());
    expect(screen.getByTestId('goal-scorer-sheet')).toBeInTheDocument();
    expect(state.gameEvents).toEqual([]);
  });

  it('the same when a scorer is added to a goal in the list', async () => {
    show({ ...ended, homeScore: 1, awayScore: 0, gameEvents: [g('a', 60)] });
    await tapName('Add scorer');
    await tapName('Lumi Aalto');
    await tapAgain(screen.getByRole('button', { name: 'Helmi Niemi' }));
    expect(state.gameEvents[0]).toMatchObject({ scorerId: 'p1' });
    expect(state.gameEvents[0].assisterId).toBeUndefined();
  });
});

describe('a double tap on a name in the edit sheet\'s picker', () => {
  const sheet = () => within(screen.getByTestId('goal-edit-sheet'));
  it.each([
    ['Delete goal', () => screen.getByTestId('goal-delete')],
    ['Save', () => screen.getByTestId('goal-save')],
    ['Cancel', () => sheet().getByRole('button', { name: 'Cancel' })],
    ['X', () => sheet().getByRole('button', { name: 'Close' })],
    ['a row', () => screen.getByTestId('goal-pick-assister')],
  ])('never lands on %s when the sheet comes back', async (_what, under) => {
    const before = g('a', 60, { scorerId: 'p1' });
    show({ ...ended, homeScore: 1, awayScore: 0, gameEvents: [before] });
    await openRow(0);
    await tap(screen.getByTestId('goal-pick-scorer'));
    await tapName('Helmi Niemi');
    await tapAgain(under());
    expect(screen.getByTestId('goal-pick-scorer')).toHaveTextContent('Helmi Niemi');
    expect(state.gameEvents).toEqual([before]);
    // A deliberate tap right after that counts.
    await tap(under());
    expect(screen.queryByTestId('goal-edit-sheet')).not.toBeInTheDocument();
  });
});

describe('"Change" after the match, where the coach gives the time', () => {
  const backToScorer = async (time: string) => {
    show({ ...ended, homeScore: 0, awayScore: 0, gameEvents: [] });
    await tap(screen.getByTestId('goals-add'));
    await tapName('Lumi Aalto');
    await tap(screen.getByTestId('goal-change-scorer'));
    await typeTime(time);
  };
  const close = (way: 'back' | 'X') => (way === 'back'
    ? h.userBack()
    : tap(within(screen.getByTestId('goal-scorer-sheet')).getByRole('button', { name: 'Close' })));

  it.each(['back', 'X'] as const)('a time typed there is saved when the sheet is closed with %s', async (way) => {
    await backToScorer('2341');
    await close(way);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(state.gameEvents).toEqual([expect.objectContaining({ scorerId: 'p1', time: 1421 })]);
    expect(state.gameEvents[0].timeUnknown).toBeUndefined();
    expect(score()).toBe('1-0');
    await tap(undo()!);
    expect(state.gameEvents).toEqual([]);
  });

  it.each(['back', 'X'] as const)('a wrong one is said first; closing again with %s keeps the goal as it was', async (way) => {
    await backToScorer('2375');
    await close(way);
    expect(screen.getByRole('alert')).toHaveTextContent('Write the time like this: 23:41.');
    await close(way);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(state.gameEvents).toEqual([expect.objectContaining({ scorerId: 'p1', timeUnknown: true })]);
    expect(closeScreen).not.toHaveBeenCalled();
    expect(h.exited).toBe(false);
  });
});

describe('rules 5 and 6: the time', () => {
  it('after the match the coach gives the time; the colon comes by itself', async () => {
    show({ ...ended, homeScore: 0, awayScore: 0, gameEvents: [] });
    await tap(screen.getByTestId('goals-add'));
    expect(screen.getByText('New goal · match ended')).toBeInTheDocument();
    await typeTime('2341');
    expect(screen.getByTestId('goal-time')).toHaveValue('23:41');
    await tapName('Lumi Aalto');
    expect(state.gameEvents[0]).toMatchObject({ time: 1421, scorerId: 'p1' });
    expect(state.gameEvents[0].timeUnknown).toBeUndefined();
  });

  it('left empty, the goal has no minute instead of the match\'s end time', async () => {
    show({ ...ended, homeScore: 0, awayScore: 0, gameEvents: [] });
    await tap(screen.getByTestId('goals-add'));
    await tapName('Lumi Aalto');
    await tap(screen.getByTestId('goal-no-assist'));
    expect(state.gameEvents[0]).toMatchObject({ time: 0, timeUnknown: true });
    expect(rows()).toEqual(['–Lumi Aalto']);
  });

  it('a wrong time saves nothing and says what is wrong', async () => {
    show({ ...ended, homeScore: 0, awayScore: 0, gameEvents: [] });
    await tap(screen.getByTestId('goals-add'));
    await typeTime('2375');
    await tapName('Lumi Aalto');
    expect(screen.getByRole('alert')).toHaveTextContent('Write the time like this: 23:41.');
    expect(screen.getByTestId('goal-time')).toHaveAttribute('aria-invalid', 'true');
    expect(state.gameEvents).toEqual([]);
  });

  it('an opponent goal after the match has no minute until the coach gives one', async () => {
    show({ ...ended, homeScore: 0, awayScore: 0, gameEvents: [] });
    await tap(screen.getByTestId('goals-add-opponent'));
    expect(rows()).toEqual(["–Opponent's goal"]);
    await openRow(0);
    expect(screen.queryByTestId('goal-pick-scorer')).not.toBeInTheDocument();
    await typeTime('1205');
    await tap(screen.getByTestId('goal-save'));
    expect(state.gameEvents[0]).toMatchObject({ type: 'opponentGoal', time: 725, scorerId: 'opponent' });
    expect(rows()).toEqual(["12:05Opponent's goal"]);
  });

  it('goals without a minute come after the timed ones', () => {
    show({ ...ended, homeScore: 2, awayScore: 1, gameEvents: [g('a', 0, { timeUnknown: true, scorerId: 'p1' }), opp('o', 900), g('b', 300, { scorerId: 'p2' })] });
    expect(rows()).toEqual(['05:00Eetu Kallio', "15:00Opponent's goal", '–Lumi Aalto']);
  });
});

describe('editing a goal', () => {
  it('an untouched time keeps its fractions; a cleared one becomes "not known"', async () => {
    show({ ...ended, homeScore: 1, awayScore: 0, gameEvents: [g('a', 725.46, { scorerId: 'p1' })] });
    await openRow(0);
    await tap(screen.getByTestId('goal-pick-assister'));
    await tapName('Helmi Niemi');
    await tap(screen.getByTestId('goal-save'));
    expect(state.gameEvents[0]).toMatchObject({ time: 725.46, scorerId: 'p1', assisterId: 'p3' });
    await openRow(0);
    await typeTime('');
    await tap(screen.getByTestId('goal-save'));
    expect(state.gameEvents[0]).toMatchObject({ time: 0, timeUnknown: true, assisterId: 'p3' });
  });

  it('a wrong time keeps the sheet open and the goal as it was', async () => {
    show({ ...ended, homeScore: 1, awayScore: 0, gameEvents: [g('a', 60, { scorerId: 'p1' })] });
    await openRow(0);
    await typeTime('1299');
    await tap(screen.getByTestId('goal-save'));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(state.gameEvents[0].time).toBe(60);
  });

  it('back steps from the picker to the edit sheet, then closes that, and never the screen', async () => {
    show({ ...ended, homeScore: 1, awayScore: 0, gameEvents: [g('a', 60, { scorerId: 'p1' })] });
    await openRow(0);
    await tap(screen.getByTestId('goal-pick-scorer'));
    await h.userBack();
    expect(screen.getByTestId('goal-edit-sheet')).toBeInTheDocument();
    await h.userBack();
    expect(screen.queryByTestId('goal-edit-sheet')).not.toBeInTheDocument();
    expect(closeScreen).not.toHaveBeenCalled();
    expect(h.exited).toBe(false);
  });

  it('an unsaved change survives a tap outside', async () => {
    show({ ...ended, homeScore: 1, awayScore: 0, gameEvents: [g('a', 60, { scorerId: 'p1' })] });
    await openRow(0);
    await typeTime('200');
    await tap(screen.getByTestId('goal-edit-sheet').parentElement!);
    expect(screen.getByTestId('goal-edit-sheet')).toBeInTheDocument();
  });

  it('a scorer who was the assister loses the assist', async () => {
    show({ ...ended, homeScore: 1, awayScore: 0, gameEvents: [g('a', 60, { scorerId: 'p1', assisterId: 'p2' })] });
    await openRow(0);
    await tap(screen.getByTestId('goal-pick-scorer'));
    await tapName('Eetu Kallio');
    await tap(screen.getByTestId('goal-save'));
    expect(state.gameEvents[0]).toMatchObject({ scorerId: 'p2' });
    expect(state.gameEvents[0].assisterId).toBeUndefined();
  });

  it('an unknown scorer stays unknown unless one is picked, and "Add scorer" names it at once', async () => {
    show({ ...ended, homeScore: 1, awayScore: 0, gameEvents: [g('a', 60)] });
    expect(rows()).toEqual(['01:00Scorer not knownAdd scorer']);
    await openRow(0);
    await typeTime('200');
    await tap(screen.getByTestId('goal-save'));
    expect(state.gameEvents[0]).toMatchObject({ time: 120 });
    expect(state.gameEvents[0].scorerId).toBeUndefined();
    await tapName('Add scorer');
    await tapName('Lumi Aalto');
    expect(state.gameEvents[0].scorerId).toBe('p1');
    await tapName('Helmi Niemi');
    expect(state.gameEvents[0]).toMatchObject({ scorerId: 'p1', assisterId: 'p3' });
    expect(score()).toBe('1-0');
  });
});

describe('"Add scorer" with the wrong name', () => {
  it('"Change" and "Not known" take the scorer away again', async () => {
    show({ ...ended, homeScore: 1, awayScore: 0, gameEvents: [g('a', 60)] });
    await tapName('Add scorer');
    await tapName('Lumi Aalto');
    await tap(screen.getByTestId('goal-change-scorer'));
    expect(screen.getByRole('button', { name: 'Lumi Aalto' })).toHaveAttribute('aria-pressed', 'true');
    await tap(screen.getByTestId('goal-scorer-unknown'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(state.gameEvents[0].scorerId).toBeUndefined();
    expect(rows()).toEqual(['01:00Scorer not knownAdd scorer']);
    expect(score()).toBe('1-0');
  });

  it('keeps a known assister, as the edit sheet does', async () => {
    show({ ...ended, homeScore: 1, awayScore: 0, gameEvents: [g('a', 60, { assisterId: 'p3' })] });
    await tapName('Add scorer');
    await tap(screen.getByTestId('goal-scorer-unknown'));
    expect(state.gameEvents[0]).toMatchObject({ assisterId: 'p3' });
  });
});

describe('rule 7: an opponent\'s own goal', () => {
  it('is "Not known" with a line that says so, and asks for no assist', async () => {
    show({ ...live, homeScore: 0, awayScore: 0, gameEvents: [] });
    await tap(screen.getByTestId('goals-add'));
    expect(screen.getByText('Choose this if the opponent scored an own goal.')).toBeInTheDocument();
    await tap(screen.getByTestId('goal-scorer-unknown'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(state.gameEvents).toEqual([expect.objectContaining({ type: 'goal', time: 1990.4 })]);
    expect(state.gameEvents[0].scorerId).toBeUndefined();
    expect(score()).toBe('1-0');
  });
});

describe('the list', () => {
  it('leaves out notes, which are not goals', () => {
    show({ ...ended, homeScore: 1, awayScore: 0, gameEvents: [g('a', 60, { scorerId: 'p1' }), { id: 'n', type: 'note', time: 30, text: 'Hyvä alku' } as GameEvent] });
    expect(rows()).toEqual(['01:00Lumi Aalto']);
  });

  it('names a scorer who has left the squad, and follows the name setting', () => {
    show(
      { ...ended, homeScore: 2, awayScore: 0, gameEvents: [g('a', 60, { scorerId: 'gone' }), g('b', 90, { scorerId: 'p2', assisterId: 'p1' })] },
      { masterRoster: [{ id: 'gone', name: 'Siiri Salo' }], nameStyle: 'nickname' },
    );
    expect(rows()).toEqual(['01:00Siiri Salo', '01:30EetuAssist: Lumi Aalto']);
  });

  it('says when there are no goals', () => {
    show({ ...ended, homeScore: 0, awayScore: 0, gameEvents: [] });
    expect(screen.getByText('No goals recorded.')).toBeInTheDocument();
  });

  it('a squad of one is asked for no assister', async () => {
    show({ ...live, homeScore: 0, awayScore: 0, gameEvents: [] }, { players: [squad[0]] });
    await tap(screen.getByTestId('goals-add'));
    await tapName('Lumi Aalto');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(undo()).toBeInTheDocument();
  });
});
