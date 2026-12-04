import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { drill, session } from '../../../tests/fixtures/training';
import PracticeCard from '../PracticeCard';
import type { StationsBlock, TrainingSession } from '../types';

const mockT = (key: string, fallback?: string | Record<string, unknown>, options?: Record<string, unknown>) => {
  const text = typeof fallback === 'string' ? fallback : key;
  const vars = typeof fallback === 'object' ? fallback : options;
  if (!vars) return text;
  return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(vars[name] ?? ''));
};
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT, i18n: { language: 'en' } }) }));

const mockRoster = ['Aino', 'Bea', 'Cia', 'Dani', 'Eli', 'Fia'].map((name, i) => ({ id: `p${i + 1}`, name }));
jest.mock('@/hooks/useTeamQueries', () => ({
  useTeamsQuery: () => ({ data: [{ id: 'team_1', name: 'PEPO P10' }] }),
  useTeamRosterQuery: (teamId: string | null) => ({ data: teamId ? mockRoster : [] }),
}));
jest.mock('@/hooks/usePersonnel', () => ({ usePersonnel: () => ({ data: [{ id: 'personnel_1', name: 'Ville', role: 'head_coach' }] }) }));
const mockSyncWakeLock = jest.fn().mockResolvedValue(undefined);
jest.mock('@/hooks/useWakeLock', () => ({ useWakeLock: () => ({ syncWakeLock: mockSyncWakeLock }) }));
jest.mock('@/hooks/useModalHardwareBack', () => ({ useModalHardwareBack: jest.fn() }));

/** The fixture with a picture on the rondo block (17:30 start: 17:30 / 17:40 / 17:55-18:19). */
const cardSession = (overrides: Partial<TrainingSession> = {}) => {
  const base = session();
  return session({
    theme: 'Syötöt',
    location: 'Kimpinen',
    attendance: [],
    blocks: base.blocks.map((b) => (b.type === 'activity' ? { ...b, diagram: drill().diagram } : b)),
    ...overrides,
  });
};

/**
 * Renders the card the way the Training tab does: every change goes through
 * onChange and the card shows the saved session.
 */
function renderCard(initial: TrainingSession, result = true) {
  let current = initial;
  const onChange = jest.fn(async (next: TrainingSession) => {
    if (result) {
      current = next;
      view.rerender(<PracticeCard session={current} onChange={onChange} onEdit={onEdit} onClose={onClose} />);
    }
    return result;
  });
  const onEdit = jest.fn();
  const onClose = jest.fn();
  const view = render(<PracticeCard session={current} onChange={onChange} onEdit={onEdit} onClose={onClose} />);
  return { onChange, onEdit, onClose, latest: () => current };
}

const currentBlocks = () =>
  screen.getAllByTestId('card-block').flatMap((b, i) => (b.getAttribute('data-current') === 'true' ? [i] : []));

beforeEach(() => {
  jest.clearAllMocks();
  window.sessionStorage.clear();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('PracticeCard: the session at a glance', () => {
  /** @critical A4: every block in order with clock times, stations with the rotation table. */
  it('shows the header, the blocks with clock times, stations, rotation, groups and coaching points', () => {
    renderCard(cardSession());
    const card = screen.getByTestId('practice-card');
    expect(within(card).getByRole('heading', { name: 'Syötöt' })).toBeInTheDocument();
    expect(screen.getByTestId('card-meta')).toHaveTextContent('17:30–18:19 · 49 min · Kimpinen · Ville');
    expect(screen.getAllByTestId('card-block-time').map((x) => x.textContent)).toEqual(['17:30–17:40', '17:40–17:55', '17:55–18:19']);
    expect(screen.getAllByTestId('card-station')).toHaveLength(3);
    // Rotation rows by clock time: 17:55, 18:03, 18:11; group 1 starts at A.
    const rows = screen.getAllByTestId('card-rotation-row');
    expect(rows.map((r) => within(r).getByRole('rowheader').textContent)).toEqual(['17:55', '18:03', '18:11']);
    expect(within(rows[0]).getAllByRole('cell').map((c) => c.textContent)).toEqual(['G1', 'G2', 'G3']);
    expect(within(rows[1]).getAllByRole('cell').map((c) => c.textContent)).toEqual(['G3', 'G1', 'G2']);
    // Six players, no stored groups: split evenly.
    expect(within(screen.getByTestId('card-groups')).getAllByRole('listitem').map((g) => g.textContent)).toEqual([
      'G1 (Group 1) · 2: Aino, Dani',
      'G2 (Group 2) · 2: Bea, Eli',
      'G3 (Group 3) · 2: Cia, Fia',
    ]);
    expect(screen.getByTestId('card-points')).toHaveTextContent('Open body shape');
    expect(screen.getByTestId('card-attendance-count')).toHaveTextContent('6/6');
    // The screen stays awake while the card is open.
    expect(mockSyncWakeLock).toHaveBeenCalledWith(true);
  });

  it('opens a drill picture full size and closes it', () => {
    renderCard(cardSession());
    fireEvent.click(screen.getByRole('button', { name: 'Open the drill: Rondo 4v1' }));
    const viewer = screen.getByTestId('card-drill-view');
    expect(within(viewer).getByRole('heading', { name: 'Rondo 4v1' })).toBeInTheDocument();
    expect(viewer.querySelector('svg')).not.toBeNull();
    expect(viewer).toHaveTextContent('Open body shape');
    fireEvent.click(screen.getByTestId('card-drill-close'));
    expect(screen.queryByTestId('card-drill-view')).not.toBeInTheDocument();
  });

  it('highlights the block on now by the clock on the session day, and the rotation slot', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 8, 18, 5) });
    renderCard(cardSession());
    expect(currentBlocks()).toEqual([2]);
    const rows = screen.getAllByTestId('card-rotation-row');
    expect(rows.map((r) => r.getAttribute('data-current'))).toEqual([null, 'true', null]);
  });

  it('highlights nothing on another day', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 9, 17, 45) });
    renderCard(cardSession());
    expect(currentBlocks()).toEqual([]);
  });

  it('Edit and Close reach the Training tab', () => {
    const { onEdit, onClose } = renderCard(cardSession());
    fireEvent.click(screen.getByTestId('card-edit'));
    expect(onEdit).toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('card-close'));
    expect(onClose).toHaveBeenCalled();
  });
});

