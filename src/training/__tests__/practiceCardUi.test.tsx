import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { drill, session } from '../../../tests/fixtures/training';
import RastiRun from '../RastiRun';
import { rastiSections } from '../rasti';
import PracticeCard from '../PracticeCard';
import PastSessionView from '../PastSessionView';
import type { ActiveTimeRecord } from '../activeTime';
import { RUN_CLOCK_FONT, RUN_FIT_STEPS, runPoints } from '../PracticeRun';
import type { DrillDiagram, GroupsBlock, TrainingSession } from '../types';
import { __resetModalHardwareBackForTests } from '@/hooks/useModalHardwareBack';

/** Ryhmissä is hidden for now (#20); these tests cover the kept code with it on, and the hidden UI with it off. */
const mockGroups = { on: true };
jest.mock('../feature', () => ({
  ...jest.requireActual('../feature'),
  get TRAINING_GROUPS_ENABLED() {
    return mockGroups.on;
  },
}));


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
}));
jest.mock('../usePracticeTeams', () => ({ usePracticeTeams: () => [{ id: 'team_1', name: 'PEPO P10' }] }));
// The whole age group (#2): the master roster; attendance on / off and the levels from the training settings.
const mockSettings = {
  attendanceEnabled: true,
  levels: [
    { id: 'k', name: 'Kilpa' },
    { id: 'h', name: 'Harraste' },
  ],
  playerLevels: {},
};
const mockSaveRun = jest.fn().mockResolvedValue(true);
const mockRuns: Record<string, unknown> = {};
jest.mock('../useTrainingSettings', () => ({
  useTrainingRoster: () => mockRoster,
  useTrainingSettings: () => ({ ...mockSettings, runs: mockRuns, update: jest.fn(), saveRun: mockSaveRun }),
}));
jest.mock('@/hooks/usePersonnel', () => ({
  usePersonnel: () => ({
    data: [
      { id: 'personnel_1', name: 'Ville', role: 'head_coach' },
      { id: 'personnel_2', name: 'Sanna', role: 'coach' },
    ],
  }),
}));
const mockSyncWakeLock = jest.fn().mockResolvedValue(undefined);
jest.mock('@/hooks/useWakeLock', () => ({ useWakeLock: () => ({ syncWakeLock: mockSyncWakeLock }) }));
/** The card's toasts (r35 Q3: the stand-alone clock stopped at Aloita). */
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
/** Aktiivinen aika's saved measurements (the live one stays real, in localStorage). */
const mockActiveRecords: { records: unknown[]; save: jest.Mock } = { records: [], save: jest.fn(async (r: unknown) => r) };
jest.mock('../useActiveTime', () => ({
  ...jest.requireActual('../liveActiveTime'),
  useActiveTimeRecords: () => ({ records: mockActiveRecords.records, isLoading: false, save: mockActiveRecords.save }),
}));
/** The share sheet reads the drill library (a harjoite's equipment); none here. */
jest.mock('../useDrills', () => ({ useCoachSports: () => ({ main: 'soccer' }), useDrills: () => ({ drills: [], isLoading: false, isError: false }) }));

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
  return { onChange, onEdit, onClose, latest: () => current, unmount: () => view.unmount() };
}

const currentBlocks = () =>
  screen.getAllByTestId('card-block').flatMap((b, i) => (b.getAttribute('data-current') === 'true' ? [i] : []));


/**
 * The test setup gives localStorage and sessionStorage ONE shared mock; the live
 * run moves from one to the other, so these tests give sessionStorage its own.
 */
function separateSessionStorage(): () => void {
  const original = window.sessionStorage;
  const store = new Map<string, string>();
  const own = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
  Object.defineProperty(window, 'sessionStorage', { value: own, configurable: true, writable: true });
  return () => Object.defineProperty(window, 'sessionStorage', { value: original, configurable: true, writable: true });
}

/** The live run is kept in localStorage (Treenit back fix): clear it between tests. */
const clearRuns = () => {
  const keys = Array.from({ length: window.localStorage.length }, (_, i) => window.localStorage.key(i) ?? '');
  for (const key of keys) {
    if (key.startsWith('matchops.training.timer.') || key.startsWith('matchops.training.finished.') || key.startsWith('matchops.training.activeTime.'))
      window.localStorage.removeItem(key);
  }
};

/** The device back: one popstate through the real back stack (history itself is stubbed). */
const deviceBack = () =>
  act(() => {
    window.dispatchEvent(new PopStateEvent('popstate'));
  });

let historySpies: jest.SpyInstance[] = [];
let restoreSession: () => void = () => {};
beforeEach(() => {
  restoreSession = separateSessionStorage();
  __resetModalHardwareBackForTests();
  historySpies = [
    jest.spyOn(window.history, 'pushState').mockImplementation(() => {}),
    jest.spyOn(window.history, 'back').mockImplementation(() => {}),
    jest.spyOn(window.history, 'go').mockImplementation(() => {}),
  ];
});
afterEach(() => {
  historySpies.forEach((s) => s.mockRestore());
  restoreSession();
});

beforeEach(() => {
  jest.clearAllMocks();
  window.sessionStorage.clear();
  clearRuns();
  window.localStorage.removeItem('matchops.training.cardViewer');
  // The one-time "tap to enlarge" hint is seen: tests of it clear this themselves.
  window.localStorage.setItem('matchops.training.thumbHintSeen', '1');
  mockSettings.attendanceEnabled = true;
});
afterEach(() => {
  jest.useRealTimers();
});

/** The orange cue's small "Close". */
const closeCue = () => fireEvent.click(screen.getByTestId('rasti-cue-close'));

describe('PracticeCard: the session at a glance', () => {
  /** @critical A4: every harjoite in order with clock times, a B part with the rotation table. */
  it('shows the header, the harjoitteet with clock times, pistes, rotation, groups and coaching points', () => {
    renderCard(cardSession({ expectedCount: 30 }));
    const card = screen.getByTestId('practice-card');
    expect(within(card).getByRole('heading', { name: 'Syötöt' })).toBeInTheDocument();
    // U11: the coach's only team names the practice, as on the PDF.
    expect(card).toHaveTextContent('PEPO P10 · ');
    expect(card).not.toHaveTextContent('Whole age group');
    expect(screen.getByTestId('card-meta')).toHaveTextContent('17:30–18:19 · 49 min · Kimpinen · ≈30 players · Ville');
    // The warm-up converted from the old warm-up block: its text as the instructions (r5: under its head).
    fireEvent.click(within(screen.getAllByTestId('card-block')[0]).getByTestId('card-block-toggle'));
    expect(screen.getAllByTestId('card-description')[0]).toHaveTextContent('Jog Two laps');
    expect(screen.getByTestId('card-model')).toHaveTextContent('B · Stations, groups rotate');
    // #10: the coach's name on their piste.
    expect(screen.getAllByTestId('card-station-coach').map((x) => x.textContent)).toEqual(['Ville']);
    expect(screen.getAllByTestId('card-block-time').map((x) => x.textContent)).toEqual(['17:30–17:40', '17:40–17:55', '17:55–18:19']);
    expect(screen.getAllByTestId('card-station')).toHaveLength(3);
    // Rotation rows by clock time: 17:55, 18:03, 18:11; group 1 starts at A.
    const rows = screen.getAllByTestId('card-rotation-row');
    expect(rows.map((r) => within(r).getByRole('rowheader').textContent)).toEqual(['17:55', '18:03', '18:11']);
    expect(within(rows[0]).getAllByRole('cell').map((c) => c.textContent)).toEqual(['G1', 'G2', 'G3']);
    expect(within(rows[1]).getAllByRole('cell').map((c) => c.textContent)).toEqual(['G3', 'G1', 'G2']);
    // Six players, no stored groups: split evenly.
    expect(within(screen.getByTestId('card-groups')).getAllByRole('listitem').map((g) => g.textContent)).toEqual([
      'Group 1 · 2: Aino, Dani',
      'Group 2 · 2: Bea, Eli',
      'Group 3 · 2: Cia, Fia',
    ]);
    expect(screen.getByTestId('card-points')).toHaveTextContent('Open body shape');
    // r5: never "6/6" by default - nothing is marked until the coach marks it.
    expect(screen.getByTestId('card-attendance-count')).toHaveTextContent('not marked');
    // The screen stays awake while the card is open.
    expect(mockSyncWakeLock).toHaveBeenCalledWith(true);
  });

  /**
   * Design review C1-C3 (layout guards; jsdom has no layout): the drill's name
   * is whole text on its own line and the whole head opens the drill (C1);
   * Share / Edit sit under the title, not beside it, and minutes never break
   * from "min" (C3).
   * @edge-case
   */
  it('a block head shows the whole name; its picture across the card opens the drill; Share and Edit are under the title', () => {
    renderCard(cardSession());
    const block = screen.getAllByTestId('card-block')[1];
    const name = within(block).getByTestId('card-block-name');
    expect(name).toHaveTextContent('Rondo 4v1');
    expect(name.className).toContain('break-words');
    expect(name.className).not.toMatch(/truncate|line-clamp/);
    expect(within(block).getByTestId('card-drill-thumb').className).toContain('w-full');
    fireEvent.click(within(block).getByTestId('card-drill-thumb'));
    expect(screen.getByTestId('card-drill-view')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('card-drill-close'));

    const title = screen.getByRole('heading', { level: 2, name: /./ });
    const share = screen.getByTestId('card-share');
    expect(title.parentElement?.contains(share)).toBe(false);
    expect(screen.getByTestId('card-meta').textContent).toContain('49\u00a0min');
  });

  /** C2: the timer's main button has a short label (its full name for assistive tech). */
  /**
   * r29 O9 V3: "+1 min" sits on the clock row. r36 T32 (variant A): the bottom row is stop, previous,
   * the big measurement button (Tauko / Jatka, the rest of the width, its label never cut) and a
   * small ⏭ (Seuraava).
   */
  it('the running timer: "+1 min" by the clock; stop, previous, a wide Tauko and ⏭ on one row', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    renderCard(cardSession());
    fireEvent.click(screen.getByTestId('timer-start'));
    const next = screen.getByTestId('timer-next');
    expect(next).toHaveAccessibleName('Next drill');
    expect(next).toHaveTextContent('');
    const big = screen.getByTestId('active-toggle');
    // The visible label (the button also holds an aria-hidden copy it measures the icon's room on).
    expect(screen.getByTestId('measure-button-label')).toHaveTextContent(/^Pause$/);
    expect(big).toHaveAccessibleName('Pause: Press when the drill stops');
    expect(big).toHaveAttribute('data-action', 'pause');
    // The bottom row keeps one height at every text size (r36): a fixed 56 px, the label on one line.
    expect(big.className.split(' ')).toEqual(expect.arrayContaining(['flex-1', 'h-[56px]', 's1-primary']));
    // The label is never cut: one line, no truncate.
    expect(screen.getByTestId('measure-button-label').className).toContain('whitespace-nowrap');
    expect(screen.getByTestId('measure-button-label').className).not.toContain('truncate');
    expect(big.parentElement).toBe(next.parentElement);
    expect(next.parentElement?.contains(screen.getByTestId('timer-stop'))).toBe(true);
    // The status line sits right above the row.
    expect(screen.getByTestId('measure-line')).toHaveAttribute('data-state', 'running');
    expect(screen.getByTestId('measure-line').nextElementSibling).toBe(next.parentElement);
    // "+1 min" is on the clock row, not beside Next.
    const add = screen.getByTestId('timer-add-minute');
    expect(screen.getByTestId('run-clock').contains(add)).toBe(true);
    expect(add.parentElement?.contains(next)).toBe(false);
    // The time and the controls are not on one line: the remaining time is in a row above the buttons.
    const remaining = screen.getByTestId('timer-remaining');
    expect(remaining.parentElement?.contains(next)).toBe(false);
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

  /** #9: instructions as paragraphs and the chosen heading of the goals list, inline and full size; a v2 picture. */
  it('shows the instructions as paragraphs and the goals list under its heading; the full view draws a v2 picture', () => {
    const v2 = {
      ...drill().diagram!,
      objects: [{ type: 'goal' as const, x: 34, y: 5, rot: 90 }],
      arrows: [{ kind: 'pass' as const, from: [10, 10] as [number, number], to: [30, 40] as [number, number], bend: 0.3, n: 1 }],
      zones: [{ kind: 'rect' as const, x: 0, y: 0, w: 30, h: 30, shade: 'dark' as const }],
      texts: [{ x: 34, y: 90, text: '20 m' }],
    };
    const base = cardSession();
    renderCard({
      ...base,
      blocks: base.blocks.map((b) =>
        b.type === 'activity' && b.drillId === 'drill_1'
          ? { ...b, diagram: v2, tacticalPoints: ['Find the third man'], description: 'First paragraph.\n\nSecond paragraph.' }
          : b,
      ),
    });
    // O10: the card shows Painopisteet; Taktinen sisältö is a list of its own in the open details and the drill view.
    const points = screen.getAllByTestId('card-points-heading').map((h) => h.textContent);
    expect(points).toContain('Key points');
    expect(points).not.toContain('Tactical content');
    fireEvent.click(screen.getByRole('button', { name: 'Open the drill: Rondo 4v1' }));
    const viewer = screen.getByTestId('card-drill-view');
    expect(within(viewer).getByRole('heading', { name: 'Key points' })).toBeInTheDocument();
    expect(within(viewer).getByRole('heading', { name: 'Tactical content' })).toBeInTheDocument();
    expect(within(viewer).getByTestId('card-drill-points-tactical')).toHaveTextContent('Find the third man');
    expect(within(within(viewer).getByTestId('card-drill-description')).getAllByTestId('text-paragraph').map((p) => p.textContent)).toEqual([
      'First paragraph.',
      'Second paragraph.',
    ]);
    expect(within(viewer).getByTestId('diagram-object')).toHaveAttribute('data-rot', '90');
    expect(within(viewer).getByTestId('diagram-arrow')).toHaveAttribute('data-bent', 'true');
    expect(within(viewer).getByTestId('diagram-arrow-number')).toHaveTextContent('1');
    expect(within(viewer).getByTestId('diagram-zone')).toHaveAttribute('data-shade', 'dark');
    expect(within(viewer).getByTestId('diagram-text')).toHaveTextContent('20 m');
  });

  /** #31: Helpota / Vaikeuta on the card (compact) and in the drill view; nothing when the drill has none. */
  it('shows Helpota / Vaikeuta on the card and in the drill view', () => {
    const base = cardSession();
    renderCard({
      ...base,
      blocks: base.blocks.map((b) =>
        b.type === 'activity' && b.drillId === 'drill_1' ? { ...b, easier: 'Isompi ruutu', harder: 'Kaksi kosketusta' } : b,
      ),
    });
    // r5: folded away until the head is opened (the plan was a wall of text).
    expect(screen.queryByTestId('card-adaptations')).not.toBeInTheDocument();
    const head = within(screen.getAllByTestId('card-block')[1]).getByTestId('card-block-toggle');
    expect(head).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(head);
    expect(head).toHaveAttribute('aria-expanded', 'true');
    const compact = screen.getAllByTestId('card-adaptations');
    expect(compact).toHaveLength(1);
    expect(compact[0].textContent).toBe('Easier:Isompi ruutuHarder:Kaksi kosketusta');
    fireEvent.click(screen.getByRole('button', { name: 'Open the drill: Rondo 4v1' }));
    const viewer = screen.getByTestId('card-drill-view');
    const adapt = within(viewer).getByTestId('card-drill-adaptations');
    expect(within(adapt).getByRole('heading', { name: 'Easier' })).toBeInTheDocument();
    expect(within(adapt).getByText('Kaksi kosketusta')).toBeInTheDocument();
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

  /**
   * r28 O8 (owner): opened late, the clock highlights a later block, but Start begins from the first -
   * the button says "Start from the beginning" and a quiet line names the block on schedule now.
   * @critical
   */
  it('opened late: "Start from the beginning" with the block on schedule now; on time or another day plain Start', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 8, 18, 5) });
    const s = cardSession();
    renderCard(s);
    expect(currentBlocks()).toEqual([2]);
    expect(screen.getByTestId('timer-start')).toHaveTextContent('Start from the beginning');
    // The third block (on now by the clock) is the groups part.
    expect(screen.getByTestId('timer-schedule-now')).toHaveTextContent(/^On schedule now: In groups$/);
    cleanup();
    jest.useFakeTimers({ now: new Date(2026, 11, 9, 17, 45) });
    renderCard(s);
    expect(screen.getByTestId('timer-start')).toHaveTextContent(/^Start$/);
    expect(screen.queryByTestId('timer-schedule-now')).not.toBeInTheDocument();
  });

  it('Edit and Close reach the Training tab', () => {
    const { onEdit, onClose } = renderCard(cardSession());
    fireEvent.click(screen.getByTestId('card-edit'));
    expect(onEdit).toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('card-close'));
    expect(onClose).toHaveBeenCalled();
  });
});

