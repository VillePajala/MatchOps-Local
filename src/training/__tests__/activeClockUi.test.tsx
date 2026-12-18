import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { session } from '../../../tests/fixtures/training';
import ActiveClock, { attachCandidates } from '../ActiveClock';
import type { ActiveTimeRecord } from '../activeTime';

const mockT = ((key: string, fallback?: string | Record<string, unknown>, options?: Record<string, unknown>) => {
  const text = typeof fallback === 'string' ? fallback : key;
  const vars = typeof fallback === 'object' ? fallback : options;
  if (!vars) return text;
  return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(vars[name] ?? ''));
}) as unknown as TFunction;

/** The saved measurements: an in-memory list; save returns what it stored. */
const mockStore: { records: ActiveTimeRecord[]; fail: boolean } = { records: [], fail: false };
const mockSave = jest.fn(async (r: ActiveTimeRecord) => {
  if (mockStore.fail) return null;
  mockStore.records = [r, ...mockStore.records.filter((x) => x.id !== r.id)];
  return r;
});
jest.mock('../useActiveTime', () => ({
  ...jest.requireActual('../liveActiveTime'),
  useActiveTimeRecords: () => ({ records: mockStore.records, isLoading: false, save: mockSave }),
}));
const mockSessions = [session({ id: 'ts_today', date: '2026-12-18', startTime: '17:30', status: 'planned' })];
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
  window.localStorage.removeItem('matchops.training.activeTime.clock');
  window.localStorage.removeItem('matchops.training.activeTime.length');
  jest.useFakeTimers({ now: new Date(2026, 11, 18, 17, 25) });
});
afterEach(() => {
  jest.useRealTimers();
  historySpies.forEach((x) => x.mockRestore());
});

describe('Aktiivinen aika without a plan (owner Q4, mock picture 14)', () => {
  /** @critical setup → waiting → running → paused → Lopeta asks → summary; the wait and every Tauko count (Q3). */
  it('measures from the setup to the summary', async () => {
    render(<ActiveClock t={mockT} locale="en" onClose={jest.fn()} />);
    expect(screen.getByTestId('active-clock-setup')).toBeInTheDocument();
    // No age group: the 80 % target with the Palloliitto line.
    expect(screen.getByTestId('active-palloliitto')).toBeInTheDocument();
    fireEvent.click(screen.getAllByTestId('active-length')[0]);
    fireEvent.click(screen.getByTestId('active-clock-start'));

    expect(screen.getByTestId('active-clock-live')).toHaveAttribute('data-state', 'waiting');
    minutes(5);
    fireEvent.click(screen.getByTestId('active-clock-toggle'));
    expect(screen.getByTestId('active-clock-live')).toHaveAttribute('data-state', 'running');
    minutes(30);
    fireEvent.click(screen.getByTestId('active-clock-toggle'));
    expect(screen.getByTestId('active-clock-live')).toHaveAttribute('data-state', 'paused');
    expect(screen.getByTestId('active-clock-paused')).toBeInTheDocument();
    minutes(5);
    fireEvent.click(screen.getByTestId('active-clock-toggle'));
    minutes(10);

    fireEvent.click(screen.getByTestId('active-clock-stop'));
    expect(screen.getByRole('heading', { name: 'Stop the measurement?' })).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Stop' })));

    expect(screen.getByTestId('active-clock-summary')).toBeInTheDocument();
    // 50 min measured; 5 waiting + 5 paused: 80 %.
    expect(screen.getByTestId('active-summary-pct')).toHaveTextContent('80');
    expect(mockSave).toHaveBeenCalledTimes(1);
    const saved = mockSave.mock.calls[0][0];
    expect(saved).toMatchObject({ source: 'clock', plannedMinutes: 45 });
    expect(saved.pauses).toHaveLength(2);
    expect(saved.sessionId).toBeUndefined();
    expect(window.localStorage.getItem('matchops.training.activeTime.clock')).toBeNull();
  });

  it('a failed save keeps the measurement and says so', async () => {
    render(<ActiveClock t={mockT} locale="en" onClose={jest.fn()} />);
    fireEvent.click(screen.getByTestId('active-clock-start'));
    fireEvent.click(screen.getByTestId('active-clock-toggle'));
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
    fireEvent.click(screen.getByTestId('active-clock-toggle'));
    minutes(20);
    fireEvent.click(screen.getByTestId('active-clock-stop'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Stop' })));
    fireEvent.click(screen.getByTestId('active-clock-attach'));
    expect(screen.getByText('The measurement is kept even if you do not attach it to a practice session now.')).toBeInTheDocument();
    expect(screen.getByTestId('active-attach-option')).toHaveAttribute('aria-pressed', 'true');
    await act(async () => fireEvent.click(screen.getByTestId('active-attach-confirm')));
    expect(mockSave).toHaveBeenLastCalledWith(expect.objectContaining({ sessionId: 'ts_today' }));
  });

  it('a running clock survives closing: it opens on the live screen', () => {
    const { unmount } = render(<ActiveClock t={mockT} locale="en" onClose={jest.fn()} />);
    fireEvent.click(screen.getByTestId('active-clock-start'));
    unmount();
    render(<ActiveClock t={mockT} locale="en" onClose={jest.fn()} />);
    expect(screen.getByTestId('active-clock-live')).toHaveAttribute('data-state', 'waiting');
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
