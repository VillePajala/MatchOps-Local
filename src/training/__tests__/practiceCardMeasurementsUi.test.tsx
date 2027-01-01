import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { session } from '../../../tests/fixtures/training';
import PracticeCard from '../PracticeCard';
import { finishActiveTime, pauseActive, resumeActive, startActiveTime, type ActiveTimeRecord } from '../activeTime';
import { ACTIVE_CLOCK_SLOT, readLiveActiveTime, writeLiveActiveTime } from '../liveActiveTime';
import type { TrainingSession } from '../types';
import { __resetModalHardwareBackForTests } from '@/hooks/useModalHardwareBack';

/*
 * r35: one practice, one measurement, at the practice card.
 * - Q3: Aloita stops a running stand-alone clock and keeps its measurement, unattached.
 * - Q4: "Merkitse pitämättömäksi" detaches the practice's measurement (kept in Aiemmat).
 * - Rule 28: a re-run's measurement replaces the older one with no question.
 */

const mockT = (key: string, fallback?: string | Record<string, unknown>, options?: Record<string, unknown>) => {
  const text = typeof fallback === 'string' ? fallback : key;
  const vars = typeof fallback === 'object' ? fallback : options;
  if (!vars) return text;
  return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(vars[name] ?? ''));
};
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT, i18n: { language: 'en' } }) }));
jest.mock('@/hooks/useTeamQueries', () => ({ useTeamsQuery: () => ({ data: [] }) }));
jest.mock('../usePracticeTeams', () => ({ usePracticeTeams: () => [] }));
jest.mock('../useTrainingSettings', () => ({
  useTrainingRoster: () => [],
  useTrainingSettings: () => ({ attendanceEnabled: false, levels: [], playerLevels: {}, runs: {}, update: jest.fn(), saveRun: jest.fn().mockResolvedValue(true) }),
}));
jest.mock('@/hooks/usePersonnel', () => ({ usePersonnel: () => ({ data: [] }) }));
jest.mock('@/hooks/useWakeLock', () => ({ useWakeLock: () => ({ syncWakeLock: jest.fn().mockResolvedValue(undefined) }) }));
jest.mock('../useDrills', () => ({ useCoachSports: () => ({ main: 'soccer' }), useDrills: () => ({ drills: [], isLoading: false, isError: false }) }));
const mockToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: mockToast }) }));

/** The saved measurements: an in-memory list; save returns what it stored. */
const mockStore: { records: ActiveTimeRecord[] } = { records: [] };
const mockSave = jest.fn(async (r: ActiveTimeRecord) => {
  mockStore.records = [r, ...mockStore.records.filter((x) => x.id !== r.id)];
  return r;
});
jest.mock('../useActiveTime', () => ({
  ...jest.requireActual('../liveActiveTime'),
  useActiveTimeRecords: () => ({ records: mockStore.records, isLoading: false, save: mockSave }),
}));

const MIN = 60_000;
/** A saved measurement: 50 min with an 11-min pause (78 %). */
const measured = (id: string, sessionId: string | undefined, startedAt: number): ActiveTimeRecord => {
  let live = startActiveTime(startedAt, { source: 'run', ...(sessionId ? { sessionId } : {}) });
  live = pauseActive(live, startedAt + 10 * MIN);
  live = resumeActive(live, startedAt + 21 * MIN);
  return { ...finishActiveTime(live, startedAt + 50 * MIN), id };
};

function renderCard(initial: TrainingSession) {
  let current = initial;
  const onChange = jest.fn(async (next: TrainingSession) => {
    current = next;
    view.rerender(<PracticeCard session={current} onChange={onChange} onEdit={jest.fn()} onClose={jest.fn()} />);
    return true;
  });
  const view = render(<PracticeCard session={current} onChange={onChange} onEdit={jest.fn()} onClose={jest.fn()} />);
  return { latest: () => current };
}

const clearLive = () => {
  const keys = Array.from({ length: window.localStorage.length }, (_, i) => window.localStorage.key(i) ?? '');
  for (const key of keys) {
    if (key.startsWith('matchops.training.timer.') || key.startsWith('matchops.training.finished.') || key.startsWith('matchops.training.activeTime.'))
      window.localStorage.removeItem(key);
  }
};