const runIndex = () => Number(screen.getByTestId('run-now').getAttribute('data-index'));

describe('PracticeCard: run mode (r5)', () => {
  /** @critical start / next block / finish into the summary; the time left and the next station change. */
  it('starts, counts down, moves block by block and finishes into the summary', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    renderCard(cardSession());
    fireEvent.click(screen.getByTestId('timer-start'));
    expect(screen.getByTestId('practice-run')).toBeInTheDocument();
    expect(runIndex()).toBe(0);
    expect(screen.getByTestId('run-ordinal')).toHaveTextContent('Drill 1 / 3');
    // 10:00 start + 49 min of blocks.
    expect(screen.getByTestId('run-ends')).toHaveTextContent('Practice ends 10:49');
    expect(screen.getByTestId('timer-remaining')).toHaveTextContent('10:00');
    // r29 O9 (owner: option A): the end time beside the clock, no words; read out in full.
    expect(screen.getByTestId('run-caption')).toHaveTextContent(/^→ 10:10$/);
    expect(screen.getByTestId('run-caption')).toHaveAttribute('aria-label', 'Drill ends 10:10');
    expect(screen.getByTestId('run-next-text')).toHaveTextContent(/^Rondo 4v1$/);
    expect(screen.getAllByTestId('run-segment').map((x) => x.getAttribute('data-state'))).toEqual(['on', 'todo', 'todo']);
    act(() => {
      jest.advanceTimersByTime(65_000);
    });
    expect(screen.getByTestId('timer-remaining')).toHaveTextContent('8:55');

    fireEvent.click(screen.getByTestId('timer-next'));
    expect(runIndex()).toBe(1);
    expect(screen.getByTestId('timer-remaining')).toHaveTextContent('15:00');
    expect(screen.getByTestId('run-name')).toHaveTextContent('Rondo 4v1');
    expect(screen.getByTestId('run-points')).toHaveTextContent('Open body shape');
    expect(screen.getByTestId('run-hero')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('timer-next'));
    expect(runIndex()).toBe(2);
    expect(screen.getByTestId('timer-rotation')).toHaveTextContent('Next change 8:00');
    // Its fixed place: in the clock row, by the clock.
    expect(within(screen.getByTestId('run-clock')).getByTestId('timer-rotation')).toBeInTheDocument();
    expect(screen.getByTestId('timer-next')).toHaveAccessibleName('Finish');

    // r36 (logic review #5): ⏭ on the last block asks first, like ⏹.
    fireEvent.click(screen.getByTestId('timer-next'));
    expect(screen.queryByTestId('practice-summary')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(screen.getByTestId('practice-summary')).toBeInTheDocument();
    expect(screen.getByTestId('summary-drills')).toHaveTextContent('3/3');
    expect(window.localStorage.getItem('matchops.training.timer.ts_1')).toBeNull();
  });

  /** @critical owner r5: no pause - a block whose time is up moves on by itself; a sleeping phone catches up exactly. */
  it('moves on by itself when a block ends, and catches up after a long sleep', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    renderCard(cardSession());
    fireEvent.click(screen.getByTestId('timer-start'));
    act(() => {
      jest.advanceTimersByTime(10 * 60_000);
    });
    expect(runIndex()).toBe(1);
    expect(screen.getByTestId('timer-remaining')).toHaveTextContent('15:00');
    // The last 30 s turn the countdown amber.
    act(() => {
      jest.advanceTimersByTime(14 * 60_000 + 31_000);
    });
    expect(screen.getByTestId('timer-remaining')).toHaveAttribute('data-warning', 'true');
    // Asleep past the end of everything: the summary, with the planned end as the end time.
    act(() => {
      jest.setSystemTime(new Date(2026, 11, 1, 12, 0));
      jest.advanceTimersByTime(1000);
    });
    expect(screen.getByTestId('practice-summary')).toBeInTheDocument();
    expect(screen.getByTestId('summary-line')).toHaveTextContent('10:00–10:49');
    expect(screen.getByTestId('summary-minutes')).toHaveTextContent('49min');
  });

  it('+1 min lengthens the block on; previous goes back to the start of the one before', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    renderCard(cardSession());
    fireEvent.click(screen.getByTestId('timer-start'));
    expect(screen.getByTestId('timer-previous')).toBeDisabled();
    fireEvent.click(screen.getByTestId('timer-add-minute'));
    expect(screen.getByTestId('timer-remaining')).toHaveTextContent('11:00');
    expect(screen.getByTestId('run-ends')).toHaveTextContent('Practice ends 10:50');
    fireEvent.click(screen.getByTestId('timer-next'));
    expect(screen.getByTestId('timer-remaining')).toHaveTextContent('15:00');
    fireEvent.click(screen.getByTestId('timer-previous'));
    expect(runIndex()).toBe(0);
    expect(screen.getByTestId('timer-remaining')).toHaveTextContent('10:00');
  });

  /** owner: blue = break; a break shows what comes next. */
  it('a break is blue, is not counted as a drill and shows what comes next', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    const base = cardSession();
    const drink = { id: 'b_break', type: 'activity' as const, phase: 'break' as const, minutes: 5, drillId: null };
    renderCard({ ...base, blocks: [base.blocks[0], drink, base.blocks[1]] });
    fireEvent.click(screen.getByTestId('timer-start'));
    expect(screen.getByTestId('run-next-text')).toHaveTextContent(/^Break$/);
    expect(screen.getAllByTestId('run-segment')[1]).toHaveAttribute('data-break', 'true');
    fireEvent.click(screen.getByTestId('timer-next'));
    expect(screen.getByTestId('run-now')).toHaveAttribute('data-break', 'true');
    expect(screen.getByTestId('run-ordinal')).toHaveTextContent('Break');
    // r29 O9: the break is one slim row; the next drill's picture fills the room, its name and points under it.
    expect(screen.getByTestId('run-break')).toHaveTextContent('Break');
    expect(within(screen.getByTestId('run-break-next')).getByTestId('run-hero')).toBeInTheDocument();
    expect(screen.getByTestId('run-break-next-name')).toHaveTextContent('Rondo 4v1');
    expect(screen.getByTestId('run-points')).toHaveTextContent('Open body shape');
    // r36 owner review: in a break the big "Next: X" moves on; the small ⏭ (the same action) is gone.
    expect(screen.queryByTestId('timer-next')).not.toBeInTheDocument();
    expect(screen.getByTestId('timer-previous').parentElement!.children).toHaveLength(3);
    fireEvent.click(screen.getByTestId('measure-next'));
    expect(screen.getByTestId('run-ordinal')).toHaveTextContent('Drill 2 / 2');
  });

  /**
   * r29 O9 (owner BLOCKER, V3): the run view is ONE screen that never scrolls - the body is
   * exactly the screen's height and hides overflow; the controls are one row.
   * @critical
   */
  it('is one fixed screen: no scrolling body, the clock row and one row of controls', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    renderCard(cardSession());
    fireEvent.click(screen.getByTestId('timer-start'));
    expect(screen.getByTestId('practice-card')).toHaveClass('run-one-screen');
    const body = screen.getByTestId('practice-run');
    expect(body).toHaveClass('overflow-hidden');
    expect(body.className).not.toMatch(/overflow-y-auto/);
    expect(body.querySelector('.overflow-y-auto')).toBeNull();
    const controls = screen.getByTestId('card-timer');
    for (const id of ['timer-remaining', 'run-caption', 'timer-add-minute', 'timer-stop', 'timer-previous', 'timer-next']) {
      expect(within(controls).getByTestId(id)).toBeInTheDocument();
    }
    // Stop, previous and Seuraava share one row.
    expect(screen.getByTestId('timer-stop').parentElement).toBe(screen.getByTestId('timer-next').parentElement);
    expect(screen.getByTestId('timer-previous').parentElement).toBe(screen.getByTestId('timer-next').parentElement);
  });

  /**
   * r29 O9 + O10: up to three Painopisteet (two lines each); "+N more" counts the rest and the
   * Tekninen / Taktinen sisältö, and opens the full screen with every list.
   */
  it('shows three points at most; "+N more" opens all the lists on the full screen', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    const base = cardSession();
    renderCard({
      ...base,
      blocks: base.blocks.map((b, i) =>
        i === 0 && b.type === 'activity'
          ? { ...b, diagram: base.blocks[1].type === 'activity' ? base.blocks[1].diagram : null, coachingPoints: ['P1', 'P2', 'P3', 'P4'], technicalPoints: ['T1'], tacticalPoints: ['K1', 'K2'] }
          : b,
      ),
    });
    fireEvent.click(screen.getByTestId('timer-start'));
    const points = screen.getByTestId('run-points');
    expect(within(points).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['1P1', '2P2', '3P3']);
    for (const li of within(points).getAllByRole('listitem')) expect(li.querySelector('.line-clamp-2')).not.toBeNull();
    // 1 more Painopiste + 1 technical + 2 tactical.
    expect(screen.getByTestId('run-points-more')).toHaveTextContent('+4 more');
    fireEvent.click(screen.getByTestId('run-points-more'));
    const viewer = screen.getByTestId('diagram-fullscreen-view');
    expect(within(viewer).getByTestId('diagram-fullscreen-list-goals')).toHaveTextContent('P4');
    expect(within(viewer).getByTestId('diagram-fullscreen-list-technical')).toHaveTextContent('Technical content');
    expect(within(viewer).getByTestId('diagram-fullscreen-list-tactical')).toHaveTextContent('K2');
  });

  it('a harjoite with no picture: "+N more" opens its lists on their own', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    const base = cardSession();
    renderCard({
      ...base,
      blocks: base.blocks.map((b, i) => (i === 0 && b.type === 'activity' ? { ...b, diagram: null, coachingPoints: ['P1'], tacticalPoints: ['K1'] } : b)),
    });
    fireEvent.click(screen.getByTestId('timer-start'));
    expect(screen.queryByTestId('run-hero')).not.toBeInTheDocument();
    expect(screen.getByTestId('run-points-more')).toHaveTextContent('+1 more');
    fireEvent.click(screen.getByTestId('run-points-more'));
    expect(within(screen.getByTestId('diagram-fullscreen-view')).getByTestId('diagram-fullscreen-list-tactical')).toHaveTextContent('K1');
  });

  it('no "+N more" when the three points are all there is', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    renderCard(cardSession());
    fireEvent.click(screen.getByTestId('timer-start'));
    fireEvent.click(screen.getByTestId('timer-next'));
    expect(screen.getByTestId('run-points')).toHaveTextContent('Open body shape');
    expect(screen.queryByTestId('run-points-more')).not.toBeInTheDocument();
  });

  /** @edge-case iPhone Safari has no navigator.vibrate: the switch is not shown at all. */
  it('hides the vibration switch where the browser cannot vibrate', () => {
    expect(typeof (window.navigator as unknown as { vibrate?: unknown }).vibrate).not.toBe('function');
    renderCard(cardSession());
    // The switch sits beside Start, before the run.
    expect(screen.getByTestId('timer-start')).toBeInTheDocument();
    expect(screen.queryByTestId('timer-vibrate')).not.toBeInTheDocument();
  });

  /** @critical owner 2026-12-04: a short vibration at each station change and block end; can be turned off. */
  it('vibrates at a station change and at the block end, and not when turned off', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    const vibrate = jest.fn().mockReturnValue(true);
    Object.defineProperty(window.navigator, 'vibrate', { value: vibrate, configurable: true, writable: true });
    try {
      const first = render(<PracticeCard session={cardSession()} onChange={jest.fn()} onClose={jest.fn()} />);
      expect(screen.getByTestId('timer-vibrate')).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(screen.getByTestId('timer-start'));
      act(() => {
        jest.advanceTimersByTime(10 * 60_000);
      });
      expect(vibrate).toHaveBeenCalledTimes(1);
      expect(vibrate).toHaveBeenLastCalledWith([250, 120, 250]);

      fireEvent.click(screen.getByTestId('timer-next'));
      act(() => {
        jest.advanceTimersByTime(8 * 60_000);
      });
      expect(vibrate).toHaveBeenCalledTimes(2);
      expect(vibrate).toHaveBeenLastCalledWith([200]);
      first.unmount();
      clearRuns();

      // Off (set on the plan, before Start): nothing buzzes.
      render(<PracticeCard session={cardSession()} onChange={jest.fn()} onClose={jest.fn()} />);
      fireEvent.click(screen.getByTestId('timer-vibrate'));
      expect(screen.getByTestId('timer-vibrate')).toHaveAttribute('aria-pressed', 'false');
      expect(window.localStorage.getItem('matchops.training.vibrate')).toBe('off');
      fireEvent.click(screen.getByTestId('timer-start'));
      act(() => {
        jest.advanceTimersByTime(10 * 60_000);
      });
      expect(vibrate).toHaveBeenCalledTimes(2);
    } finally {
      delete (window.navigator as unknown as { vibrate?: unknown }).vibrate;
      window.localStorage.removeItem('matchops.training.vibrate');
    }
  });

  it('scrolls the block on now into view when the card opens', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 8, 18, 5) });
    // The block on now sits 700 px down the card's scrolling body; it lands 12 px under the body's top.
    const real = HTMLElement.prototype.getBoundingClientRect;
    const spy = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const rect = real.call(this);
      const current = this.getAttribute('data-testid') === 'card-block' && this.getAttribute('data-current') === 'true';
      return { ...rect, top: current ? 700 : 0, toJSON: () => ({}) } as DOMRect;
    });
    try {
      renderCard(cardSession());
      expect(screen.getByTestId('practice-card-body').scrollTop).toBe(700 - 12);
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
    expect(runIndex()).toBe(1);
  });

  /**
   * Owner 2026-12-11: back in run mode closes the card but the practice keeps
   * running - the timer stays in localStorage (an app exit does not lose it).
   * @critical
   */
  it('back while running closes the card and keeps the practice running (stored in localStorage)', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    const { onClose } = renderCard(cardSession());
    fireEvent.click(screen.getByTestId('timer-start'));
    fireEvent.click(screen.getByTestId('timer-next'));
    deviceBack();
    expect(onClose).toHaveBeenCalledTimes(1);
    const stored = JSON.parse(window.localStorage.getItem('matchops.training.timer.ts_1') ?? 'null');
    expect(stored).toEqual(expect.objectContaining({ blockIndex: 1 }));
    expect(window.sessionStorage.getItem('matchops.training.timer.ts_1')).toBeNull();
  });

  it('the stop question: back answers "Keep going" and the practice runs on', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    const { onClose } = renderCard(cardSession());
    fireEvent.click(screen.getByTestId('timer-start'));
    fireEvent.click(screen.getByTestId('timer-stop'));
    expect(screen.getByRole('heading', { name: 'End the practice?' })).toBeInTheDocument();
    deviceBack();
    expect(screen.queryByRole('heading', { name: 'End the practice?' })).not.toBeInTheDocument();
    expect(screen.getByTestId('practice-run')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a run kept by the earlier version (sessionStorage) is picked up and moved to localStorage', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 5) });
    const startedAt = new Date(2026, 11, 1, 10, 0).getTime();
    window.sessionStorage.setItem('matchops.training.timer.ts_1', JSON.stringify({ blockIndex: 0, startedAt, runStartedAt: startedAt, done: [] }));
    renderCard(cardSession());
    expect(screen.getByTestId('practice-run')).toBeInTheDocument();
    expect(window.sessionStorage.getItem('matchops.training.timer.ts_1')).toBeNull();
    expect(window.localStorage.getItem('matchops.training.timer.ts_1')).not.toBeNull();
  });

  it('a stale run (started over 12 h ago) is dropped: the card opens on its plan', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 2, 10, 0) });
    const startedAt = new Date(2026, 11, 1, 9, 0).getTime();
    window.localStorage.setItem('matchops.training.timer.ts_1', JSON.stringify({ blockIndex: 0, startedAt, runStartedAt: startedAt, done: [] }));
    renderCard(cardSession());
    expect(screen.queryByTestId('practice-run')).not.toBeInTheDocument();
    expect(screen.getByTestId('timer-start')).toBeInTheDocument();
    expect(window.localStorage.getItem('matchops.training.timer.ts_1')).toBeNull();
  });

  /**
   * Release review U3: the stop square sits next to "Next" - one mis-tap on the
   * field must not end the practice. Stop asks; "Keep going" keeps the timer;
   * "Stop" ends the practice into the summary (the drill on is not counted done).
   * @critical
   */
  it('stop asks first: "Keep going" keeps the running timer, "Stop" ends into the summary', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    renderCard(cardSession());
    fireEvent.click(screen.getByTestId('timer-start'));
    fireEvent.click(screen.getByTestId('timer-next'));
    fireEvent.click(screen.getByTestId('timer-stop'));
    expect(screen.getByRole('heading', { name: 'End the practice?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep going' }));
    expect(screen.queryByRole('heading', { name: 'End the practice?' })).not.toBeInTheDocument();
    expect(screen.getByTestId('timer-next')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('timer-stop'));
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(screen.getByTestId('practice-summary')).toBeInTheDocument();
    expect(screen.getByTestId('summary-drills')).toHaveTextContent('1/3');
  });
});