describe('PracticeCard: block timer', () => {
  /** @critical start / next block / finish; the time left and the next station change. */
  it('starts, counts down, moves block by block and finishes', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    renderCard(cardSession());
    fireEvent.click(screen.getByTestId('timer-start'));
    expect(currentBlocks()).toEqual([0]);
    expect(screen.getByTestId('timer-remaining')).toHaveTextContent('10:00');
    act(() => {
      jest.advanceTimersByTime(65_000);
    });
    expect(screen.getByTestId('timer-remaining')).toHaveTextContent('8:55');

    fireEvent.click(screen.getByTestId('timer-next'));
    expect(currentBlocks()).toEqual([1]);
    expect(screen.getByTestId('timer-remaining')).toHaveTextContent('15:00');

    fireEvent.click(screen.getByTestId('timer-next'));
    expect(currentBlocks()).toEqual([2]);
    expect(screen.getByTestId('timer-rotation')).toHaveTextContent('Next change 8:00');
    act(() => {
      jest.advanceTimersByTime(9 * 60_000);
    });
    expect(screen.getAllByTestId('card-rotation-row').map((r) => r.getAttribute('data-current'))).toEqual([null, 'true', null]);
    expect(screen.getByTestId('timer-next')).toHaveTextContent('Finish');

    fireEvent.click(screen.getByTestId('timer-next'));
    expect(screen.getByTestId('timer-start')).toBeInTheDocument();
    expect(window.sessionStorage.getItem('matchops.training.timer.ts_1')).toBeNull();
  });

  /** @critical owner 2026-12-04: a short vibration at each station change and block end; can be turned off. */
  it('vibrates at a station change and at the block end, and not when turned off', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    const vibrate = jest.fn().mockReturnValue(true);
    Object.defineProperty(window.navigator, 'vibrate', { value: vibrate, configurable: true, writable: true });
    try {
      renderCard(cardSession());
      fireEvent.click(screen.getByTestId('timer-start'));
      expect(screen.getByTestId('timer-vibrate')).toHaveAttribute('aria-pressed', 'true');
      act(() => {
        jest.advanceTimersByTime(10 * 60_000);
      });
      expect(vibrate).toHaveBeenCalledTimes(1);
      expect(vibrate).toHaveBeenLastCalledWith([250, 120, 250]);

      fireEvent.click(screen.getByTestId('timer-next'));
      fireEvent.click(screen.getByTestId('timer-next'));
      act(() => {
        jest.advanceTimersByTime(8 * 60_000);
      });
      expect(vibrate).toHaveBeenCalledTimes(2);
      expect(vibrate).toHaveBeenLastCalledWith([200]);

      fireEvent.click(screen.getByTestId('timer-vibrate'));
      expect(screen.getByTestId('timer-vibrate')).toHaveAttribute('aria-pressed', 'false');
      expect(window.localStorage.getItem('matchops.training.vibrate')).toBe('off');
      act(() => {
        jest.advanceTimersByTime(8 * 60_000);
      });
      expect(vibrate).toHaveBeenCalledTimes(2);
    } finally {
      delete (window.navigator as unknown as { vibrate?: unknown }).vibrate;
      window.localStorage.removeItem('matchops.training.vibrate');
    }
  });

  it('scrolls the block on now into view when the card opens', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 8, 18, 5) });
    const spy = jest.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('data-testid') === 'card-block' && this.getAttribute('data-current') === 'true' ? 700 : 0;
    });
    try {
      renderCard(cardSession());
      expect(screen.getByTestId('practice-card').scrollTop).toBe(700 - 96);
    } finally {
      spy.mockRestore();
    }
  });

  it('keeps a running timer when the card is closed and opened again', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    const first = render(<PracticeCard session={cardSession()} onChange={jest.fn()} onEdit={jest.fn()} onClose={jest.fn()} />);
    fireEvent.click(screen.getByTestId('timer-start'));
    fireEvent.click(screen.getByTestId('timer-next'));
    first.unmount();
    renderCard(cardSession());
    expect(currentBlocks()).toEqual([1]);
    fireEvent.click(screen.getByTestId('timer-stop'));
    expect(screen.getByTestId('timer-start')).toBeInTheDocument();
  });
});

