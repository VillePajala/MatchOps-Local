import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { session } from '../../../tests/fixtures/training';
import ActiveClock, { attachCandidates } from '../ActiveClock';
import ActiveClockRow from '../ActiveClockRow';
import TrainingShortcuts from '../TrainingShortcuts';
import { finishActiveTime, pauseActive, resumeActive, startActiveTime, type ActiveTimeRecord } from '../activeTime';

const mockT = ((key: string, fallback?: string | Record<string, unknown>, options?: Record<string, unknown>) => {
  const text = typeof fallback === 'string' ? fallback : key;
  const vars = typeof fallback === 'object' ? fallback : options;
  if (!vars) return text;
  return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(vars[name] ?? ''));
}) as unknown as TFunction;

/** The saved measurements: an in-memory list; save returns what it stored. */
const mockStore: { records: ActiveTimeRecord[]; fail: boolean; failIds: Set<string> } = { records: [], fail: false, failIds: new Set() };
const mockSave = jest.fn(async (r: ActiveTimeRecord) => {
  if (mockStore.fail || mockStore.failIds.has(r.id)) return null;
  mockStore.records = [r, ...mockStore.records.filter((x) => x.id !== r.id)];
  return r;
});
jest.mock('../useActiveTime', () => ({
  ...jest.requireActual('../liveActiveTime'),
  useActiveTimeRecords: () => ({ records: mockStore.records, isLoading: false, save: mockSave }),
}));
const mockSessions = [
  session({ id: 'ts_today', date: '2026-12-18', startTime: '17:30', status: 'planned', theme: 'Syötöt' }),
  session({ id: 'ts_yesterday', date: '2026-12-17', startTime: '17:30', status: 'done', theme: 'Laukaukset' }),
];
jest.mock('../useTrainingSessions', () => ({ useTrainingSessions: () => ({ sessions: mockSessions }) }));
jest.mock('@/hooks/useTeamQueries', () => ({ useTeamsQuery: () => ({ data: [] }) }));
const mockToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: mockToast }) }));
import { __resetModalHardwareBackForTests } from '@/hooks/useModalHardwareBack';

const minutes = (n: number) =>
  act(() => {
    jest.advanceTimersByTime(n * 60_000);
  });

let historySpies: jest.SpyInstance[] = [];
beforeEach(() => {
  jest.clearAllMocks();
  __resetModalHardwareBackForTests();
  historySpies = [
    jest.spyOn(window.history, 'pushState').mockImplementation(() => {}),
    jest.spyOn(window.history, 'back').mockImplementation(() => {}),
    jest.spyOn(window.history, 'go').mockImplementation(() => {}),
  ];
  mockStore.records = [];
  mockStore.fail = false;
  mockStore.failIds.clear();
  window.localStorage.removeItem('matchops.training.activeTime.clock');
  window.localStorage.removeItem('matchops.training.activeTime.length');
  jest.useFakeTimers({ now: new Date(2026, 11, 18, 17, 25) });
});
afterEach(() => {
  jest.useRealTimers();
  historySpies.forEach((x) => x.mockRestore());
});

/**
 * Final review S6 / owner D5: the screen stays on while the stand-alone clock measures (Tauko too, so
 * the pause reminder can buzz); the lock goes when the measurement stops and when the clock closes.
 * @critical
 */
describe('Aktiivinen aika: the screen stays on while it measures', () => {
  type FakeLock = { released: boolean; release: jest.Mock; addEventListener: jest.Mock };
  let locks: FakeLock[];
  beforeEach(() => {
    locks = [];
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: {
        request: jest.fn(async () => {
          const lock: FakeLock = {
            released: false,
            release: jest.fn(async () => {
              lock.released = true;
            }),
            addEventListener: jest.fn(),
          };
          locks.push(lock);
          return lock;
        }),
      },
    });
  });
  afterEach(() => {
    delete (navigator as unknown as { wakeLock?: unknown }).wakeLock;
  });
  const held = () => locks.filter((l) => !l.released).length;

  it('no lock on the setup; held from Aloita through Tauko; let go on Lopeta', async () => {
    render(<ActiveClock t={mockT} locale="en" onClose={jest.fn()} />);
    await act(async () => {});
    expect(locks).toHaveLength(0);
    await act(async () => fireEvent.click(screen.getByTestId('active-clock-start')));
    expect(held()).toBe(1);
    // Tauko keeps the screen on: the 3-minute reminder needs it.
    minutes(1);
    await act(async () => fireEvent.click(screen.getByTestId('active-clock-toggle')));
    expect(screen.getByTestId('active-clock-live')).toHaveAttribute('data-state', 'paused');
    minutes(4);
    expect(held()).toBe(1);
    fireEvent.click(screen.getByTestId('active-clock-stop'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Stop' })));
    expect(held()).toBe(0);
  });

  it('closing the clock while it measures lets the lock go (the measurement runs on)', async () => {
    const { unmount } = render(<ActiveClock t={mockT} locale="en" onClose={jest.fn()} />);
    await act(async () => fireEvent.click(screen.getByTestId('active-clock-start')));
    expect(held()).toBe(1);
    unmount();
    expect(held()).toBe(0);
    expect(window.localStorage.getItem('matchops.training.activeTime.clock')).not.toBeNull();
  });
});