describe('PracticeCard: Aktiivinen aika and rastit (owner 2026-12-18)', () => {
  /** Warm-up 10, three 8-minute harjoitteet, a 20-minute game: 10:00 start. */
  const rastiSession = (marked: boolean) =>
    cardSession({
      blocks: [
        { id: 'w', type: 'activity', phase: 'warmup', minutes: 10, drillId: null, title: 'Lämmittely' },
        ...['Syöttö', 'Kuljetus', 'Maalinteko'].map((title, i) => ({
          id: `r${i}`,
          type: 'activity' as const,
          phase: 'main' as const,
          minutes: 8,
          drillId: null,
          title,
          ...(marked ? { rasti: { section: 'sec1', groups: 3 } } : {}),
        })),
        { id: 'g', type: 'activity', phase: 'main', minutes: 20, drillId: null, title: 'Peli' },
      ],
    });

  /**
   * @critical decision 2: Tauko stops only the active-time clock; the drill countdown runs on.
   * Decision 3: the summary shows the %, and the measurement is saved with the practice.
   */
  it('a plan without rastit starts as before; Tauko pauses only the measurement; the summary shows it', async () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    renderCard(rastiSession(false));
    fireEvent.click(screen.getByTestId('timer-start'));
    expect(screen.queryByTestId('rasti-mode-sheet')).not.toBeInTheDocument();
    expect(screen.getByTestId('practice-run')).toBeInTheDocument();
    act(() => {
      jest.advanceTimersByTime(60_000);
    });
    fireEvent.click(screen.getByTestId('active-toggle'));
    expect(screen.getByTestId('measure-line')).toHaveAttribute('data-state', 'coach');
    expect(screen.getByTestId('active-toggle')).toHaveTextContent('Continue');
    act(() => {
      jest.advanceTimersByTime(60_000);
    });
    // The drill countdown kept running through the pause.
    expect(screen.getByTestId('timer-remaining')).toHaveTextContent('8:00');
    expect(screen.getByTestId('measure-line-text')).toHaveTextContent('Paused 1:00');
    fireEvent.click(screen.getByTestId('active-toggle'));
    expect(screen.getByTestId('measure-line')).toHaveAttribute('data-state', 'running');
    act(() => {
      jest.advanceTimersByTime(2 * 60_000);
    });
    fireEvent.click(screen.getByTestId('timer-stop'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Stop' })));
    expect(screen.getByTestId('practice-summary')).toBeInTheDocument();
    // 4 minutes measured, 1 paused: 75 %.
    expect(screen.getByTestId('active-card-pct')).toHaveTextContent('75');
    expect(mockActiveRecords.save).toHaveBeenCalledTimes(1);
    expect(mockActiveRecords.save.mock.calls[0][0]).toMatchObject({ source: 'run', sessionId: 'ts_1', pauses: [{ from: expect.any(Number), to: expect.any(Number) }] });
  });

  /**
   * r35 rule 12 + Q5: no start question; the set start shows the new-set cue and pauses the measurement
   * until "Aloita kierros 1"; each change shows VAIHTO! and pauses it again, and nothing resumes by itself.
   * @critical
   */
  it('a plan with rastit starts with no question; the new-set cue, VAIHTO and no auto-resume', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    renderCard(rastiSession(true));
    fireEvent.click(screen.getByTestId('timer-start'));
    expect(screen.queryByTestId('rasti-mode-sheet')).not.toBeInTheDocument();
    // The warm-up runs together, in the ordinary run view; next names the set.
    expect(screen.getByTestId('practice-run')).toBeInTheDocument();
    act(() => {
      jest.advanceTimersByTime(10 * 60_000);
    });
    expect(screen.getByTestId('rasti-run')).toBeInTheDocument();
    expect(screen.getByTestId('rasti-set-cue')).toHaveTextContent('STATIONS START');
    expect(screen.getByTestId('rasti-set-cue')).toHaveTextContent('3 groups');
    expect(screen.getByTestId('rasti-set-cue')).toHaveTextContent('3 stations · 8 min a round · groups rotate');
    closeCue();
    expect(screen.queryByTestId('rasti-set-cue')).not.toBeInTheDocument();
    // Forming the groups is a pause too: "Aloita kierros 1".
    expect(screen.getByTestId('rasti-start-round')).toHaveTextContent('Start round 1');
    // r36 owner review: the rasti names are whole (no soft hyphens cutting a word), and the coach's
    // own-rasti control is a small outlined person button with no text (no claim on every row); the
    // rasti picked shows the "My station" chip, one at a time, and "Show all" clears it.
    const names = screen.getAllByTestId('rasti-row-name').map((n) => n.textContent);
    expect(names).toEqual(['Syöttö', 'Kuljetus', 'Maalinteko']);
    expect(names.join('')).not.toContain('\u00ad');
    const marks = screen.getAllByTestId('rasti-mine');
    expect(marks).toHaveLength(3);
    expect(marks[1]).toHaveTextContent('');
    expect(marks[1]).toHaveAccessibleName('Mark as my station: Kuljetus');
    expect(screen.queryByTestId('rasti-mine-marked')).not.toBeInTheDocument();
    fireEvent.click(marks[1]);
    expect(screen.getByTestId('rasti-mine-marked')).toHaveTextContent('My station');
    expect(screen.getByTestId('rasti-mine-view')).toHaveTextContent('Station 2');
    // T37 (owner 2026-12-20): the other rastit's small boxes wrap two a row and their names break only
    // between words - no hyphen, no break inside a word - with "…" past two lines.
    expect(screen.getByTestId('rasti-others')).toHaveClass('flex-wrap');
    for (const n of within(screen.getByTestId('rasti-others')).getAllByTestId('rasti-row-name')) {
      expect(n).toHaveClass('line-clamp-2', '[hyphens:none]', '[overflow-wrap:normal]', '[word-break:normal]');
      expect(n).not.toHaveClass('break-words');
    }
    expect(screen.queryAllByTestId('rasti-mine')).toHaveLength(0);
    fireEvent.click(screen.getByTestId('rasti-show-all'));
    expect(screen.queryByTestId('rasti-mine-marked')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('rasti-mine')).toHaveLength(3);
    // Q5: no auto-resume, even after minutes; after 3 min the reminder.
    act(() => {
      jest.advanceTimersByTime(2 * 60_000);
    });
    expect(screen.getByTestId('rasti-start-round')).toBeInTheDocument();
    expect(screen.getByTestId('measure-line')).toHaveAttribute('data-state', 'rastiStart');
    expect(screen.getByTestId('measure-line')).not.toHaveAttribute('data-overdue');
    // r36 T32: the round's countdown is never replaced by the change's count-up.
    expect(screen.getByTestId('timer-remaining')).toHaveTextContent('6:00');
    act(() => {
      jest.advanceTimersByTime(60_000);
    });
    expect(screen.getByTestId('measure-line')).toHaveAttribute('data-overdue', 'true');
    expect(screen.getByTestId('measure-line-text')).toHaveTextContent('Paused 3:00');
    expect(screen.getByTestId('timer-remaining')).toHaveTextContent('5:00');
    fireEvent.click(screen.getByTestId('rasti-start-round'));
    expect(screen.queryByTestId('rasti-start-round')).not.toBeInTheDocument();
    act(() => {
      jest.advanceTimersByTime(5 * 60_000);
    });
    // Round 2: VAIHTO! on the whole screen, and the measurement waits for the groups.
    expect(screen.getByTestId('rasti-flash')).toBeInTheDocument();
    expect(screen.getByTestId('rasti-start-round')).toHaveTextContent('Start round 2');
  });

  /**
   * Owner's final review 2026-12-30: a coach tapped the orange screen, believed the round had begun and the
   * measurement stood still. The start is on the screen itself; a tap elsewhere does nothing, and the round
   * never starts by itself.
   * @critical
   */
  it('the orange screens: "Start round N" starts and closes, "Close" only closes, a tap elsewhere does nothing', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    renderCard(rastiSession(true));
    fireEvent.click(screen.getByTestId('timer-start'));
    act(() => {
      jest.advanceTimersByTime(10 * 60_000);
    });
    const line = () => screen.getByTestId('measure-line').getAttribute('data-state');
    fireEvent.click(screen.getByTestId('rasti-set-cue'));
    fireEvent.click(screen.getByText('STATIONS START'));
    expect(screen.getByTestId('rasti-set-cue')).toBeInTheDocument();
    expect(line()).toBe('rastiStart');
    expect(screen.getByTestId('rasti-cue-start')).toHaveTextContent('Start round 1');
    fireEvent.click(screen.getByTestId('rasti-cue-start'));
    expect(screen.queryByTestId('rasti-set-cue')).not.toBeInTheDocument();
    expect(line()).toBe('running');
    act(() => {
      jest.advanceTimersByTime(8 * 60_000);
    });
    expect(line()).toBe('rastiChange');
    fireEvent.click(screen.getByTestId('rasti-flash'));
    expect(screen.getByTestId('rasti-cue-start')).toHaveTextContent('Start round 2');
    closeCue();
    expect(screen.queryByTestId('rasti-flash')).not.toBeInTheDocument();
    expect(line()).toBe('rastiChange');
    fireEvent.click(screen.getByTestId('rasti-start-round'));
    // Left alone, the screen goes by itself and the round still waits.
    fireEvent.click(screen.getByTestId('timer-next'));
    act(() => {
      jest.advanceTimersByTime(9_000);
    });
    expect(screen.queryByTestId('rasti-flash')).not.toBeInTheDocument();
    expect(line()).toBe('rastiChange');
  });

  it('with no live measurement (an old timer) the orange screen has only "Close"', () => {
    const practice = rastiSession(true);
    const onCueClose = jest.fn();
    const onStartRound = jest.fn();
    const startedAt = Date.now();
    render(
      <RastiRun
        session={practice}
        section={rastiSections(practice.blocks)[0]}
        timer={{ blockIndex: 2, startedAt, runStartedAt: startedAt }}
        status={{ blockIndex: 2, remainingSeconds: 480, elapsedSeconds: 0 } as React.ComponentProps<typeof RastiRun>['status']}
        live={null}
        now={startedAt}
        covered={false}
        cue="change"
        onCueClose={onCueClose}
        pauseOverdue={false}
        onToggleActive={jest.fn()}
        onStartRound={onStartRound}
        onNext={jest.fn()}
        onPrevious={jest.fn()}
        onStop={jest.fn()}
      />,
    );
    expect(screen.queryByTestId('rasti-cue-start')).not.toBeInTheDocument();
    closeCue();
    expect(onCueClose).toHaveBeenCalledTimes(1);
    expect(onStartRound).not.toHaveBeenCalled();
  });

  /** r35 rule 18: device back closes the cue first, and only then the card. */
  it('device back over VAIHTO closes the cue, not the card', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    const { onClose } = renderCard(rastiSession(true));
    fireEvent.click(screen.getByTestId('timer-start'));
    act(() => {
      jest.advanceTimersByTime(18 * 60_000);
    });
    expect(screen.getByTestId('rasti-flash')).toBeInTheDocument();
    deviceBack();
    expect(screen.queryByTestId('rasti-flash')).not.toBeInTheDocument();
    expect(screen.getByTestId('rasti-run')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  /** r35 rule 13: ⏭ ends the round now (the next follows with its cue and pause); ⏮ goes back with neither. */
  it('⏭ / ⏮ in the rasti view', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    renderCard(rastiSession(true));
    fireEvent.click(screen.getByTestId('timer-start'));
    act(() => {
      jest.advanceTimersByTime(10 * 60_000);
    });
    closeCue();
    fireEvent.click(screen.getByTestId('rasti-start-round'));
    fireEvent.click(screen.getByTestId('timer-next'));
    expect(screen.getByTestId('rasti-run')).toHaveAttribute('data-round', '2');
    expect(screen.getByTestId('rasti-flash')).toBeInTheDocument();
    expect(screen.getByTestId('rasti-start-round')).toBeInTheDocument();
    closeCue();
    fireEvent.click(screen.getByTestId('rasti-start-round'));
    fireEvent.click(screen.getByTestId('timer-previous'));
    expect(screen.getByTestId('rasti-run')).toHaveAttribute('data-round', '1');
    expect(screen.queryByTestId('rasti-flash')).not.toBeInTheDocument();
    expect(screen.queryByTestId('rasti-start-round')).not.toBeInTheDocument();
    // From round 1, ⏮ goes to the block before the set (the warm-up, the ordinary view).
    fireEvent.click(screen.getByTestId('timer-previous'));
    expect(screen.queryByTestId('rasti-run')).not.toBeInTheDocument();
    // ⏭ from the last round goes past the set.
    fireEvent.click(screen.getByTestId('timer-next'));
    closeCue();
    fireEvent.click(screen.getByTestId('timer-next'));
    closeCue();
    fireEvent.click(screen.getByTestId('timer-next'));
    closeCue();
    expect(screen.getByTestId('rasti-run')).toHaveAttribute('data-round', '3');
    fireEvent.click(screen.getByTestId('timer-next'));
    expect(screen.queryByTestId('rasti-run')).not.toBeInTheDocument();
    expect(screen.getByTestId('practice-run')).toBeInTheDocument();
  });

  /** Rule 15: the first set's cue announces the start; a later set says which it is and asks for new groups. */
  it('two sets: "STATIONS START" for set 1, "STATIONS 2 / 2" and new groups for set 2', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    const two = rastiSession(true);
    const set2 = ['A', 'B'].map((title, i) => ({ id: `q${i}`, type: 'activity' as const, phase: 'main' as const, minutes: 5, drillId: null, title, rasti: { section: 'sec2', groups: 2 } }));
    renderCard({ ...two, blocks: [...two.blocks.slice(0, 4), ...set2, two.blocks[4]] });
    fireEvent.click(screen.getByTestId('timer-start'));
    act(() => {
      jest.advanceTimersByTime(10 * 60_000);
    });
    expect(screen.getByTestId('rasti-set-cue')).toHaveTextContent('STATIONS START');
    closeCue();
    fireEvent.click(screen.getByTestId('rasti-start-round'));
    for (let i = 0; i < 3; i++) {
      fireEvent.click(screen.getByTestId('timer-next'));
      const cue = screen.queryByTestId('rasti-flash') ?? screen.queryByTestId('rasti-set-cue');
      if (cue && cue.getAttribute('data-testid') === 'rasti-flash') closeCue();
    }
    expect(screen.getByTestId('rasti-set-cue')).toHaveAttribute('data-set', '2');
    expect(screen.getByTestId('rasti-set-cue')).toHaveTextContent('STATIONS 2 / 2');
    expect(screen.getByTestId('rasti-set-cue')).toHaveTextContent('New groups: 2 groups');
  });

  /** Rule 13 (verifier): ⏭ then ⏮ without "Aloita kierros 2" - the change pause ends with the ⏮. */
  it('⏮ closes an open change pause', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    renderCard(rastiSession(true));
    fireEvent.click(screen.getByTestId('timer-start'));
    act(() => {
      jest.advanceTimersByTime(10 * 60_000);
    });
    closeCue();
    fireEvent.click(screen.getByTestId('rasti-start-round'));
    fireEvent.click(screen.getByTestId('timer-next'));
    closeCue();
    expect(screen.getByTestId('rasti-start-round')).toHaveTextContent('Start round 2');
    fireEvent.click(screen.getByTestId('timer-previous'));
    expect(screen.getByTestId('rasti-run')).toHaveAttribute('data-round', '1');
    expect(screen.queryByTestId('rasti-start-round')).not.toBeInTheDocument();
    expect(screen.getByTestId('measure-line')).toHaveAttribute('data-state', 'running');
    // Back again into the warm-up: nothing of the set's pause comes along.
    fireEvent.click(screen.getByTestId('timer-previous'));
    expect(screen.queryByTestId('rasti-run')).not.toBeInTheDocument();
    expect(screen.getByTestId('measure-line')).toHaveAttribute('data-state', 'running');
  });

  /** r35 rule 14: a phone that slept past a change catches up silently (no cue for a change 60 s ago or more). */
  it('no cue on a catch-up older than a minute', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    window.localStorage.setItem(
      'matchops.training.timer.ts_1',
      JSON.stringify({ blockIndex: 1, startedAt: Date.now() - 10 * 60_000, runStartedAt: Date.now() - 20 * 60_000 }),
    );
    renderCard(rastiSession(true));
    // The round-1 timer ended 2 min ago: the run is on round 2 with no VAIHTO.
    expect(screen.getByTestId('rasti-run')).toHaveAttribute('data-round', '2');
    expect(screen.queryByTestId('rasti-flash')).not.toBeInTheDocument();
  });

  /** Q5: a change the card catches up on when it opens (under a minute ago) pauses the measurement too. */
  it('a change caught up on opening shows VAIHTO and pauses the measurement; back closes the cue only', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 18, 20) });
    window.localStorage.setItem('matchops.training.timer.ts_1', JSON.stringify({ blockIndex: 1, startedAt: Date.now() - 8 * 60_000 - 20_000, runStartedAt: Date.now() - 18 * 60_000 - 20_000 }));
    window.localStorage.setItem(
      'matchops.training.activeTime.ts_1',
      JSON.stringify({ id: 'active_live', source: 'run', startedAt: Date.now() - 18 * 60_000, sessionId: 'ts_1', pauses: [], blocks: [] }),
    );
    renderCard(rastiSession(true));
    expect(screen.getByTestId('rasti-flash')).toBeInTheDocument();
    deviceBack();
    expect(screen.queryByTestId('rasti-flash')).not.toBeInTheDocument();
    expect(screen.getByTestId('rasti-start-round')).toHaveTextContent('Start round 2');
  });

  /** r35 rule 12: a timer started as "Järjestyksessä" in an older build finishes in order. */
  it('a stored flow timer finishes in order', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    window.localStorage.setItem('matchops.training.timer.ts_1', JSON.stringify({ blockIndex: 1, startedAt: Date.now(), runStartedAt: Date.now() - 10 * 60_000, mode: 'flow' }));
    renderCard(rastiSession(true));
    expect(screen.queryByTestId('rasti-run')).not.toBeInTheDocument();
    expect(screen.getByTestId('practice-run')).toBeInTheDocument();
  });

  /** r35 rule 19: the planned card shows a set as ONE group, its rastit with no times of their own. */
  it('the planned card shows the set as one group', () => {
    renderCard(rastiSession(true));
    const group = screen.getByTestId('rasti-group');
    expect(within(group).getByTestId('rasti-group-title')).toHaveTextContent('Stations · 17:40–18:04');
    expect(within(group).getByTestId('rasti-group-rounds')).toHaveTextContent('3 rounds × 8 min · groups rotate');
    expect(within(group).getAllByTestId('card-block-rasti').map((x) => x.textContent)).toEqual(['Station 1', 'Station 2', 'Station 3']);
    expect(within(group).queryByTestId('card-block-time')).not.toBeInTheDocument();
  });
});