describe('PracticeCard: attendance', () => {
  /** @critical A5 + owner 2026-12-04: one tap toggles Paikalla / Poissa; saved with the session; status only. */
  it('toggles a player between present and absent and saves each change with the session', async () => {
    const { onChange, latest } = renderCard(cardSession());
    fireEvent.click(screen.getByTestId('card-attendance-open'));
    const sheet = screen.getByTestId('card-attendance');
    const bea = () => within(sheet).getByRole('button', { name: /^Bea:/ });
    expect(bea()).toHaveAccessibleName('Bea: Present. Tap to change.');
    expect(bea()).toHaveAttribute('aria-pressed', 'true');

    await act(async () => fireEvent.click(bea()));
    expect(bea()).toHaveAttribute('data-status', 'absent');
    expect(latest().attendance).toHaveLength(6);
    expect(latest().attendance.find((a) => a.playerId === 'p2')).toEqual({ playerId: 'p2', status: 'absent' });
    expect(screen.getByTestId('attendance-here')).toHaveTextContent('5/6 here');

    await act(async () => fireEvent.click(bea()));
    expect(bea()).toHaveAttribute('data-status', 'present');
    expect(latest().attendance.find((a) => a.playerId === 'p2')?.status).toBe('present');
    expect(screen.getByTestId('attendance-here')).toHaveTextContent('6/6 here');
    expect(onChange).toHaveBeenCalledTimes(2);
    // Status only: no reasons, no notes.
    for (const entry of latest().attendance) expect(Object.keys(entry).sort()).toEqual(['playerId', 'status']);

    fireEvent.click(screen.getByTestId('attendance-done'));
    expect(screen.queryByTestId('card-attendance')).not.toBeInTheDocument();
  });

  it('shows a stored late as present and excused as absent; a tap flips them to the other state', async () => {
    const { latest } = renderCard(cardSession({ attendance: [{ playerId: 'p1', status: 'late' }, { playerId: 'p2', status: 'excused' }] }));
    expect(screen.getByTestId('card-attendance-count')).toHaveTextContent('5/6');
    fireEvent.click(screen.getByTestId('card-attendance-open'));
    const sheet = screen.getByTestId('card-attendance');
    expect(within(sheet).getByRole('button', { name: /^Aino:/ })).toHaveAttribute('data-status', 'present');
    expect(within(sheet).getByRole('button', { name: /^Bea:/ })).toHaveAttribute('data-status', 'absent');
    expect(sheet).not.toHaveTextContent(/Late|Excused/);
    await act(async () => fireEvent.click(within(sheet).getByRole('button', { name: /^Aino:/ })));
    expect(latest().attendance.find((a) => a.playerId === 'p1')?.status).toBe('absent');
    await act(async () => fireEvent.click(within(sheet).getByRole('button', { name: /^Bea:/ })));
    expect(latest().attendance.find((a) => a.playerId === 'p2')?.status).toBe('present');
  });

  it('tells the coach when a change could not be saved', async () => {
    renderCard(cardSession(), false);
    fireEvent.click(screen.getByTestId('card-attendance-open'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Aino:/ })));
    expect(screen.getByTestId('card-save-failed')).toBeInTheDocument();
  });

  /** @critical Q6: the groups follow attendance; the re-split uses only the players here. */
  it('shows groups without absent players and re-splits from the players here', async () => {
    const base = cardSession();
    const st = base.blocks[2] as StationsBlock;
    const { onChange, latest } = renderCard({
      ...base,
      attendance: [
        { playerId: 'p1', status: 'present' },
        { playerId: 'p2', status: 'absent' },
        { playerId: 'p3', status: 'excused' },
        { playerId: 'p4', status: 'late' },
      ],
      blocks: [base.blocks[0], base.blocks[1], { ...st, groups: [['p1', 'p2', 'p3'], ['p4'], ['p5', 'p6']] }],
    });
    // Away players are left out of the shown groups.
    expect(within(screen.getByTestId('card-groups')).getAllByRole('listitem').map((g) => g.textContent)).toEqual([
      'G1 (Group 1) · 1: Aino',
      'G2 (Group 2) · 1: Dani',
      'G3 (Group 3) · 2: Eli, Fia',
    ]);
    expect(screen.getByTestId('card-attendance-count')).toHaveTextContent('4/6');

    await act(async () => fireEvent.click(screen.getByTestId('card-regroup')));
    expect(onChange).toHaveBeenCalledTimes(1);
    const saved = latest().blocks[2] as StationsBlock;
    expect(saved.groups).toEqual([['p1', 'p6'], ['p4'], ['p5']]);
    expect(latest().attendance).toHaveLength(4);
  });
});