describe('Aktiivinen aika without a plan (owner Q4, mock picture 14)', () => {
  /** @critical setup → running at once (r38 D6: one press, no waiting phase) → paused → Lopeta asks → summary; every Tauko counts (Q3). */
  it('measures from the setup to the summary', async () => {
    render(<ActiveClock t={mockT} locale="en" onClose={jest.fn()} />);
    expect(screen.getByTestId('active-clock-setup')).toBeInTheDocument();
    // No age group: the 80 % target with the Palloliitto line.
    expect(screen.getByTestId('active-palloliitto')).toBeInTheDocument();
    fireEvent.click(screen.getAllByTestId('active-length')[0]);
    expect(screen.getByTestId('active-clock-start')).toHaveTextContent('Start the practice');
    fireEvent.click(screen.getByTestId('active-clock-start'));

    // r38 D6: one press - measuring starts at once, there is no second "start".
    expect(screen.getByTestId('active-clock-live')).toHaveAttribute('data-state', 'running');
    // T39 (owner 2026-12-20): the run views' measurement button - one 56 px line, the hint only in its name.
    const toggle = () => screen.getByTestId('active-clock-toggle');
    expect(toggle()).toHaveAttribute('data-action', 'pause');
    expect(toggle().className).toContain('h-[56px]');
    expect(toggle()).toHaveAccessibleName('Pause: Press when the drill stops');
    expect(toggle()).not.toHaveTextContent('Press when');
    minutes(1);
    fireEvent.click(toggle());
    minutes(5);
    fireEvent.click(toggle());
    expect(screen.getByTestId('active-clock-live')).toHaveAttribute('data-state', 'running');
    // An even 16 px between the status line, the button and the Lopeta row.
    expect(screen.getByTestId('active-clock-controls').className).toContain('gap-4');
    minutes(30);
    fireEvent.click(screen.getByTestId('active-clock-toggle'));
    expect(screen.getByTestId('active-clock-live')).toHaveAttribute('data-state', 'paused');
    // r36 T32: the same status line as the run views.
    expect(screen.getByTestId('measure-line')).toHaveAttribute('data-state', 'coach');
    minutes(5);
    fireEvent.click(screen.getByTestId('active-clock-toggle'));
    minutes(10);

    fireEvent.click(screen.getByTestId('active-clock-stop'));
    expect(screen.getByRole('heading', { name: 'Stop the measurement?' })).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Stop' })));

    expect(screen.getByTestId('active-clock-summary')).toBeInTheDocument();
    // 51 min measured; 5 + 5 paused: 80 %.
    expect(screen.getByTestId('active-summary-pct')).toHaveTextContent('80');
    expect(mockSave).toHaveBeenCalledTimes(1);
    const saved = mockSave.mock.calls[0][0];
    expect(saved).toMatchObject({ source: 'clock', plannedMinutes: 45 });
    expect(saved.pauses).toHaveLength(2);
    expect(saved.sessionId).toBeUndefined();
    expect(window.localStorage.getItem('matchops.training.activeTime.clock')).toBeNull();
  });

  /** r36 T32: ONE reminder - the clock's pauses buzz once at 3 min (was 2), the same short buzz. */
  it('reminds at 3 min, not 2, with the orange status line', () => {
    const vibrate = jest.fn().mockReturnValue(true);
    Object.defineProperty(window.navigator, 'vibrate', { value: vibrate, configurable: true, writable: true });
    try {
      render(<ActiveClock t={mockT} locale="en" onClose={jest.fn()} />);
      fireEvent.click(screen.getByTestId('active-clock-start'));
      minutes(1);
      fireEvent.click(screen.getByTestId('active-clock-toggle'));
      expect(screen.getByTestId('measure-line')).toHaveAttribute('data-state', 'coach');
      minutes(2);
      expect(vibrate).not.toHaveBeenCalled();
      minutes(1);
      expect(vibrate).toHaveBeenCalledTimes(1);
      expect(vibrate).toHaveBeenLastCalledWith([200]);
      expect(screen.getByTestId('measure-line')).toHaveAttribute('data-overdue', 'true');
      fireEvent.click(screen.getByTestId('active-clock-toggle'));
      minutes(5);
      fireEvent.click(screen.getByTestId('active-clock-toggle'));
      minutes(2);
      expect(vibrate).toHaveBeenCalledTimes(1);
      minutes(1);
      expect(vibrate).toHaveBeenCalledTimes(2);
    } finally {
      delete (window.navigator as unknown as { vibrate?: unknown }).vibrate;
    }
  });

  /** Owner's list 2026-12-31: clock, warm-up and settings side by side; a running measurement gets its own row. */
  it('the Treenit shortcuts: three side by side, and a running clock in a row of its own with its time', () => {
    const open = { clock: jest.fn(), warmup: jest.fn(), settings: jest.fn() };
    const shortcuts = <TrainingShortcuts t={mockT} onOpenClock={open.clock} onOpenWarmup={open.warmup} onOpenSettings={open.settings} />;
    const view = render(shortcuts);
    const row = screen.getByTestId('training-shortcuts');
    expect(within(row).getAllByRole('button').map((b) => b.textContent)).toEqual(['Active time', 'Warm-up', 'Settings']);
    fireEvent.click(within(row).getByRole('button', { name: 'Active time' }));
    fireEvent.click(within(row).getByRole('button', { name: 'Warm-up' }));
    fireEvent.click(within(row).getByRole('button', { name: 'Training settings' }));
    expect([open.clock, open.warmup, open.settings].map((f) => f.mock.calls.length)).toEqual([1, 1, 1]);
    view.unmount();

    const clock = render(<ActiveClock t={mockT} locale="en" onClose={jest.fn()} />);
    fireEvent.click(screen.getByTestId('active-clock-start'));
    clock.unmount();
    render(shortcuts);
    minutes(1);
    expect(screen.getByTestId('active-clock-row-state')).toHaveTextContent('Measuring · 1:00');
    expect(within(screen.getByTestId('training-shortcuts')).getAllByRole('button')).toHaveLength(2);
    fireEvent.click(screen.getByTestId('active-clock-row'));
    expect(open.clock).toHaveBeenCalledTimes(2);
  });

  /** Verifier (r36): the Treenit row says when the clock's pause is overdue, in the overdue look. */
  it('the Treenit clock row: paused, then the same words in amber past 3 min', () => {
    render(<ActiveClock t={mockT} locale="en" onClose={jest.fn()} />);
    fireEvent.click(screen.getByTestId('active-clock-start'));
    minutes(1);
    fireEvent.click(screen.getByTestId('active-clock-toggle'));
    render(<ActiveClockRow t={mockT} onOpen={jest.fn()} />);
    minutes(2);
    const state = () => screen.getByTestId('active-clock-row-state');
    expect(state()).toHaveTextContent('Measuring paused · 2:00');
    expect(state().className).not.toContain('text-action');
    minutes(1);
    expect(state()).toHaveTextContent('Measuring paused · 3:00');
    expect(state().className).toContain('text-action');
  });

  /** r38 D6: a clock started in the old two-step flow (persisted waiting phase) still begins with one press. */
  it('a clock persisted in the old waiting phase begins measuring on its first press', () => {
    const at = Date.now();
    window.localStorage.setItem('matchops.training.activeTime.clock', JSON.stringify(startActiveTime(at, { source: 'clock', plannedMinutes: 45 }, true)));
    render(<ActiveClock t={mockT} locale="en" onClose={jest.fn()} />);
    expect(screen.getByTestId('active-clock-live')).toHaveAttribute('data-state', 'waiting');
    expect(screen.getByTestId('active-clock-toggle')).toHaveAttribute('data-action', 'begin');
    expect(within(screen.getByTestId('active-clock-toggle')).getByTestId('measure-button-label')).toHaveTextContent('Start the practice');
    fireEvent.click(screen.getByTestId('active-clock-toggle'));
    expect(screen.getByTestId('active-clock-live')).toHaveAttribute('data-state', 'running');
  });

  /** @edge-case iPhone Safari has no navigator.vibrate: no switch, as on the practice card. */
  it('hides the vibration switch where the browser cannot vibrate', () => {
    render(<ActiveClock t={mockT} locale="en" onClose={jest.fn()} />);
    expect(screen.getByTestId('active-clock-start')).toBeInTheDocument();
    expect(screen.queryByTestId('active-vibrate')).not.toBeInTheDocument();
  });

  /** r36 T32: ONE "Värinä" switch; the clock's old key folds in, and off wins. */
  it('one vibration switch shared with the practice card; the old clock key migrates, off wins', () => {
    window.localStorage.setItem('matchops.training.vibrate', 'on');
    window.localStorage.setItem('matchops.training.activeTime.vibrate', 'off');
    Object.defineProperty(window.navigator, 'vibrate', { value: jest.fn(), configurable: true, writable: true });
    try {
      render(<ActiveClock t={mockT} locale="en" onClose={jest.fn()} />);
      expect(screen.getByTestId('active-vibrate')).not.toBeChecked();
      expect(window.localStorage.getItem('matchops.training.vibrate')).toBe('off');
      expect(window.localStorage.getItem('matchops.training.activeTime.vibrate')).toBeNull();
      fireEvent.click(screen.getByTestId('active-vibrate'));
      expect(window.localStorage.getItem('matchops.training.vibrate')).toBe('on');
    } finally {
      window.localStorage.removeItem('matchops.training.vibrate');
      delete (window.navigator as unknown as { vibrate?: unknown }).vibrate;
    }
  });

  it('a failed save keeps the measurement and says so', async () => {
    render(<ActiveClock t={mockT} locale="en" onClose={jest.fn()} />);
    fireEvent.click(screen.getByTestId('active-clock-start'));
    minutes(10);
    mockStore.fail = true;
    fireEvent.click(screen.getByTestId('active-clock-stop'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Stop' })));
    expect(mockToast).toHaveBeenCalledWith('Could not save the measurement. Try again.', 'error');
    expect(screen.getByTestId('active-clock-live')).toBeInTheDocument();
    expect(window.localStorage.getItem('matchops.training.activeTime.clock')).not.toBeNull();
  });

  it('the measurement can be attached to a practice; the same day is chosen first', async () => {
    render(<ActiveClock t={mockT} locale="en" onClose={jest.fn()} />);
    fireEvent.click(screen.getByTestId('active-clock-start'));
    minutes(20);
    fireEvent.click(screen.getByTestId('active-clock-stop'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Stop' })));
    fireEvent.click(screen.getByTestId('active-clock-attach'));
    expect(screen.getByText('The measurement is kept even if you do not attach it to a practice session now.')).toBeInTheDocument();
    expect(screen.getAllByTestId('active-attach-option')[0]).toHaveAttribute('aria-pressed', 'true');
    await act(async () => fireEvent.click(screen.getByTestId('active-attach-confirm')));
    expect(mockSave).toHaveBeenLastCalledWith(expect.objectContaining({ sessionId: 'ts_today' }));
  });

  it('a running clock survives closing: it opens on the live screen', () => {
    const { unmount } = render(<ActiveClock t={mockT} locale="en" onClose={jest.fn()} />);
    fireEvent.click(screen.getByTestId('active-clock-start'));
    unmount();
    render(<ActiveClock t={mockT} locale="en" onClose={jest.fn()} />);
    expect(screen.getByTestId('active-clock-live')).toHaveAttribute('data-state', 'running');
  });
});

describe('attachCandidates', () => {
  it('lists practices within three days, nearest first; preselects the same day', () => {
    const at = new Date(2026, 11, 18, 17, 40).getTime();
    const sessions = [
      session({ id: 'far', date: '2026-12-01' }),
      session({ id: 'yesterday', date: '2026-12-17', startTime: '17:30' }),
      session({ id: 'today', date: '2026-12-18', startTime: '17:30' }),
    ];
    const { list, preselect } = attachCandidates(sessions, { startedAt: at });
    expect(list.map((s) => s.id)).toEqual(['today', 'yesterday']);
    expect(preselect).toBe('today');
  });
});

/** A saved measurement: 50 min with an 11-min pause (78 %). */
const saved = (id: string, sessionId: string | undefined, startedAt = new Date(2026, 11, 18, 16, 0).getTime()): ActiveTimeRecord => {
  let live = startActiveTime(startedAt, { source: 'clock', ...(sessionId ? { sessionId } : {}) });
  live = pauseActive(live, startedAt + 10 * 60_000);
  live = resumeActive(live, startedAt + 21 * 60_000);
  return { ...finishActiveTime(live, startedAt + 50 * 60_000), id };
};

/** Setup → "Earlier measurements" → the row `i`. */
const openFromHistory = (i = 0) => {
  fireEvent.click(screen.getByTestId('active-history-open'));
  fireEvent.click(screen.getAllByTestId('active-history-row')[i]);
};

/** Device back: one popstate through the real back stack (history itself is stubbed). */
const deviceBack = () =>
  act(() => {
    window.dispatchEvent(new PopStateEvent('popstate'));
  });

/**
 * r35 T22 (rule 29): on the history and on a measurement, the header goes BACK
 * to where it was opened from (← "Back"), not away to Treenit. Only the setup
 * and the running clock keep X.
 * @critical
 */
describe('ActiveClock: ← goes back to the opener (T22)', () => {
  it('history → setup; a measurement from the history → the history', () => {
    mockStore.records = [saved('m1', undefined)];
    const onClose = jest.fn();
    render(<ActiveClock t={mockT} locale="en" onClose={onClose} />);
    expect(screen.getByTestId('active-clock-close')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('active-history-open'));
    expect(screen.queryByTestId('active-clock-close')).not.toBeInTheDocument();
    expect(screen.getByTestId('active-clock-back')).toHaveAccessibleName('Back');
    fireEvent.click(screen.getAllByTestId('active-history-row')[0]);
    expect(screen.getByTestId('active-clock-summary')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('active-clock-back'));
    expect(screen.getByTestId('active-clock-history')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('active-clock-back'));
    expect(screen.getByTestId('active-clock-setup')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a measurement right after Lopeta → the setup', async () => {
    const onClose = jest.fn();
    render(<ActiveClock t={mockT} locale="en" onClose={onClose} />);
    fireEvent.click(screen.getByTestId('active-clock-start'));
    fireEvent.click(screen.getByTestId('active-clock-toggle'));
    minutes(10);
    // The running clock keeps X.
    expect(screen.queryByTestId('active-clock-back')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('active-clock-stop'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Stop' })));
    fireEvent.click(screen.getByTestId('active-clock-back'));
    expect(screen.getByTestId('active-clock-setup')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('device back takes the same steps', () => {
    mockStore.records = [saved('m1', undefined)];
    const onClose = jest.fn();
    render(<ActiveClock t={mockT} locale="en" onClose={onClose} />);
    openFromHistory();
    deviceBack();
    expect(screen.getByTestId('active-clock-history')).toBeInTheDocument();
    deviceBack();
    expect(screen.getByTestId('active-clock-setup')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    // The setup closes to Treenit.
    deviceBack();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

/** r35 rules 25-27 + T23: one measurement per practice, replaced only when the coach says so. */
describe('ActiveClock: attaching to a practice that has a measurement (T23)', () => {
  /** @critical rule 25 + 26 from the history: the row says it is measured; Liitä asks; Korvaa moves the link. */
  it('from the history: marked, asked, replaced; the old one stays unattached', async () => {
    mockStore.records = [saved('mine', undefined), saved('old', 'ts_today', new Date(2026, 11, 18, 12, 0).getTime())];
    render(<ActiveClock t={mockT} locale="en" onClose={jest.fn()} />);
    openFromHistory(0);
    fireEvent.click(screen.getByTestId('active-clock-attach'));
    const options = screen.getAllByTestId('active-attach-option');
    expect(options[0]).toHaveTextContent('Syötöt');
    expect(options[0]).toHaveTextContent('Measured · 78 %');
    expect(options[1]).not.toHaveTextContent('Measured');
    fireEvent.click(options[0]);
    await act(async () => fireEvent.click(screen.getByTestId('active-attach-confirm')));
    const ask = screen.getByRole('dialog', { name: 'Replace the measurement?' });
    expect(ask).toHaveTextContent('This practice session already has a measurement (78 %). The old one stays in earlier measurements.');
    expect(mockSave).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(within(ask).getByRole('button', { name: 'Replace' })));
    const byId = new Map(mockStore.records.map((r) => [r.id, r]));
    expect(byId.get('mine')?.sessionId).toBe('ts_today');
    expect(byId.get('old')?.sessionId).toBeUndefined();
    expect(mockStore.records).toHaveLength(2);
    // The new link first, then the old one detached.
    expect(mockSave.mock.calls.map(([r]) => r.id)).toEqual(['mine', 'old']);
    expect(screen.queryByTestId('active-attach')).not.toBeInTheDocument();
  });

  /** @critical rule 26 right after Lopeta; Peruuta and device back return to the sheet unchanged. */
  it('right after Lopeta: Cancel and device back return to the sheet with nothing saved', async () => {
    mockStore.records = [saved('old', 'ts_today', new Date(2026, 11, 18, 12, 0).getTime())];
    render(<ActiveClock t={mockT} locale="en" onClose={jest.fn()} />);
    fireEvent.click(screen.getByTestId('active-clock-start'));
    minutes(20);
    fireEvent.click(screen.getByTestId('active-clock-stop'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Stop' })));
    mockSave.mockClear();
    fireEvent.click(screen.getByTestId('active-clock-attach'));
    await act(async () => fireEvent.click(screen.getByTestId('active-attach-confirm')));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Replace the measurement?' })).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Replace the measurement?' })).not.toBeInTheDocument();
    expect(screen.getByTestId('active-attach')).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByTestId('active-attach-confirm')));
    expect(screen.getByRole('dialog', { name: 'Replace the measurement?' })).toBeInTheDocument();
    deviceBack();
    expect(screen.queryByRole('dialog', { name: 'Replace the measurement?' })).not.toBeInTheDocument();
    expect(screen.getByTestId('active-attach')).toBeInTheDocument();
    expect(mockSave).not.toHaveBeenCalled();
  });

  it('a failed detach says so', async () => {
    mockStore.records = [saved('mine', undefined), saved('old', 'ts_today', new Date(2026, 11, 18, 12, 0).getTime())];
    mockStore.failIds.add('old');
    render(<ActiveClock t={mockT} locale="en" onClose={jest.fn()} />);
    openFromHistory(0);
    fireEvent.click(screen.getByTestId('active-clock-attach'));
    fireEvent.click(screen.getAllByTestId('active-attach-option')[0]);
    await act(async () => fireEvent.click(screen.getByTestId('active-attach-confirm')));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Replace' })));
    expect(mockToast).toHaveBeenCalledWith('Could not save the measurement. Try again.', 'error');
  });

  /** Rule 27: an attached measurement says "Change the practice session"; the same practice just closes. */
  it('an attached measurement: the label changes, and picking the same practice saves nothing', async () => {
    mockStore.records = [saved('mine', 'ts_today')];
    render(<ActiveClock t={mockT} locale="en" onClose={jest.fn()} />);
    openFromHistory(0);
    expect(screen.getByTestId('active-clock-attach')).toHaveTextContent('Change the practice session');
    fireEvent.click(screen.getByTestId('active-clock-attach'));
    // Its own practice is chosen and is not "measured" by another.
    const options = screen.getAllByTestId('active-attach-option');
    expect(options[0]).toHaveAttribute('aria-pressed', 'true');
    expect(options[0]).not.toHaveTextContent('Measured');
    await act(async () => fireEvent.click(screen.getByTestId('active-attach-confirm')));
    expect(screen.queryByTestId('active-attach')).not.toBeInTheDocument();
    expect(mockSave).not.toHaveBeenCalled();
  });

  /** Rule 25 / E5: a link to a practice deleted on another device preselects nothing. */
  it('a dangling link preselects nothing', () => {
    mockStore.records = [saved('mine', 'ts_gone')];
    render(<ActiveClock t={mockT} locale="en" onClose={jest.fn()} />);
    openFromHistory(0);
    // Not attached as far as the views go.
    expect(screen.getByTestId('active-clock-attach')).toHaveTextContent('Attach to a practice');
    fireEvent.click(screen.getByTestId('active-clock-attach'));
    expect(screen.getAllByTestId('active-attach-option').every((o) => o.getAttribute('aria-pressed') === 'false')).toBe(true);
    expect(screen.getByTestId('active-attach-confirm')).toBeDisabled();
  });
});