describe('PracticeCard: end of practice (r5)', () => {
  const finishRun = () => {
    fireEvent.click(screen.getByTestId('timer-start'));
    fireEvent.click(screen.getByTestId('timer-next'));
    fireEvent.click(screen.getByTestId('timer-next'));
    // ⏭ on the last block asks first (r36).
    fireEvent.click(screen.getByTestId('timer-next'));
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  };

  /** @critical Tallenna: the practice is held, the note kept for the next plan, the run and its rating kept. */
  it('Save marks the practice held with the note, and keeps the run with its rating', async () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 8, 17, 32) });
    const { latest } = renderCard(cardSession());
    finishRun();
    expect(screen.getByTestId('summary-line')).toHaveTextContent('Syötöt · 17:32–17:32');
    // Attendance not marked: no "here" tile.
    expect(screen.queryByTestId('summary-here')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('summary-strip-item').map((x) => x.getAttribute('data-done'))).toEqual(['true', 'true', 'true']);
    // AI off: no mic.
    expect(screen.queryByTestId('summary-dictate')).not.toBeInTheDocument();
    fireEvent.change(screen.getByTestId('summary-note'), { target: { value: '  Haltuunotot heikommalla jalalla  ' } });
    fireEvent.click(screen.getByTestId('summary-rating-good'));
    expect(screen.getByTestId('summary-rating-good')).toHaveAttribute('aria-pressed', 'true');
    await act(async () => fireEvent.click(screen.getByTestId('summary-save')));
    expect(latest().status).toBe('done');
    expect(latest().nextNote).toBe('Haltuunotot heikommalla jalalla');
    expect(mockSaveRun).toHaveBeenCalledWith('ts_1', expect.objectContaining({ done: [0, 1, 2], rating: 'good' }));
    expect(window.localStorage.getItem('matchops.training.finished.ts_1')).toBeNull();
    // A held practice opens read-only.
    expect(screen.getByTestId('past-session')).toBeInTheDocument();
    expect(screen.getByTestId('past-held')).toHaveTextContent('Held');
    expect(screen.queryByTestId('timer-start')).not.toBeInTheDocument();
  });

  it('Skip marks it held without a note', async () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 8, 17, 32) });
    const { latest } = renderCard(cardSession());
    finishRun();
    await act(async () => fireEvent.click(screen.getByTestId('summary-skip')));
    expect(latest().status).toBe('done');
    expect(latest().nextNote).toBeUndefined();
    expect(mockSaveRun).toHaveBeenCalledWith('ts_1', expect.not.objectContaining({ rating: expect.anything() }));
  });

  /**
   * Owner 2026-12-11 (data safety): the summary's X and Escape save the practice as held; never dropped.
   * r38 A26: a note and rating already given are saved with it (they were dropped silently).
   * @critical
   */
  it.each(['x', 'escape'] as const)('%s on the summary: held, with the note and rating already given', async (how) => {
    jest.useFakeTimers({ now: new Date(2026, 11, 8, 17, 32) });
    const { latest, onClose } = renderCard(cardSession());
    finishRun();
    fireEvent.change(screen.getByTestId('summary-note'), { target: { value: 'kept' } });
    fireEvent.click(screen.getByTestId('summary-rating-good'));
    await act(async () => {
      if (how === 'x') fireEvent.click(screen.getByTestId('summary-close'));
      else fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(latest().status).toBe('done');
    expect(latest().nextNote).toBe('kept');
    expect(mockSaveRun).toHaveBeenCalledWith('ts_1', expect.objectContaining({ rating: 'good' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('past-session')).toBeInTheDocument();
  });

  /** r38 D7: "Tallenna ilman arviota" leaves the note and the rating out on purpose. */
  it('Save without a rating leaves out what was typed', async () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 8, 17, 32) });
    const { latest } = renderCard(cardSession());
    finishRun();
    fireEvent.change(screen.getByTestId('summary-note'), { target: { value: 'not kept' } });
    fireEvent.click(screen.getByTestId('summary-rating-good'));
    expect(screen.getByTestId('summary-skip')).toHaveTextContent('Save without a rating');
    // r38: stacked below the full-width Tallenna (beside it, the long label wrapped onto three lines).
    expect(screen.getByTestId('summary-save').compareDocumentPosition(screen.getByTestId('summary-skip')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId('summary-skip')).toHaveClass('w-full');
    await act(async () => fireEvent.click(screen.getByTestId('summary-skip')));
    expect(latest().status).toBe('done');
    expect(latest().nextNote).toBeUndefined();
    expect(mockSaveRun).toHaveBeenCalledWith('ts_1', expect.not.objectContaining({ rating: expect.anything() }));
  });

  /**
   * Owner 2026-12-11: the device back on the summary = Ohita, then the card closes.
   * @critical
   */
  it('back on the summary saves the practice as held and closes the card', async () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 8, 17, 32) });
    const { latest, onClose } = renderCard(cardSession());
    // The practice runs to its end by itself (no stop question in between: its history layer would take the back).
    fireEvent.click(screen.getByTestId('timer-start'));
    act(() => {
      jest.advanceTimersByTime(50 * 60_000);
    });
    expect(screen.getByTestId('practice-summary')).toBeInTheDocument();
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(latest().status).toBe('done');
    expect(latest().nextNote).toBeUndefined();
    expect(mockSaveRun).toHaveBeenCalledWith('ts_1', expect.objectContaining({ done: [0, 1, 2] }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem('matchops.training.finished.ts_1')).toBeNull();
  });

  /** r38 A26: back on the summary keeps a note and rating already typed. @critical */
  it('back on the summary keeps the note and rating already given', async () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 8, 17, 32) });
    const { latest, onClose } = renderCard(cardSession());
    fireEvent.click(screen.getByTestId('timer-start'));
    act(() => {
      jest.advanceTimersByTime(50 * 60_000);
    });
    fireEvent.change(screen.getByTestId('summary-note'), { target: { value: 'first touch' } });
    fireEvent.click(screen.getByTestId('summary-rating-ok'));
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(latest().status).toBe('done');
    expect(latest().nextNote).toBe('first touch');
    expect(mockSaveRun).toHaveBeenCalledWith('ts_1', expect.objectContaining({ rating: 'ok' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows who was here only when attendance was marked', () => {
    renderCard(cardSession({ attendance: [{ playerId: 'p1', status: 'absent' }, ...['p2', 'p3', 'p4', 'p5', 'p6'].map((playerId) => ({ playerId, status: 'present' as const }))] }));
    finishRun();
    expect(screen.getByTestId('summary-here')).toHaveTextContent('5/6');
  });

  it('a failed save says so and keeps the summary open', async () => {
    renderCard(cardSession(), false);
    finishRun();
    await act(async () => fireEvent.click(screen.getByTestId('summary-save')));
    expect(screen.getByTestId('summary-save-failed')).toBeInTheDocument();
    expect(screen.getByTestId('practice-summary')).toBeInTheDocument();
    expect(mockSaveRun).not.toHaveBeenCalled();
  });
});