let historySpies: jest.SpyInstance[] = [];
beforeEach(() => {
  jest.clearAllMocks();
  __resetModalHardwareBackForTests();
  historySpies = [
    jest.spyOn(window.history, 'pushState').mockImplementation(() => {}),
    jest.spyOn(window.history, 'back').mockImplementation(() => {}),
    jest.spyOn(window.history, 'go').mockImplementation(() => {}),
  ];
  clearLive();
  window.localStorage.setItem('matchops.training.thumbHintSeen', '1');
  mockStore.records = [];
  jest.useFakeTimers({ now: new Date(2026, 11, 18, 17, 30) });
});
afterEach(() => {
  jest.useRealTimers();
  historySpies.forEach((s) => s.mockRestore());
  clearLive();
});

/** @critical owner Q3: never two clocks (and two Tauko buttons) at once. */
describe('PracticeCard: Aloita while the stand-alone clock runs (Q3)', () => {
  it('stops the clock, saves its measurement unattached and says so; the practice’s own measurement starts', async () => {
    const clockStart = new Date(2026, 11, 18, 17, 10).getTime();
    writeLiveActiveTime(ACTIVE_CLOCK_SLOT, startActiveTime(clockStart, { source: 'clock', plannedMinutes: 75 }));
    renderCard(session({ status: 'planned' }));
    await act(async () => fireEvent.click(screen.getByTestId('timer-start')));
    expect(readLiveActiveTime(ACTIVE_CLOCK_SLOT)).toBeNull();
    const clockRecord = mockStore.records.find((r) => r.source === 'clock');
    expect(clockRecord).toMatchObject({ startedAt: clockStart, endedAt: Date.now() });
    expect(clockRecord?.sessionId).toBeUndefined();
    expect(mockToast).toHaveBeenCalledWith('The separate clock was stopped. The measurement was saved in earlier measurements.', 'info');
    // The practice's own measurement runs.
    expect(readLiveActiveTime('ts_1')).toMatchObject({ source: 'run', sessionId: 'ts_1' });
  });

  it('with no clock running, Aloita says nothing about it', async () => {
    renderCard(session({ status: 'planned' }));
    await act(async () => fireEvent.click(screen.getByTestId('timer-start')));
    expect(mockToast).not.toHaveBeenCalled();
    expect(mockStore.records).toHaveLength(0);
  });
});

/** @critical rule 28: run again → the run's measurement replaces the older one, no question. */
describe('PracticeCard: a re-run replaces the measurement (rule 28)', () => {
  it('the older measurement is detached when the new run is saved', async () => {
    mockStore.records = [measured('older', 'ts_1', new Date(2026, 11, 11, 17, 30).getTime())];
    renderCard(session({ status: 'planned' }));
    await act(async () => fireEvent.click(screen.getByTestId('timer-start')));
    for (let i = 0; i < 3; i++) await act(async () => fireEvent.click(screen.getByTestId('timer-next')));
    // ⏭ on the last block asks first (r36).
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Stop' })));
    expect(screen.queryByRole('dialog', { name: /Replace/ })).not.toBeInTheDocument();
    const byId = new Map(mockStore.records.map((r) => [r.id, r]));
    expect(byId.get('older')?.sessionId).toBeUndefined();
    const runs = mockStore.records.filter((r) => r.sessionId === 'ts_1');
    expect(runs).toHaveLength(1);
    expect(runs[0].id).not.toBe('older');
  });
});

/** @critical owner Q4: a practice that did not happen carries no measurement; the measurement itself stays. */
describe('PracticeCard: Mark as not held detaches the measurement (Q4)', () => {
  it('the question says so; Mark detaches it and keeps it', async () => {
    mockStore.records = [measured('m1', 'ts_1', new Date(2026, 11, 11, 17, 30).getTime())];
    const { latest } = renderCard(session({ status: 'done' }));
    fireEvent.click(screen.getByTestId('past-menu'));
    fireEvent.click(screen.getByTestId('past-reopen'));
    const dialog = screen.getByRole('dialog', { name: 'Back to planned?' });
    expect(dialog).toHaveTextContent('The measurement (78 %) is detached from the practice session, but it stays in earlier measurements.');
    await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Restore' })));
    expect(latest().status).toBe('planned');
    expect(mockStore.records).toHaveLength(1);
    expect(mockStore.records[0].sessionId).toBeUndefined();
  });

  it('with no measurement the question does not mention one', () => {
    renderCard(session({ status: 'done' }));
    fireEvent.click(screen.getByTestId('past-menu'));
    fireEvent.click(screen.getByTestId('past-reopen'));
    expect(screen.getByRole('dialog', { name: 'Back to planned?' })).not.toHaveTextContent('measurement');
  });
});