describe('PracticeCard: a held practice (r5)', () => {
  it('opens read-only with its run, note and rating; a drill opens; Mark as not held asks first', async () => {
    mockRuns.ts_1 = { startedAt: new Date(2026, 11, 8, 17, 32).getTime(), endedAt: new Date(2026, 11, 8, 19, 4).getTime(), done: [0, 1], rating: 'ok' };
    try {
      const { latest } = renderCard(cardSession({ status: 'done', nextNote: 'Heikompi jalka' }));
      expect(screen.getByTestId('past-line')).toHaveTextContent('17:32–19:04');
      expect(screen.getByTestId('summary-minutes')).toHaveTextContent('92min');
      expect(screen.getByTestId('summary-drills')).toHaveTextContent('2/3');
      expect(screen.getByTestId('past-note')).toHaveTextContent('Heikompi jalka');
      expect(screen.getByTestId('past-rating')).toHaveTextContent('Okay');
      expect(screen.queryByTestId('card-edit')).not.toBeInTheDocument();
      fireEvent.click(screen.getAllByTestId('past-block-open')[1]);
      expect(screen.getByTestId('card-drill-view')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('card-drill-close'));
      // Owner 2026-12-18: Sulje at the bottom; "Mark as not held" in the ⋯ menu, asked first.
      expect(screen.getByTestId('past-close')).toHaveTextContent('Close');
      expect(screen.queryByTestId('past-reopen')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('past-menu'));
      fireEvent.click(screen.getByTestId('past-reopen'));
      expect(latest().status).toBe('done');
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Restore' })));
      expect(latest().status).toBe('planned');
      expect(latest().nextNote).toBe('Heikompi jalka');
    } finally {
      delete mockRuns.ts_1;
    }
  });
});

/**
 * r33 T4: the held practice's ⋯ menu also deletes it, asked first. The question says what goes
 * (the practice and its note) and, when it was measured, that the measurement stays.
 * @critical
 */
describe('PracticeCard: deleting a held practice (r33)', () => {
  it('asks first; Cancel keeps it, Delete removes it', async () => {
    const onDelete = jest.fn(async () => true);
    render(<PracticeCard session={cardSession({ status: 'done' })} onChange={jest.fn(async () => true)} onEdit={jest.fn()} onClose={jest.fn()} onDelete={onDelete} />);
    fireEvent.click(screen.getByTestId('past-menu'));
    expect(screen.getByTestId('past-reopen')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('past-delete'));
    const dialog = screen.getByRole('dialog', { name: 'Delete practice session?' });
    expect(dialog).toHaveTextContent('The practice session and its note are removed.');
    expect(dialog).not.toHaveTextContent('measurement');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('past-menu'));
    fireEvent.click(screen.getByTestId('past-delete'));
    await act(async () => fireEvent.click(within(screen.getByRole('dialog', { name: 'Delete practice session?' })).getByRole('button', { name: 'Delete' })));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('a measured practice: the question says the measurement stays', () => {
    const at = new Date(2026, 11, 17, 18).getTime();
    const record: ActiveTimeRecord = {
      id: 'a1', source: 'run', sessionId: 'ts_1', startedAt: at, endedAt: at + 58 * 60_000, pauses: [{ from: at + 20 * 60_000, to: at + 27 * 60_000 }],
      createdAt: '2026-12-17T16:58:00.000Z', updatedAt: '2026-12-17T16:58:00.000Z',
    };
    render(<PastSessionView session={cardSession({ status: 'done' })} here={null} onShare={jest.fn()} onClose={jest.fn()} onDelete={jest.fn(async () => true)} activeRecord={record} />);
    fireEvent.click(screen.getByTestId('past-menu'));
    fireEvent.click(screen.getByTestId('past-delete'));
    expect(screen.getByRole('dialog', { name: 'Delete practice session?' })).toHaveTextContent(
      'The practice session and its note are removed. Its active-time measurement stays in the measurements.',
    );
  });

  it('without a delete handler the menu has no delete row', () => {
    renderCard(cardSession({ status: 'done' }));
    fireEvent.click(screen.getByTestId('past-menu'));
    expect(screen.queryByTestId('past-delete')).not.toBeInTheDocument();
  });
});

describe('PracticeCard: attendance', () => {
  /** @critical A5 + owner 2026-12-04: one tap toggles Paikalla / Poissa; saved with the session; status only. */
  it('toggles a player between present and absent and saves each change with the session', async () => {
    const { onChange, latest } = renderCard(cardSession());
    fireEvent.click(screen.getByTestId('card-attendance-open'));
    const sheet = screen.getByTestId('card-attendance');
    const bea = () => within(sheet).getByRole('button', { name: /^Bea:/ });
    // r5: nothing marked yet - never "everyone present" by default.
    expect(screen.getByTestId('attendance-here')).toHaveTextContent('Not marked yet');
    expect(bea()).toHaveAccessibleName('Bea: Not marked. Tap to change.');
    // The state is said once, in the name (A2): no aria-pressed on top of it.
    expect(bea()).not.toHaveAttribute('aria-pressed');
    expect(bea()).toHaveAttribute('data-status', 'unmarked');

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

  /** Back guard (2026-12): the attendance is a layer of its own - back closes it, the card stays. @critical */
  it('the device back closes the attendance only, then the card', async () => {
    const { onClose } = renderCard(cardSession());
    fireEvent.click(screen.getByTestId('card-attendance-open'));
    expect(screen.getByTestId('card-attendance')).toBeInTheDocument();
    deviceBack();
    expect(screen.queryByTestId('card-attendance')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    deviceBack();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  /** r5: "Everyone here" marks the whole roster in one tap. */
  it('marks everyone here in one tap', async () => {
    const { latest } = renderCard(cardSession());
    fireEvent.click(screen.getByTestId('card-attendance-open'));
    await act(async () => fireEvent.click(screen.getByTestId('attendance-all-present')));
    expect(latest().attendance).toEqual(mockRoster.map((p) => ({ playerId: p.id, status: 'present' })));
    expect(screen.getByTestId('attendance-here')).toHaveTextContent('6/6 here');
    expect(screen.queryByTestId('attendance-all-present')).not.toBeInTheDocument();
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
    const st = base.blocks[2] as GroupsBlock;
    const withPlayers = (lists: string[][]) => st.groups.map((g, i) => ({ ...g, playerIds: lists[i] }));
    const { onChange, latest } = renderCard({
      ...base,
      attendance: [
        { playerId: 'p1', status: 'present' },
        { playerId: 'p2', status: 'absent' },
        { playerId: 'p3', status: 'excused' },
        { playerId: 'p4', status: 'late' },
      ],
      blocks: [base.blocks[0], base.blocks[1], { ...st, groups: withPlayers([['p1', 'p2', 'p3'], ['p4'], ['p5', 'p6']]) }],
    });
    // Away players are left out of the shown groups.
    expect(within(screen.getByTestId('card-groups')).getAllByRole('listitem').map((g) => g.textContent)).toEqual([
      'Group 1 · 1: Aino',
      'Group 2 · 1: Dani',
      'Group 3 · 2: Eli, Fia',
    ]);
    expect(screen.getByTestId('card-attendance-count')).toHaveTextContent('4/6');

    await act(async () => fireEvent.click(screen.getByTestId('card-regroup')));
    expect(onChange).toHaveBeenCalledTimes(1);
    const saved = latest().blocks[2] as GroupsBlock;
    expect(saved.groups.map((g) => g.playerIds)).toEqual([['p1', 'p6'], ['p4'], ['p5']]);
    expect(latest().attendance).toHaveLength(4);
  });

  /** @critical #3: attendance is optional and off by default - no attendance step, the groups hold everyone. */
  it('with attendance off: no attendance step, no re-split, the groups made from everyone; stored attendance kept', () => {
    mockSettings.attendanceEnabled = false;
    const base = cardSession();
    const st = base.blocks[2] as GroupsBlock;
    renderCard({ ...base, attendance: [{ playerId: 'p2', status: 'absent' }], blocks: [st] });
    expect(screen.queryByTestId('card-attendance-open')).not.toBeInTheDocument();
    expect(screen.queryByTestId('card-regroup')).not.toBeInTheDocument();
    expect(within(screen.getByTestId('card-groups')).getAllByRole('listitem').map((g) => g.textContent)).toEqual([
      'Group 1 · 2: Aino, Dani',
      'Group 2 · 2: Bea, Eli',
      'Group 3 · 2: Cia, Fia',
    ]);
  });
});

/**
 * Each coach's own view of a groups part (#7 / #10), picked with "Show".
 * A "Your group: 1 -> 2 -> 3", B "Your piste, groups coming 2 -> 3 -> 1",
 * C "Your group's route: piste 2 -> 3 -> 1".
 * @critical
 */
describe('PracticeCard: groups parts, model by model', () => {
  const part = (model: GroupsBlock['model']): GroupsBlock => ({
    id: 'gp',
    type: 'groups',
    model,
    phase: 'main',
    minutes: model === 'same' ? 20 : 24,
    rotationMinutes: 8,
    drills: [
      { id: 'd1', drillId: null, title: 'Finishing', minutes: 10, coachIds: ['personnel_1'] },
      { id: 'd2', drillId: null, title: 'Rondo', minutes: 10, coachIds: [] },
      ...(model === 'same' ? [] : [{ id: 'd3', drillId: null, title: '1v1', minutes: 8, coachIds: [] }]),
    ],
    groups: [
      { id: 'g1', name: 'Leijonat', playerIds: ['p1', 'p2'], coachIds: ['personnel_2'], levelId: 'k' },
      { id: 'g2', name: 'Karhut', playerIds: ['p3', 'p4'], coachIds: ['personnel_1'] },
      { id: 'g3', playerIds: ['p5', 'p6'], coachIds: [] },
    ],
  });
  const showAs = (name: string) =>
    fireEvent.click(within(screen.getByTestId('card-viewers')).getByRole('button', { name }));

  it('A: every group does the harjoitteet in turn; the coach sees their group and the order', () => {
    renderCard(cardSession({ startTime: '17:30', blocks: [part('same')] }));
    expect(screen.getByTestId('card-model')).toHaveTextContent('A · Same drills per group');
    expect(screen.getByTestId('card-part-drills')).toHaveTextContent('17:30Finishing10 min');
    expect(screen.getByTestId('card-part-drills')).toHaveTextContent('17:40Rondo10 min');
    expect(screen.queryByTestId('card-rotation')).not.toBeInTheDocument();
    // #10: the coach's name on their group; #13: the group's level.
    expect(within(screen.getByTestId('card-groups')).getAllByRole('listitem')[0]).toHaveTextContent('Leijonat (Kilpa) · 2 · Sanna: Aino, Bea');
    showAs('Ville');
    const own = screen.getByTestId('card-coach-view');
    expect(own).toHaveTextContent('Your group: Karhut · 2');
    expect(within(own).getByTestId('card-coach-sequence')).toHaveTextContent('1. Finishing → 2. Rondo');
  });

  it('B: the coach sees their piste and the groups coming to it', () => {
    renderCard(cardSession({ startTime: '17:30', blocks: [part('rotate')] }));
    expect(screen.getAllByTestId('card-station-coach').map((x) => x.textContent)).toEqual(['Ville']);
    // In B the coaches are on the pistes, not the groups.
    expect(screen.queryByTestId('card-group-coach')).not.toBeInTheDocument();
    showAs('Ville');
    const own = screen.getByTestId('card-coach-view');
    expect(own).toHaveTextContent('Your station 1: Finishing');
    expect(within(own).getByTestId('card-coach-sequence')).toHaveTextContent('Groups coming: 17:30 Leijonat → 17:38 Group 3 → 17:46 Karhut');
  });

  it('C: the coach sees their group and its route of pistes', () => {
    renderCard(cardSession({ startTime: '17:30', blocks: [part('coachMoves')] }));
    expect(screen.queryByTestId('card-station-coach')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('card-group-coach').map((x) => x.textContent)).toEqual([' · Sanna', ' · Ville']);
    showAs('Ville');
    const own = screen.getByTestId('card-coach-view');
    expect(own).toHaveTextContent('Your group: Karhut · 2');
    expect(within(own).getByTestId('card-coach-sequence')).toHaveTextContent('Route: 17:30 2. Rondo → 17:38 3. 1v1 → 17:46 1. Finishing');
    // Back to everyone; the choice is remembered on the device.
    expect(window.localStorage.getItem('matchops.training.cardViewer')).toBe('personnel_1');
    showAs('Everyone');
    expect(screen.queryByTestId('card-coach-view')).not.toBeInTheDocument();
  });

  it('a coach with nothing in a part is told so', () => {
    const b = part('rotate');
    renderCard(cardSession({ blocks: [b, { ...b, id: 'gp2', drills: b.drills.map((d) => ({ ...d, coachIds: [] })) }] }));
    showAs('Ville');
    expect(screen.getAllByTestId('card-coach-view')[1]).toHaveTextContent('You have no group or station in this part.');
  });
});

// The file making (canvas) is tested on its own (shareModel.test.ts); here only the sheet's flow.
const mockMakeShareFiles = jest.fn();
const mockCanShare = jest.fn();
const mockShareFiles = jest.fn();
const mockDownloadFiles = jest.fn();
/** How many times the file-making module was loaded (final review S7 / D3). */
const mockShareLoads = { count: 0 };
jest.mock('../sharePractice', () => ({
  __loaded: ++mockShareLoads.count,
  makeShareFiles: (...args: unknown[]) => mockMakeShareFiles(...args),
  canShareFiles: (...args: unknown[]) => mockCanShare(...args),
  shareFiles: (...args: unknown[]) => mockShareFiles(...args),
  downloadFiles: (...args: unknown[]) => mockDownloadFiles(...args),
}));

describe('PracticeCard: "Jaa" (#8)', () => {
  const file = { name: 'practice-2026-12-08.pdf', size: 200 * 1024 };

  /** @critical The PDF is made from the share model (levels left out) and handed to the share sheet. */
  it('makes the PDF and shares it with the share sheet where the device can', async () => {
    mockMakeShareFiles.mockResolvedValue({ kind: 'pdf', files: [file], bytes: file.size, pages: 2 });
    mockCanShare.mockReturnValue(true);
    mockShareFiles.mockResolvedValue('shared');
    renderCard(cardSession());
    fireEvent.click(screen.getByTestId('card-share'));
    const sheet = await screen.findByTestId('practice-share');
    await act(async () => {
      fireEvent.click(within(sheet).getByTestId('share-make-pdf'));
    });
    const [model, kind, opts] = mockMakeShareFiles.mock.calls[0];
    expect(kind).toBe('pdf');
    expect(model.title).toBe('Syötöt');
    expect(opts).toMatchObject({ date: '2026-12-08' });
    expect(JSON.stringify(model)).not.toMatch(/Kilpa|Harraste/);
    expect(within(sheet).getByTestId('share-ready')).toHaveTextContent('PDF saved on this device: 2 pages, 200 kB');
    expect(mockDownloadFiles).toHaveBeenCalledWith([file]);
    await act(async () => {
      fireEvent.click(within(sheet).getByTestId('share-send'));
    });
    expect(mockShareFiles).toHaveBeenCalledWith([file], 'Syötöt');
  });

  it('one tap makes and saves the images where the device cannot share files; a failure says so', async () => {
    mockMakeShareFiles.mockResolvedValueOnce({ kind: 'images', files: [file, file], bytes: 2 * file.size, pages: 2 });
    mockCanShare.mockReturnValue(false);
    renderCard(cardSession());
    fireEvent.click(screen.getByTestId('card-share'));
    const sheet = await screen.findByTestId('practice-share');
    await act(async () => {
      fireEvent.click(within(sheet).getByTestId('share-make-images'));
    });
    expect(within(sheet).queryByTestId('share-send')).not.toBeInTheDocument();
    // Saved in the same tap (polish #6).
    expect(mockDownloadFiles).toHaveBeenCalledWith([file, file]);

    fireEvent.click(within(sheet).getByTestId('share-back'));
    mockMakeShareFiles.mockRejectedValueOnce(new Error('canvas'));
    // The failure is logged (expected here).
    const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await act(async () => {
        fireEvent.click(within(sheet).getByTestId('share-make-pdf'));
      });
      expect(within(sheet).getByTestId('share-error')).toBeInTheDocument();
      expect(logged).toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }
  });
});

/**
 * #20 (owner 2026-12-06): Ryhmissä hidden. An old session's groups part (the
 * owner has one, converted from stations) still shows: its harjoitteet and its
 * groups with their players - no model, coach views, rotation table, coach
 * names, levels or expected count.
 */
describe('PracticeCard: Ryhmissä hidden', () => {
  beforeEach(() => {
    mockGroups.on = false;
  });
  afterEach(() => {
    mockGroups.on = true;
  });

  /** @critical Nothing lost, no crash: the old part renders. */
  it('an old groups part shows its harjoitteet and groups, nothing that only serves groups', () => {
    window.localStorage.setItem('matchops.training.cardViewer', 'personnel_1');
    const base = cardSession({ expectedCount: 30 });
    renderCard({
      ...base,
      blocks: base.blocks.map((b) =>
        b.type === 'groups'
          ? {
              ...b,
              groups: [
                { id: 'g1', name: 'Leijonat', playerIds: ['p1', 'p2'], coachIds: ['personnel_2'], levelId: 'k' },
                { id: 'g2', name: 'Karhut', playerIds: ['p3', 'p4'], coachIds: [] },
                { id: 'g3', playerIds: ['p5', 'p6'], coachIds: [] },
              ],
              drills: b.drills.map((d) => ({ ...d, levelVariants: [{ levelId: 'k', text: '6v6' }] })),
            }
          : b.type === 'activity'
            ? { ...b, levelVariants: [{ levelId: 'k', text: 'Kovempi' }] }
            : b,
      ),
    });
    expect(screen.getByTestId('card-meta')).toHaveTextContent('17:30–18:19 · 49 min · Kimpinen · Ville');
    expect(screen.getByTestId('card-meta')).not.toHaveTextContent('≈30');
    const part = screen.getAllByTestId('card-block')[2];
    expect(within(part).getAllByTestId('card-block-time')[0]).toHaveTextContent('17:55–18:19');
    const items = within(within(part).getByTestId('card-part-drills')).getAllByRole('listitem');
    expect(items.map((i) => i.textContent)).toEqual([
      expect.stringContaining('1.Finishing8 min'),
      expect.stringContaining('2.Rondo 4v18 min'),
      expect.stringContaining('3.1v18 min'),
    ]);
    expect(within(screen.getByTestId('card-groups')).getAllByRole('listitem').map((g) => g.textContent)).toEqual([
      'Leijonat · 2: Aino, Bea',
      'Karhut · 2: Cia, Dani',
      'Group 3 · 2: Eli, Fia',
    ]);
    for (const id of ['card-viewers', 'card-coach-view', 'card-rotation', 'card-model', 'card-variants', 'card-group-coach', 'card-station-coach', 'card-regroup']) {
      expect(screen.queryByTestId(id)).not.toBeInTheDocument();
    }
  });
});

/** #21: tap the picture in the drill view: the picture alone on the full screen, read-only, following the orientation. */
describe('PracticeCard: the picture on the full screen', () => {
  const setOrientation = (landscape: boolean) => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        matches: query.includes('landscape') ? landscape : !landscape,
        media: query,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
      }),
    });
  };
  afterEach(() => {
    delete (window as unknown as { matchMedia?: unknown }).matchMedia;
  });

  /**
   * Owner 2026-12-11: the drill view's picture had round corners on the left, square ones on the right
   * and the expand mark half outside it (a full-width button round a narrower picture).
   */
  /** r29 O13: a drill picture is sharp (the shared .drill-pic), no rounded corner. */
  it('the drill view picture: as wide as the picture and centred, sharp corners, the expand mark inside, a run-off frame', () => {
    setOrientation(false);
    renderCard(cardSession());
    fireEvent.click(screen.getByRole('button', { name: 'Open the drill: Rondo 4v1' }));
    const pic = screen.getByTestId('card-drill-diagram');
    expect(pic.className).toMatch(/\bw-fit\b/);
    expect(pic.className).toMatch(/\bmx-auto\b/);
    expect(pic.className).toMatch(/\boverflow-hidden\b/);
    expect(pic).toHaveClass('drill-pic');
    expect(pic.className).not.toMatch(/\brounded-/);
    expect(pic).toContainElement(screen.getByTestId('card-drill-diagram-expand'));
    expect(Number(pic.querySelector('[data-bleed]')?.getAttribute('data-bleed'))).toBeGreaterThan(0);
  });

  it('opens from the drill view, keeps its one orientation and closes back to the drill view', () => {
    setOrientation(false);
    renderCard(cardSession());
    fireEvent.click(screen.getByRole('button', { name: 'Open the drill: Rondo 4v1' }));
    fireEvent.click(screen.getByTestId('card-drill-diagram'));
    const big = screen.getByTestId('diagram-fullscreen-view');
    expect(big).not.toHaveAttribute('data-orientation');
    const turned = within(big).getByTestId('diagram-fullscreen-box').getAttribute('data-turned');
    expect(big.querySelector('svg')).not.toBeNull();
    // Read-only: no editing tools.
    expect(within(big).queryByTestId('drill-diagram-surface')).not.toBeInTheDocument();
    expect(within(big).getByRole('heading', { level: 2 })).toHaveTextContent('Rondo 4v1');

    // Round 2: portrait only - turning the phone changes nothing.
    setOrientation(true);
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(screen.getByTestId('diagram-fullscreen-view')).not.toHaveAttribute('data-orientation');
    expect(screen.getByTestId('diagram-fullscreen-box').getAttribute('data-turned')).toBe(turned);

    // Escape closes the full screen only; the drill view stays.
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(screen.queryByTestId('diagram-fullscreen-view')).not.toBeInTheDocument();
    expect(screen.getByTestId('card-drill-view')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('card-drill-diagram'));
    fireEvent.click(screen.getByTestId('diagram-fullscreen-close'));
    expect(screen.queryByTestId('diagram-fullscreen-view')).not.toBeInTheDocument();
    expect(screen.getByTestId('card-drill-view')).toBeInTheDocument();
  });

  /**
   * Owner round 2: the lightbox has a clear X (visual step 10: in the page top's left slot), and back
   * and a tap on the empty space close it too; the expand mark is bottom right, away from the X.
   * @critical
   */
  it('the drill view closes by its X, the phone back and a tap on the empty space; ⤢ sits bottom right', async () => {
    setOrientation(false);
    renderCard(cardSession());
    expect(screen.getAllByTestId('card-drill-thumb-expand')[0].className).toMatch(/\bbottom-1\b.*\bright-1\b/);
    const open = () => fireEvent.click(screen.getByRole('button', { name: 'Open the drill: Rondo 4v1' }));
    open();
    const view = screen.getByTestId('card-drill-view');
    // One X only, before the title.
    const x = within(view).getByRole('button', { name: 'Close' });
    expect(x).toBe(within(view).getByTestId('card-drill-close'));
    expect(x).not.toHaveClass('hidden');
    expect(x.compareDocumentPosition(within(view).getAllByRole('heading')[0])).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(within(view).getByTestId('card-drill-diagram-expand').className).toMatch(/\bbottom-2\b.*\bright-2\b/);
    fireEvent.click(x);
    expect(screen.queryByTestId('card-drill-view')).not.toBeInTheDocument();
    expect(screen.getByTestId('practice-card')).toBeInTheDocument();

    open();
    fireEvent.click(screen.getByTestId('card-drill-view-backdrop'));
    expect(screen.queryByTestId('card-drill-view')).not.toBeInTheDocument();
    // A tap on the content does not close it.
    open();
    fireEvent.click(within(screen.getByTestId('card-drill-view')).getAllByRole('heading')[0]);
    expect(screen.getByTestId('card-drill-view')).toBeInTheDocument();

    // The phone's back: the drill view is its own layer - it goes, the card stays.
    deviceBack();
    expect(screen.queryByTestId('card-drill-view')).not.toBeInTheDocument();
    expect(screen.getByTestId('practice-card')).toBeInTheDocument();
  });

  /** The viewer never asks for the browser's full screen (Android shows a toast over it). */
  it('never asks for the browser full screen', () => {
    const request = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(document.documentElement, 'requestFullscreen', { configurable: true, value: request });
    try {
      setOrientation(false);
      renderCard(cardSession());
      fireEvent.click(screen.getByRole('button', { name: 'Open the drill: Rondo 4v1' }));
      fireEvent.click(screen.getByTestId('card-drill-diagram'));
      expect(screen.getByTestId('diagram-fullscreen-view')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('diagram-fullscreen-close'));
      expect(request).not.toHaveBeenCalled();
    } finally {
      delete (document.documentElement as unknown as { requestFullscreen?: unknown }).requestFullscreen;
    }
  });
});

/**
 * #33 phases: the drill view plays a phased harjoite (tween between frames,
 * the arrows of the frame reached fading in), steps and jumps with the dots;
 * prefers-reduced-motion leaves steps only (no play, no tween).
 */
describe('PracticeCard: phases (#33)', () => {
  const phasedDiagram = (): DrillDiagram => {
    const d = drill().diagram!;
    return {
      ...d,
      objects: [{ id: 'o1', type: 'ball' as const, x: 12, y: 12 }],
      phases: [
        { at: { a1: { x: 34, y: 50 }, o1: { x: 36, y: 52 } }, arrows: [{ kind: 'run' as const, from: [34, 50] as [number, number], to: [50, 80] as [number, number] }] },
        { at: { a1: { x: 50, y: 80 } }, arrows: [] },
      ],
    };
  };
  const phasedSession = () => {
    const base = session();
    return session({ attendance: [], blocks: base.blocks.map((b) => (b.type === 'activity' ? { ...b, diagram: phasedDiagram() } : b)) });
  };

  let queue = new Map<number, FrameRequestCallback>();
  let nextId = 0;
  const cancelSpy = jest.fn();
  /** Runs the waiting animation frame(s) at time `now` (ms). */
  const frameAt = (now: number) =>
    act(() => {
      const callbacks = [...queue.values()];
      queue = new Map();
      callbacks.forEach((cb) => cb(now));
    });
  const setReducedMotion = (reduced: boolean) => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        matches: query.includes('reduced-motion') ? reduced : false,
        media: query,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
      }),
    });
  };
  /** The first player's drawn spot (the board's translate). */
  const firstPlayer = () => screen.getByTestId('card-drill-diagram').querySelector('[data-testid="diagram-player"]')!.getAttribute('transform');
  const openDrill = () => {
    renderCard(phasedSession());
    fireEvent.click(screen.getAllByRole('button', { name: /Open the drill:/ })[0]);
  };

  beforeEach(() => {
    queue = new Map();
    nextId = 0;
    cancelSpy.mockReset();
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      nextId += 1;
      queue.set(nextId, cb);
      return nextId;
    });
    jest.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
      cancelSpy(id);
      queue.delete(id);
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    delete (window as unknown as { matchMedia?: unknown }).matchMedia;
  });

  it('marks a phased picture on the card and shows play, steps and a dot per frame in the drill view', () => {
    renderCard(phasedSession());
    expect(screen.getAllByTestId('diagram-phases-badge')[0]).toHaveTextContent('3');
    fireEvent.click(screen.getAllByRole('button', { name: /Open the drill:/ })[0]);
    const controls = screen.getByTestId('card-phase-controls');
    expect(within(controls).getByRole('button', { name: 'Play' })).toBeInTheDocument();
    expect(within(controls).getByTestId('card-phase-controls-dot-1')).toHaveAttribute('aria-current', 'step');
    expect(within(controls).getByTestId('card-phase-controls-dot-3')).toBeInTheDocument();
    expect(within(controls).getByTestId('card-phase-controls-prev')).toBeDisabled();
    expect(screen.getByTestId('card-drill-diagram')).toHaveAttribute('data-frame', '1');
  });

  /** @critical the tween: the players and the ball move between the frames, the arrows fade. */
  it('a step tweens to the next frame over about 1.2 s', () => {
    openDrill();
    const start = firstPlayer();
    fireEvent.click(screen.getByTestId('card-phase-controls-next'));
    frameAt(1000);
    frameAt(1600); // half way
    const middle = firstPlayer();
    expect(middle).not.toBe(start);
    const arrows = screen.getByTestId('card-drill-diagram').querySelector('[data-testid="diagram-arrows"]')!;
    expect(Number(arrows.getAttribute('opacity'))).toBeLessThan(1);
    frameAt(2300); // done
    expect(screen.getByTestId('card-drill-diagram')).toHaveAttribute('data-frame', '2');
    const end = firstPlayer();
    expect(end).not.toBe(middle);
    expect(screen.getByTestId('card-drill-diagram').querySelector('[data-testid="diagram-arrows"]')!.getAttribute('opacity')).toBeNull();
    expect(queue.size).toBe(0);
  });

  it('play runs through every frame and stops on the last; play again starts over', () => {
    openDrill();
    fireEvent.click(screen.getByTestId('card-phase-controls-play'));
    expect(screen.getByTestId('card-phase-controls-play')).toHaveAccessibleName('Pause');
    let now = 0;
    for (let i = 0; i < 20 && queue.size > 0; i++) {
      frameAt(now);
      now += 400;
    }
    expect(screen.getByTestId('card-drill-diagram')).toHaveAttribute('data-frame', '3');
    expect(screen.getByTestId('card-phase-controls-play')).toHaveAccessibleName('Play');
    expect(screen.getByTestId('card-phase-controls-next')).toBeDisabled();
    fireEvent.click(screen.getByTestId('card-phase-controls-play'));
    expect(screen.getByTestId('card-drill-diagram')).toHaveAttribute('data-frame', '1');
  });

  it('the dots jump straight to a frame; closing the view stops the animation', () => {
    openDrill();
    fireEvent.click(screen.getByTestId('card-phase-controls-dot-3'));
    expect(screen.getByTestId('card-drill-diagram')).toHaveAttribute('data-frame', '3');
    fireEvent.click(screen.getByTestId('card-phase-controls-dot-1'));
    fireEvent.click(screen.getByTestId('card-phase-controls-play'));
    frameAt(0);
    expect(queue.size).toBe(1);
    fireEvent.click(screen.getByTestId('card-drill-close'));
    expect(cancelSpy).toHaveBeenCalled();
    expect(queue.size).toBe(0);
  });

  it('prefers-reduced-motion: no play button and the steps jump without a tween', () => {
    setReducedMotion(true);
    openDrill();
    expect(screen.queryByTestId('card-phase-controls-play')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('card-phase-controls-next'));
    expect(screen.getByTestId('card-drill-diagram')).toHaveAttribute('data-frame', '2');
    expect(queue.size).toBe(0);
  });

  it('the full screen view plays too', () => {
    openDrill();
    fireEvent.click(screen.getByTestId('card-drill-diagram'));
    expect(within(screen.getByTestId('diagram-fullscreen-view')).getByTestId('fullscreen-phase-controls')).toBeInTheDocument();
  });

  it('a harjoite without phases has no controls and no badge', () => {
    renderCard(cardSession());
    expect(screen.queryByTestId('diagram-phases-badge')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open the drill: Rondo 4v1' }));
    expect(screen.queryByTestId('card-phase-controls')).not.toBeInTheDocument();
  });
});

/** Phase 1 P (owner 2026-12-10): the picture shows it opens big. */
describe('PracticeCard: the picture says it opens big', () => {
  it('⤢ in the corner of every picture; "Tap to enlarge" once, under the first picture only', () => {
    window.localStorage.removeItem('matchops.training.thumbHintSeen');
    const first = render(<PracticeCard session={cardSession()} onChange={jest.fn()} onEdit={jest.fn()} onClose={jest.fn()} />);
    const thumbs = screen.getAllByTestId('card-drill-thumb');
    expect(thumbs.length).toBeGreaterThan(1);
    for (const th of thumbs) expect(within(th).getByTestId('card-drill-thumb-expand')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getAllByTestId('card-thumb-hint')).toHaveLength(1);
    expect(screen.getByTestId('card-thumb-hint')).toHaveTextContent('Tap to enlarge');
    expect(window.localStorage.getItem('matchops.training.thumbHintSeen')).toBe('1');
    first.unmount();
    // The next time: no hint, the icon stays.
    render(<PracticeCard session={cardSession()} onChange={jest.fn()} onEdit={jest.fn()} onClose={jest.fn()} />);
    expect(screen.queryByTestId('card-thumb-hint')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('card-drill-thumb-expand').length).toBeGreaterThan(1);
  });

  it('no picture: no hint, and it is not used up', () => {
    window.localStorage.removeItem('matchops.training.thumbHintSeen');
    render(<PracticeCard session={session({ attendance: [] })} onChange={jest.fn()} onEdit={jest.fn()} onClose={jest.fn()} />);
    expect(screen.queryByTestId('card-thumb-hint')).not.toBeInTheDocument();
    expect(window.localStorage.getItem('matchops.training.thumbHintSeen')).toBeNull();
  });
});

/** r30 (verifier FAIL 1): the run view with a larger text size or on a short screen. */
describe('PracticeRun: the clock row and the text give way, never overlap', () => {
  /**
   * r36 owner review: one clock layout in every run view - the countdown centred at one shared
   * size, "→ 19:02" and a small "+1 min" (one text, one size) centred under it. Nothing sits
   * beside the clock any more, so it never has to shrink for them (the r30 overlap is gone by
   * construction); the pixel checks are in the Playwright measurements.
   */
  it('the ordinary run: the clock centred at the shared size, "→ time" and "+1 min" under it', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    renderCard(cardSession());
    fireEvent.click(screen.getByTestId('timer-start'));
    const clock = screen.getByTestId('run-clock');
    const remaining = within(clock).getByTestId('timer-remaining');
    expect(clock.className.split(' ')).toEqual(expect.arrayContaining(['flex-col', 'items-center']));
    expect(remaining.style.fontSize).toBe(RUN_CLOCK_FONT);
    const under = within(clock).getByTestId('run-clock-under');
    expect(within(under).getByTestId('run-caption')).toBeInTheDocument();
    const plus = within(under).getByTestId('timer-add-minute');
    // One text node at one size: "+1" and "min" share their baseline.
    expect(plus).toHaveTextContent(/^\+1 min$/);
    expect(plus.querySelectorAll('span')).toHaveLength(0);
    jest.useRealTimers();
  });

  it('the text steps: lines first, then fewer Painopisteet ("+N lisää" counts the rest), then the name', () => {
    expect(RUN_FIT_STEPS[0]).toEqual({ points: 3, lines: 2, nameLines: 2 });
    expect(RUN_FIT_STEPS[RUN_FIT_STEPS.length - 1]).toEqual({ points: 0, lines: 1, nameLines: 1 });
    const lists = [
      { kind: 'goals' as const, points: ['a', 'b', 'c', 'd'] },
      { kind: 'technical' as const, points: ['e'] },
    ];
    expect(runPoints(lists)).toEqual({ shown: ['a', 'b', 'c'], more: 2 });
    expect(runPoints(lists, 1)).toEqual({ shown: ['a'], more: 4 });
    expect(runPoints(lists, 0)).toEqual({ shown: [], more: 5 });
  });
});

/**
 * r36 T32 (owner 2026-12-19, variant A): the big bottom button is the measurement button in every
 * run view, ONE status line, ONE 3-min reminder, a plan break's "Seuraava: <next>".
 * @critical
 */
describe('PracticeCard: one measurement model (r36 T32)', () => {
  /** Warm-up 10, a 3-min Juomatauko, a game 20. */
  const breakSession = () =>
    session({
      theme: 'Tauko',
      attendance: [],
      blocks: [
        { id: 'w', type: 'activity', phase: 'warmup', minutes: 10, drillId: null, title: 'Lämmittely' },
        { id: 'br', type: 'activity', phase: 'break', minutes: 3, drillId: null, title: 'Juomatauko' },
        { id: 'g', type: 'activity', phase: 'main', minutes: 20, drillId: null, title: 'Peli' },
      ],
    });

  it('a drink break takes over an open Tauko; its big button is "Seuraava: <next>" and ends the break early', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    renderCard(breakSession());
    fireEvent.click(screen.getByTestId('timer-start'));
    act(() => {
      jest.advanceTimersByTime(9 * 60_000);
    });
    fireEvent.click(screen.getByTestId('active-toggle')); // Tauko a minute before the break
    expect(screen.getByTestId('measure-line')).toHaveAttribute('data-state', 'coach');
    act(() => {
      jest.advanceTimersByTime(60_000);
    });
    // The break took the Tauko over: its own state, and the big button names the next drill.
    expect(screen.getByTestId('measure-line')).toHaveAttribute('data-state', 'break');
    expect(screen.getByTestId('measure-line-text')).toHaveTextContent('Juomatauko · ends by itself');
    expect(screen.getByTestId('measure-next')).toHaveTextContent('Next: Peli');
    act(() => {
      jest.advanceTimersByTime(60_000);
    });
    fireEvent.click(screen.getByTestId('measure-next'));
    expect(screen.getByTestId('run-name')).toHaveTextContent('Peli');
    expect(screen.getByTestId('measure-line')).toHaveAttribute('data-state', 'running');
    expect(screen.getByTestId('active-toggle')).toHaveTextContent('Pause');
  });

  /**
   * r36 owner review: a break before a rasti set showed the set's FIRST rasti (its picture and
   * points) as if it were the next drill, while "Seuraavaksi" and the big button named the set.
   * The break now previews the set itself: its title, its rounds and all its rastit.
   * @edge-case
   */
  it('a break before a rasti set previews the whole set, not its first rasti as a drill', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    renderCard(
      cardSession({
        attendance: [],
        blocks: [
          { id: 'w', type: 'activity', phase: 'warmup', minutes: 10, drillId: null, title: 'Lämmittely' },
          { id: 'br', type: 'activity', phase: 'break', minutes: 3, drillId: null, title: 'Juomatauko' },
          ...['Syöttö', 'Kuljetus'].map((title, i) => ({
            id: `r${i}`,
            type: 'activity' as const,
            phase: 'main' as const,
            minutes: 6,
            drillId: null,
            title,
            rasti: { section: 'sec1', groups: 2 },
          })),
        ],
      }),
    );
    fireEvent.click(screen.getByTestId('timer-start'));
    act(() => {
      jest.advanceTimersByTime(10 * 60_000);
    });
    // On the break: the break itself on top, then "Next 10:13" and the set with both rastit.
    expect(screen.getByTestId('run-break')).toHaveTextContent('Juomatauko');
    expect(screen.getByTestId('run-break-next-label')).toHaveTextContent('Next 10:13');
    const set = screen.getByTestId('run-break-next-set');
    expect(within(set).getByTestId('run-break-next-name')).toHaveTextContent('Stations');
    expect(set).toHaveTextContent('2 × 6 min');
    expect(within(set).getAllByTestId('run-break-next-station').map((li) => li.textContent)).toEqual(['Station 1Syöttö', 'Station 2Kuljetus']);
    // Not the first rasti as a drill of its own, and no second "Next" line under it.
    expect(screen.queryByTestId('run-break-next')).not.toBeInTheDocument();
    expect(screen.queryByTestId('run-next')).not.toBeInTheDocument();
    expect(screen.getByTestId('measure-next')).toHaveTextContent('Next: Stations');
  });

  it('the break ends on time by itself and the measurement runs again', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    renderCard(breakSession());
    fireEvent.click(screen.getByTestId('timer-start'));
    act(() => {
      jest.advanceTimersByTime(10 * 60_000);
    });
    expect(screen.getByTestId('measure-line')).toHaveAttribute('data-state', 'break');
    act(() => {
      jest.advanceTimersByTime(3 * 60_000);
    });
    expect(screen.getByTestId('run-name')).toHaveTextContent('Peli');
    expect(screen.getByTestId('measure-line')).toHaveAttribute('data-state', 'running');
  });

  /**
   * Verifier (r36): the "already reminded" mark lived in the card, so closing and reopening it
   * buzzed the same pause again, and a card opened just after the mark buzzed to catch up.
   * @edge-case
   */
  it('the reminder survives a reopened card: no second buzz for the same pause, no catch-up buzz on open', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    const vibrate = jest.fn().mockReturnValue(true);
    Object.defineProperty(window.navigator, 'vibrate', { value: vibrate, configurable: true, writable: true });
    const reminders = () => vibrate.mock.calls.filter((c) => c[0].length === 1 && c[0][0] === 200).length;
    try {
      const first = renderCard(breakSession());
      fireEvent.click(screen.getByTestId('timer-start'));
      act(() => {
        jest.advanceTimersByTime(60_000);
      });
      fireEvent.click(screen.getByTestId('active-toggle')); // own Tauko at 10:01
      act(() => {
        jest.advanceTimersByTime(3 * 60_000);
      });
      expect(reminders()).toBe(1);
      // Closed and reopened 2 s later: the same pause, no second buzz.
      first.unmount();
      act(() => {
        jest.advanceTimersByTime(2000);
      });
      const second = renderCard(breakSession());
      act(() => {
        jest.advanceTimersByTime(10_000);
      });
      expect(screen.getByTestId('measure-line')).toHaveAttribute('data-overdue', 'true');
      expect(reminders()).toBe(1);
      // A new Tauko that passes its mark while the card is closed: orange on open, no buzz.
      fireEvent.click(screen.getByTestId('active-toggle')); // Jatka
      fireEvent.click(screen.getByTestId('active-toggle')); // Tauko again, 10:04:12
      act(() => {
        jest.advanceTimersByTime(3 * 60_000 - 2000);
      });
      second.unmount();
      act(() => {
        jest.advanceTimersByTime(8000); // the mark passes while closed
      });
      renderCard(breakSession());
      act(() => {
        jest.advanceTimersByTime(5000);
      });
      expect(screen.getByTestId('measure-line')).toHaveAttribute('data-overdue', 'true');
      expect(reminders()).toBe(1);
    } finally {
      delete (window.navigator as unknown as { vibrate?: unknown }).vibrate;
    }
  });

  it('ONE reminder: the coach\'s own Tauko buzzes once at 3 min and turns the line orange; a break never does', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    const vibrate = jest.fn().mockReturnValue(true);
    Object.defineProperty(window.navigator, 'vibrate', { value: vibrate, configurable: true, writable: true });
    try {
      renderCard(breakSession());
      fireEvent.click(screen.getByTestId('timer-start'));
      act(() => {
        jest.advanceTimersByTime(60_000);
      });
      fireEvent.click(screen.getByTestId('active-toggle'));
      act(() => {
        jest.advanceTimersByTime(3 * 60_000 - 1000);
      });
      expect(vibrate).not.toHaveBeenCalled();
      expect(screen.getByTestId('measure-line')).not.toHaveAttribute('data-overdue');
      act(() => {
        jest.advanceTimersByTime(1000);
      });
      expect(vibrate).toHaveBeenCalledTimes(1);
      expect(vibrate).toHaveBeenLastCalledWith([200]);
      expect(screen.getByTestId('measure-line')).toHaveAttribute('data-overdue', 'true');
      expect(screen.getByTestId('measure-line-text')).toHaveTextContent('Paused 3:00');
      act(() => {
        jest.advanceTimersByTime(60_000);
      });
      expect(vibrate).toHaveBeenCalledTimes(1); // once per pause
      fireEvent.click(screen.getByTestId('active-toggle'));
      // The 3-min break (10:10-10:13) reminds nothing; the block end buzzes as before.
      act(() => {
        jest.advanceTimersByTime(6 * 60_000); // 10:11, inside the break
      });
      expect(screen.getByTestId('measure-line')).toHaveAttribute('data-state', 'break');
      act(() => {
        jest.advanceTimersByTime(2 * 60_000 - 1000); // 10:12:59, the break 2:59 long
      });
      expect(screen.getByTestId('measure-line')).not.toHaveAttribute('data-overdue');
      expect(vibrate.mock.calls.filter((c) => c[0].length === 1 && c[0][0] === 200)).toHaveLength(1);
    } finally {
      delete (window.navigator as unknown as { vibrate?: unknown }).vibrate;
    }
  });

  /** Owner 2026-12-19: only pauses - the summary counts them, never by reason. */
  it('the summary counts the pauses with no split by reason', async () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 10, 0) });
    renderCard(breakSession());
    fireEvent.click(screen.getByTestId('timer-start'));
    act(() => {
      jest.advanceTimersByTime(60_000);
    });
    fireEvent.click(screen.getByTestId('active-toggle'));
    act(() => {
      jest.advanceTimersByTime(60_000);
    });
    fireEvent.click(screen.getByTestId('active-toggle'));
    act(() => {
      jest.advanceTimersByTime(12 * 60_000);
    });
    fireEvent.click(screen.getByTestId('timer-stop'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Stop' })));
    expect(screen.queryByTestId('active-split')).toBeNull();
    expect(screen.getByText('Number of breaks').closest('div')).toHaveTextContent('2Number of breaks');
  });
});

/**
 * Final review S7, owner decision D3: the file-making code is fetched when a card opens, so the first
 * "Jaa" works with no connection on the field. (Last in the file: it clears the module registry so the
 * fetch can be seen.)
 * @critical
 */
describe('PracticeCard: the share code is fetched when the card opens', () => {
  it('opening a card loads the file-making module before any "Jaa"', async () => {
    jest.resetModules();
    const before = mockShareLoads.count;
    renderCard(cardSession());
    await waitFor(() => expect(mockShareLoads.count).toBe(before + 1));
    expect(screen.queryByTestId('practice-share')).not.toBeInTheDocument();
  });
});

