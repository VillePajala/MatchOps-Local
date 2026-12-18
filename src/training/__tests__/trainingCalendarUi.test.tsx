import React from 'react';
import { readFileSync } from 'fs';
import { join } from 'path';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { session } from '../../../tests/fixtures/training';
import TrainingCalendar from '../TrainingCalendar';
import TrainingHomePanel, { STARTER_DRILL_COUNT } from '../TrainingHomePanel';
import { STARTER_DRILL_DEFS } from '../starterDrills';
import TrainingSettingsSheet from '../TrainingSettingsSheet';
import SessionEditor from '../SessionEditor';
import { TrainingWeekStrip, trainingRowState, trainingRowText } from '../TrainingThisWeek';
import { freeBlock, localDate } from '../sessionBuilder';
import { addDays, isoWeekday, type CalendarGame } from '../calendar';
import type { TrainingSchedule, TrainingSession, TrainingSettings, TrainingSlot } from '../types';

/**
 * Treenit iteration 4 (owner 2026-12-07, plan section 13.10): the calendar
 * (#25), the practice slots in the training settings, "Treeniaika toistuu viikoittain"
 * and the Home reminder (#26).
 */

const mockT = (key: string, fallback?: string | Record<string, unknown>, options?: Record<string, unknown>) => {
  const text = typeof fallback === 'string' ? fallback : key;
  const vars = typeof fallback === 'object' ? fallback : options;
  if (!vars) return text;
  return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(vars[name] ?? ''));
};
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT, i18n: { language: 'en' } }) }));
const t = mockT as unknown as TFunction;

const mockShowToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

const mockSettings: { attendanceEnabled: boolean; levels: []; playerLevels: Record<string, string>; schedule: TrainingSchedule } = {
  attendanceEnabled: false,
  levels: [],
  playerLevels: {},
  schedule: { slots: [], daysOff: [] },
};
const mockUpdate = jest.fn<Promise<boolean>, [TrainingSettings]>();
jest.mock('../useTrainingSettings', () => ({
  useTrainingRoster: () => [],
  useTrainingSettings: () => ({ ...mockSettings, update: mockUpdate }),
}));
let mockGames: CalendarGame[] = [];
jest.mock('../useCalendarGames', () => ({ useCalendarGames: () => mockGames }));
let mockSessions: TrainingSession[] = [];
const mockSave = jest.fn();
/** Aktiivinen aika's saved measurements: none (the live one stays real, in localStorage). */
jest.mock('../useActiveTime', () => ({
  ...jest.requireActual('../liveActiveTime'),
  useActiveTimeRecords: () => ({ records: [], isLoading: false, save: jest.fn(async (r: unknown) => r) }),
  detachActiveTimeFrom: jest.fn(async () => 0),
}));
jest.mock('../useTrainingSessions', () => ({
  useTrainingSessions: () => ({ sessions: mockSessions, isLoading: false, isError: false, save: mockSave, remove: jest.fn() }),
}));
jest.mock('../useDrills', () => ({ useCoachSports: () => ({ main: 'soccer' }), useDrills: () => ({ drills: [], isLoading: false, isError: false, save: jest.fn(), remove: jest.fn() }) }));
jest.mock('@/hooks/useTeamQueries', () => ({ useTeamsQuery: () => ({ data: [] }) }));
jest.mock('@/hooks/usePersonnel', () => ({ usePersonnel: () => ({ data: [] }) }));
jest.mock('@/hooks/useWakeLock', () => ({ useWakeLock: () => ({ syncWakeLock: jest.fn().mockResolvedValue(undefined) }) }));
jest.mock('@/hooks/useKnownVenues', () => ({ useKnownVenues: () => [{ name: 'Kimpinen' }] }));

const TODAY = '2026-12-09'; // Wednesday
const tue: TrainingSlot = { id: 'slot_tue', weekday: 2, start: '17:00', end: '18:15', location: 'Kimpinen' };
const thu: TrainingSlot = { id: 'slot_thu', weekday: 4, start: '17:30', end: '19:00' };

const renderCalendar = (overrides: Partial<React.ComponentProps<typeof TrainingCalendar>> = {}) => {
  const props = {
    t,
    locale: 'en',
    today: TODAY,
    sessions: [] as TrainingSession[],
    games: [] as CalendarGame[],
    schedule: { slots: [tue, thu], daysOff: [] } as TrainingSchedule,
    onOpenPractice: jest.fn(),
    onPlanDate: jest.fn(),
    onPlanSlot: jest.fn(),
    onOpenGame: jest.fn(),
    onAddSlots: jest.fn(),
    ...overrides,
  };
  render(<TrainingCalendar {...props} />);
  return props;
};
const day = (date: string) => screen.getAllByTestId('calendar-day').find((d) => d.getAttribute('data-date') === date)!;

beforeEach(() => {
  jest.clearAllMocks();
  mockUpdate.mockResolvedValue(true);
  mockSessions = [];
  mockGames = [];
  mockSettings.schedule = { slots: [], daysOff: [] };
  window.localStorage.clear();
});

describe('the calendar (#25)', () => {
  /** @critical */
  it('month view: Monday first, today marked, practices / games / unplanned slots as marks', () => {
    renderCalendar({
      sessions: [session({ id: 'p', date: '2026-12-10', startTime: '17:30', theme: 'Syötöt' })],
      games: [{ id: 'g', date: '2026-12-10', time: '18:30', opponent: 'FC Kontu' }],
    });
    expect(screen.getByTestId('calendar-title')).toHaveTextContent('December 2026');
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers[0]).toMatch(/^Mon/);
    expect(headers[6]).toMatch(/^Sun/);
    expect(day(TODAY)).toHaveAttribute('aria-current', 'date');
    expect(screen.getAllByTestId('calendar-day')[0]).toHaveAttribute('data-date', '2026-11-30');
    // Thursday 10th: the practice and the game, its slot planned by the practice.
    expect(day('2026-12-10')).toHaveAccessibleName(/Practice session 17:30 · Syötöt, Game 18:30 · vs FC Kontu$/);
    // Tuesday 15th: the slot with nothing planned; Tuesday 8th is past - no mark.
    expect(day('2026-12-15')).toHaveAccessibleName(/Practice slot 17:00 Not planned/);
    expect(day('2026-12-08').getAttribute('aria-label')).not.toMatch(/Practice slot/);
    expect(screen.getByTestId('calendar-legend')).toHaveTextContent('Not planned');
  });

  /** Owner 2026-12-10 (W): a tight cell shows the time and the theme only, never the word for the session. */
  it('a practice with no theme: the week row shows its time only; the accessible names still say what it is', () => {
    window.localStorage.setItem('matchops.training.calendarView', 'week');
    renderCalendar({ sessions: [session({ id: 'p', date: '2026-12-11', startTime: '18:00' })] });
    const mark = screen.getByTestId('calendar-mark-practice');
    expect(mark).toHaveTextContent(/^18:00$/);
    expect(mark).toHaveAccessibleName('Practice session 18:00');
  });

  it('a tap: one practice opens; an unplanned slot plans it; an empty day plans that date; several open the list', () => {
    const practice = session({ id: 'p', date: '2026-12-11', startTime: '18:00' });
    const props = renderCalendar({
      sessions: [practice, session({ id: 'q', date: '2026-12-10', startTime: '17:30', theme: 'Rondo' })],
      games: [{ id: 'g', date: '2026-12-10', time: '18:30', opponent: 'FC Kontu' }],
    });
    fireEvent.click(day('2026-12-11'));
    expect(props.onOpenPractice).toHaveBeenCalledWith(practice);
    fireEvent.click(day('2026-12-15'));
    expect(props.onPlanSlot).toHaveBeenCalledWith('2026-12-15', tue);
    fireEvent.click(day('2026-12-12'));
    expect(props.onPlanDate).toHaveBeenCalledWith('2026-12-12');

    // A practice and a game: the day's list.
    fireEvent.click(day('2026-12-10'));
    const list = screen.getByTestId('calendar-day-list');
    expect(within(list).getByTestId('day-list-practice')).toHaveTextContent('17:30 · Rondo');
    expect(within(list).getByTestId('day-list-game')).toHaveTextContent('18:30 · vs FC Kontu');
    fireEvent.click(within(list).getByTestId('day-list-game'));
    expect(props.onOpenGame).toHaveBeenCalledWith('g');
    expect(screen.queryByTestId('calendar-day-list')).not.toBeInTheDocument();
    fireEvent.click(day('2026-12-10'));
    fireEvent.click(screen.getByTestId('day-list-plan'));
    expect(props.onPlanDate).toHaveBeenCalledWith('2026-12-10');
  });

  it('the day list closes with Escape', () => {
    renderCalendar({ games: [{ id: 'g', date: '2026-12-12', time: '', opponent: 'PK-35' }] });
    fireEvent.click(day('2026-12-12'));
    expect(screen.getByTestId('calendar-day-list')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('calendar-day-list')).not.toBeInTheDocument();
  });

  it('prev / next month, back to today', () => {
    renderCalendar();
    fireEvent.click(screen.getByTestId('calendar-next'));
    expect(screen.getByTestId('calendar-title')).toHaveTextContent('January 2027');
    expect(screen.getAllByTestId('calendar-day')[0]).toHaveAttribute('data-date', '2026-12-28');
    fireEvent.click(screen.getByTestId('calendar-today'));
    expect(screen.getByTestId('calendar-title')).toHaveTextContent('December 2026');
    expect(screen.queryByTestId('calendar-today')).not.toBeInTheDocument();
  });

  /** The week view: the week's load at a glance, each mark its own button; the choice is remembered. */
  it('week view: seven days Monday first, marks with time and theme; remembered on the device', () => {
    const practice = session({ id: 'p', date: '2026-12-10', startTime: '17:30', theme: 'Syötöt' });
    const props = renderCalendar({ sessions: [practice], games: [{ id: 'g', date: '2026-12-12', time: '11:00', opponent: 'FC Kontu' }] });
    fireEvent.click(screen.getByTestId('calendar-week'));
    expect(window.localStorage.getItem('matchops.training.calendarView')).toBe('week');
    const days = screen.getAllByTestId('calendar-week-day');
    expect(days.map((d) => d.getAttribute('data-date'))).toEqual(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']);
    expect(screen.getByTestId('calendar-title')).toHaveTextContent(/^Week 50 · /);
    expect(within(days[3]).getByTestId('calendar-mark-practice')).toHaveTextContent('17:30 · Syötöt');
    expect(within(days[5]).getByTestId('calendar-mark-game')).toHaveTextContent('11:00 · vs FC Kontu');
    fireEvent.click(within(days[3]).getByTestId('calendar-mark-practice'));
    expect(props.onOpenPractice).toHaveBeenCalledWith(practice);
    // Polish #8: an empty day is one quiet tap target (no "+" icon per day); one hint under the week.
    expect(within(days[4]).getByTestId('calendar-week-plan')).toBeEmptyDOMElement();
    expect(within(days[4]).getByTestId('calendar-week-plan')).toHaveAccessibleName(/^Plan a practice session on /);
    expect(screen.getByTestId('calendar-week-hint')).toBeInTheDocument();
    fireEvent.click(within(days[4]).getByTestId('calendar-week-plan'));
    expect(props.onPlanDate).toHaveBeenCalledWith('2026-12-11');
    fireEvent.click(screen.getByTestId('calendar-next'));
    expect(screen.getAllByTestId('calendar-week-day')[1]).toHaveAttribute('data-date', '2026-12-15');
    expect(within(screen.getAllByTestId('calendar-week-day')[1]).getByTestId('calendar-mark-unplanned')).toHaveTextContent('17:00 Not planned');
  });

  it('opens in the last view chosen', () => {
    window.localStorage.setItem('matchops.training.calendarView', 'week');
    renderCalendar();
    expect(screen.getByTestId('calendar-week-list')).toBeInTheDocument();
    expect(screen.getByTestId('calendar-week')).toHaveAttribute('aria-pressed', 'true');
  });

  it('with no slots: the tip opens the slots; no unplanned marks or legend entry', () => {
    const props = renderCalendar({ schedule: { slots: [], daysOff: [] } });
    expect(screen.getByTestId('calendar-legend')).not.toHaveTextContent('Not planned');
    fireEvent.click(screen.getByTestId('calendar-slots-tip'));
    expect(props.onAddSlots).toHaveBeenCalled();
    expect(screen.queryAllByLabelText(/Practice slot/)).toHaveLength(0);
  });
});

describe('held practices in the calendar (r5)', () => {
  it('a held practice is a green dot, with "Held" in the legend; a planned one stays white', () => {
    renderCalendar({
      sessions: [
        session({ id: 'held', date: '2026-12-02', status: 'done' }),
        session({ id: 'planned', date: '2026-12-16' }),
      ],
    });
    expect(screen.getByTestId('calendar-legend-done')).toHaveTextContent('Held');
    const held = screen.getAllByTestId('calendar-day').find((d) => d.getAttribute('data-date') === '2026-12-02');
    const planned = screen.getAllByTestId('calendar-day').find((d) => d.getAttribute('data-date') === '2026-12-16');
    expect(held?.querySelector('[data-done="true"]')).toHaveClass('bg-win');
    expect(planned?.querySelector('.bg-ink.rounded-full.h-2')).toBeTruthy();
    expect(planned?.querySelector('[data-done="true"]')).toBeNull();
  });

  it('no legend entry without a held practice', () => {
    renderCalendar();
    expect(screen.queryByTestId('calendar-legend-done')).not.toBeInTheDocument();
  });
});

describe('the Treenit panel with the calendar', () => {
  /** An unplanned slot today opens a new practice with the slot's date, time and place. @critical */
  it('the compact month is always there; an unplanned day asks first (r5), then opens a new practice prefilled from the slot', async () => {
    const today = localDate();
    mockSettings.schedule = { slots: [{ ...tue, weekday: isoWeekday(today) }], daysOff: [] };
    render(<TrainingHomePanel t={t} locale="en" />);
    expect(screen.getByTestId('sessions-mode-month')).toHaveAttribute('aria-pressed', 'true');
    // U20: one "Month · Week · List" control; the calendar has no second one of its own.
    expect(screen.queryByTestId('calendar-month')).not.toBeInTheDocument();
    fireEvent.click(day(today));
    // A slot day never jumps straight into the editor: Use last time's (when any) · From a theme · Plan.
    const sheet = screen.getByTestId('reminder-choice');
    expect(within(sheet).queryByTestId('reminder-use-previous')).not.toBeInTheDocument();
    expect(within(sheet).getByTestId('reminder-from-theme')).toBeInTheDocument();
    fireEvent.click(within(sheet).getByTestId('reminder-plan'));
    expect(await screen.findByTestId('session-editor')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('session-settings-open'));
    expect(screen.getByTestId('session-date')).toHaveValue(today);
    expect(screen.getByTestId('session-time')).toHaveValue('17:00');
    expect(screen.getByRole('button', { name: 'Kimpinen', pressed: true })).toBeInTheDocument();
    // r5: a new practice starts with "Practice time repeats weekly" off, also on a slot day (it was on: a bug).
    expect(screen.getByTestId('session-repeat')).toHaveAttribute('aria-checked', 'false');
  });

  it('Month / Week is a small toggle, remembered; there is no List any more (the agenda is always under the calendar)', () => {
    render(<TrainingHomePanel t={t} locale="en" />);
    expect(screen.queryByTestId('sessions-mode-list')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('sessions-mode-week'));
    expect(screen.getByTestId('calendar-week-list')).toBeInTheDocument();
    expect(screen.getByTestId('sessions-mode-week')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('sessions-mode-month')).toHaveAttribute('aria-pressed', 'false');
    expect(window.localStorage.getItem('matchops.training.calendarView')).toBe('week');
    fireEvent.click(screen.getByTestId('sessions-mode-month'));
    expect(screen.getByTestId('calendar-title')).not.toHaveTextContent(/^Week/);
    expect(window.localStorage.getItem('matchops.training.calendarView')).toBe('month');
  });

  /**
   * r5 design 4 (owner 2026-12-11): the hero card ("Seuraava harjoitus"), the
   * compact month under it, then "Tulossa": practices, games (a flag) and
   * unplanned slots (a "Plan" chip that asks first). @critical
   */
  it('the hero is the next practice; Coming up lists a game and an unplanned slot; the slot asks before the editor', async () => {
    const today = localDate();
    mockSettings.schedule = { slots: [{ ...thu, weekday: isoWeekday(addDays(today, 3)), location: 'Halli' }], daysOff: [] };
    mockGames = [{ id: 'g1', date: addDays(today, 2), time: '10:00', opponent: 'FC Vieras' }];
    mockSessions = [
      session({ id: 'h', date: addDays(today, 1), startTime: '17:30', theme: 'Syöttäminen', location: 'Kalevan kenttä', expectedCount: 16 }),
      session({ id: 'old', date: addDays(today, -3), theme: 'Pidetty jo', status: 'done' }),
    ];
    render(<TrainingHomePanel t={t} locale="en" />);
    const hero = screen.getByTestId('practice-hero');
    expect(within(hero).getByTestId('practice-hero-badge')).toHaveTextContent('Tomorrow');
    expect(hero).toHaveTextContent('17:30');
    expect(within(hero).getByTestId('practice-hero-sub')).toHaveTextContent('Kalevan kenttä · 49 min');
    // The expected count only: never sign-ups.
    expect(within(hero).getByTestId('practice-hero-expected')).toHaveTextContent('16 players');
    expect(hero).not.toHaveTextContent(/coming|away/i);
    // The calendar sits between the hero and the agenda.
    const order = [hero, screen.getByTestId('training-calendar'), screen.getByTestId('training-agenda')];
    expect(order[0].compareDocumentPosition(order[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(order[1].compareDocumentPosition(order[2]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(screen.getByTestId('agenda-game-row')).toHaveTextContent('vs FC Vieras');
    const slotRow = screen.getAllByTestId('agenda-slot-row')[0];
    expect(within(slotRow).getByTestId('agenda-plan-chip')).toHaveTextContent('Plan');
    fireEvent.click(slotRow);
    const sheet = screen.getByTestId('reminder-choice');
    // The earlier practice has harjoitteet: "use last time's" is offered first.
    expect(within(sheet).getAllByRole('button').slice(1).map((b) => b.getAttribute('data-testid'))).toEqual([
      'reminder-use-previous',
      'reminder-from-theme',
      'reminder-plan',
    ]);
    fireEvent.click(within(sheet).getByTestId('reminder-plan'));
    expect(await screen.findByTestId('session-editor')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('session-settings-open'));
    expect(screen.getByTestId('session-time')).toHaveValue('17:30');
  });

  it('the hero pencil opens the editor; the primary opens the Practice Card', async () => {
    mockSessions = [session({ id: 'h', date: addDays(localDate(), 2), startTime: '17:30', theme: 'Syöttäminen' })];
    render(<TrainingHomePanel t={t} locale="en" />);
    fireEvent.click(screen.getByTestId('practice-hero-primary'));
    expect(await screen.findByTestId('practice-card')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('practice-hero-edit'));
    expect(await screen.findByTestId('session-editor')).toBeInTheDocument();
  });

  it('past practices are behind "Past"; a held one says Held', () => {
    mockSessions = [session({ id: 'old', date: addDays(localDate(), -3), theme: 'Pidetty jo', status: 'done' })];
    render(<TrainingHomePanel t={t} locale="en" />);
    expect(screen.queryByTestId('session-row')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('sessions-past'));
    expect(screen.getByTestId('session-row')).toHaveAttribute('data-done', 'true');
    expect(screen.getByTestId('session-held')).toHaveTextContent('Held');
  });

  /** T8: Home carries the panel for every user; the starter drills load only with the sheets that list them. */
  it('the panel does not import the starter drills statically', () => {
    const source = readFileSync(join(__dirname, '../TrainingHomePanel.tsx'), 'utf8');
    expect(source).not.toMatch(/^import [^;]*from '\.\/starterDrills';/m);
    expect(source).not.toMatch(/^import [^;]*from '\.\/useDrills';/m);
    // Harjoitteet is in place now (phase 1 S): the library still loads only when the coach opens it.
    expect(source).not.toMatch(/^import (?!type )[^;]*from '\.\/DrillLibrary';/m);
  });

  /** The first-open card names the starter count without loading the drills: the constant must follow the list. */
  it('STARTER_DRILL_COUNT matches the starter drill list', () => {
    expect(STARTER_DRILL_COUNT).toBe(STARTER_DRILL_DEFS.length);
  });

  it('the empty-calendar tip opens the training settings at the slots', async () => {
    render(<TrainingHomePanel t={t} locale="en" />);
    fireEvent.click(screen.getByTestId('calendar-slots-tip'));
    expect(await screen.findByTestId('settings-slots')).toBeInTheDocument();
    // No slots yet: the form is open, ready for the first one.
    expect(screen.getByTestId('settings-slot-form')).toBeInTheDocument();
  });
});

describe('"Harjoitusvuorot" in the training settings (#26)', () => {
  it('adds a slot: weekday, times, place - saved at once', async () => {
    render(<TrainingSettingsSheet onClose={jest.fn()} />);
    fireEvent.click(screen.getByTestId('settings-slot-add'));
    const form = screen.getByTestId('settings-slot-form');
    fireEvent.click(within(form).getAllByTestId('slot-weekday')[3]); // Thursday
    fireEvent.change(screen.getByTestId('slot-start'), { target: { value: '18:00' } });
    fireEvent.change(screen.getByTestId('slot-end'), { target: { value: '19:30' } });
    fireEvent.change(screen.getByTestId('slot-place'), { target: { value: 'Halli' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('slot-save'));
    });
    expect(mockUpdate).toHaveBeenCalledWith({ slots: [expect.objectContaining({ weekday: 4, start: '18:00', end: '19:30', location: 'Halli' })] });
    expect(screen.getByTestId('settings-slot')).toHaveTextContent(/18:00–19:30/);
    expect(screen.getByTestId('settings-slot')).toHaveTextContent('Halli');
  });

  it('an end before the start cannot be saved', () => {
    render(<TrainingSettingsSheet onClose={jest.fn()} />);
    fireEvent.click(screen.getByTestId('settings-slot-add'));
    fireEvent.change(screen.getByTestId('slot-end'), { target: { value: '16:00' } });
    expect(screen.getByRole('alert')).toHaveTextContent('The end must be after the start.');
    expect(screen.getByTestId('slot-save')).toBeDisabled();
  });

  it('removes a slot; a failed save puts it back with an error', async () => {
    mockSettings.schedule = { slots: [tue, thu], daysOff: [] };
    mockUpdate.mockResolvedValueOnce(false);
    render(<TrainingSettingsSheet onClose={jest.fn()} />);
    expect(screen.getAllByTestId('settings-slot')).toHaveLength(2);
    await act(async () => {
      fireEvent.click(screen.getAllByTestId('settings-slot-remove')[0]);
    });
    expect(mockUpdate).toHaveBeenCalledWith({ slots: [thu] });
    await waitFor(() => expect(screen.getAllByTestId('settings-slot')).toHaveLength(2));
    expect(mockShowToast).toHaveBeenCalledWith(expect.stringMatching(/Could not save/), 'error');
  });

  /** Polish #12: two short rows ("For good", "None") that open in place, one at a time. */
  it('the period and the days off', async () => {
    mockSettings.schedule = { slots: [tue], daysOff: [] };
    render(<TrainingSettingsSheet onClose={jest.fn()} />);
    expect(screen.queryByTestId('slot-period-to')).not.toBeInTheDocument();
    expect(screen.queryByTestId('day-off-from')).not.toBeInTheDocument();
    expect(screen.getByTestId('settings-slot-period-value')).toHaveTextContent('For good');
    expect(screen.getByTestId('settings-days-off-value')).toHaveTextContent('None');
    fireEvent.click(screen.getByTestId('settings-slot-period-toggle'));
    expect(screen.getByTestId('settings-slot-period-toggle')).toHaveAttribute('aria-expanded', 'true');
    await act(async () => {
      fireEvent.change(screen.getByTestId('slot-period-to'), { target: { value: '2027-05-31' } });
    });
    expect(mockUpdate).toHaveBeenLastCalledWith({ slotPeriod: { to: '2027-05-31' } });
    expect(screen.getByTestId('settings-slot-period-value')).toHaveTextContent(/^until /);
    // Opening the days off closes the period.
    fireEvent.click(screen.getByTestId('settings-days-off-toggle'));
    expect(screen.queryByTestId('slot-period-to')).not.toBeInTheDocument();
    fireEvent.change(screen.getByTestId('day-off-from'), { target: { value: '2026-12-22' } });
    fireEvent.change(screen.getByTestId('day-off-to'), { target: { value: '2027-01-06' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('day-off-add'));
    });
    expect(mockUpdate).toHaveBeenLastCalledWith({ daysOff: [{ from: '2026-12-22', to: '2027-01-06' }] });
    expect(screen.getByTestId('settings-day-off')).toBeInTheDocument();
    expect(screen.getByTestId('settings-days-off-value')).toHaveTextContent('1 days off');
    await act(async () => {
      fireEvent.click(screen.getByTestId('settings-day-off-remove'));
    });
    expect(mockUpdate).toHaveBeenLastCalledWith({ daysOff: undefined });
  });
});

describe('"Treeniaika toistuu viikoittain" in the practice form (#26)', () => {
  const renderEditor = (s: TrainingSession, isNew = true) => {
    const onSave = jest.fn().mockResolvedValue(true);
    render(<SessionEditor session={s} isNew={isNew} onSave={onSave} onClose={jest.fn()} />);
    // r5: the switch is in the time and place sheet (the summary card's pencil).
    fireEvent.click(screen.getByTestId('session-settings-open'));
    return onSave;
  };
  const save = async () => {
    fireEvent.click(screen.getByTestId('session-settings-done'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
  };

  it('turned on: saving the practice saves its weekday, time, length and place as a slot', async () => {
    // Friday 11 Dec 18:00, 90 min, Halli.
    const onSave = renderEditor(session({ id: 'new', date: '2026-12-11', startTime: '18:00', durationMinutes: 90, location: 'Halli' }));
    const repeat = screen.getByTestId('session-repeat');
    expect(repeat).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(repeat);
    expect(repeat).toHaveAttribute('aria-checked', 'true');
    await save();
    expect(onSave).toHaveBeenCalled();
    expect(mockUpdate).toHaveBeenCalledWith({ slots: [expect.objectContaining({ weekday: 5, start: '18:00', end: '19:30', location: 'Halli' })] });
  });

  /**
   * r5 bug fix: a NEW practice on a slot day starts with the switch OFF; saving it untouched,
   * or turned on and back off, leaves the slots alone.
   * @critical
   */
  it('a new practice on a slot day: off by default; untouched or on-and-off, no slot changes', async () => {
    mockSettings.schedule = { slots: [tue, thu], daysOff: [] };
    renderEditor(session({ id: 'new', date: '2026-12-15', startTime: '17:00' }));
    const repeat = screen.getByTestId('session-repeat');
    expect(repeat).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(repeat);
    fireEvent.click(repeat);
    expect(repeat).toHaveAttribute('aria-checked', 'false');
    await save();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('a new practice on a slot day turned on: the slot is kept as one (updated, not doubled)', async () => {
    mockSettings.schedule = { slots: [tue, thu], daysOff: [] };
    renderEditor(session({ id: 'new', date: '2026-12-15', startTime: '17:00' }));
    fireEvent.click(screen.getByTestId('session-repeat'));
    await save();
    const slots = mockUpdate.mock.calls[0][0].slots;
    expect(slots).toHaveLength(2);
    expect((slots ?? []).map((x: { id: string }) => x.id)).toEqual(expect.arrayContaining([tue.id, thu.id]));
  });

  it('an existing practice on a slot shows on; untouched, saving changes no slot; turned off, the slot goes', async () => {
    mockSettings.schedule = { slots: [tue, thu], daysOff: [] };
    renderEditor(session({ id: 'ts_1', date: '2026-12-15', startTime: '17:00' }), false);
    const repeat = screen.getByTestId('session-repeat');
    expect(repeat).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(repeat);
    await save();
    expect(mockUpdate).toHaveBeenCalledWith({ slots: [thu] });
  });

  it('needs a time', () => {
    renderEditor(session({ id: 'new', date: '2026-12-15', startTime: '' }));
    expect(screen.getByTestId('session-repeat')).toBeDisabled();
  });
});

describe('the Home reminder (#26)', () => {
  const tueSchedule: TrainingSchedule = { slots: [tue], daysOff: [] };
  const monday = new Date(2026, 11, 7, 12, 0);
  const tuesday = new Date(2026, 11, 8, 12, 0);

  it('chooses the text: tomorrow / today / today with a base / planned / none', () => {
    const rowText = (sessions: TrainingSession[], now: Date, schedule = tueSchedule) =>
      trainingRowText(t, trainingRowState(sessions, schedule, now), localDate(now), 'fi');
    expect(rowText([], monday)).toBe('Tomorrow ti 17:00 – no practice session planned yet · Plan');
    expect(rowText([], tuesday)).toBe('Today 17:00 – no practice session planned yet · Plan');
    const earlier = session({ id: 'e', date: '2026-12-03', startTime: '17:00', blocks: [freeBlock('Rondo')] });
    expect(rowText([earlier], tuesday)).toBe("Today 17:00 – plan it or use last time's as a base");
    // Already planned: the practice itself.
    expect(rowText([session({ id: 'p', date: '2026-12-08', startTime: '17:00', theme: 'Syötöt' })], monday)).toBe('Tomorrow 17:00 · Syötöt');
    // A practice planned before the reminder's slot comes first.
    expect(rowText([session({ id: 'p', date: '2026-12-07', startTime: '18:00', theme: 'Tänään' })], monday)).toBe('Today 18:00 · Tänään');
    expect(rowText([], monday, { slots: [], daysOff: [] })).toBe('Plan a practice session');
    // The slim row is tight (owner 2026-12-10, W): a practice with no theme shows its time only.
    expect(rowText([session({ id: 'p', date: '2026-12-08', startTime: '17:00' })], monday)).toBe('Tomorrow 17:00');
  });

  describe('in the row', () => {
    beforeEach(() => {
      jest.useFakeTimers({ advanceTimers: true, now: tuesday });
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    /** @critical */
    it('today with an earlier practice: the practice-day card, "Plan" asks, and "use last time\'s" copies its harjoitteet into the slot', async () => {
      mockSettings.schedule = tueSchedule;
      mockSessions = [session({ id: 'e', date: '2026-12-03', startTime: '18:00', theme: 'Syötöt', blocks: [freeBlock('Rondo', 20)] })];
      render(<TrainingWeekStrip t={t} locale="en" nextGame={null} />);
      // A practice day (r5): the hero card instead of the slim row.
      expect(screen.queryByTestId('week-training-row')).not.toBeInTheDocument();
      const hero = screen.getByTestId('home-practice-hero');
      expect(hero).toHaveAttribute('data-kind', 'slot');
      expect(within(hero).getByTestId('practice-hero-badge')).toHaveTextContent('Today');
      expect(within(hero).getByTestId('practice-hero-theme')).toHaveTextContent('Not planned yet');
      fireEvent.click(within(hero).getByTestId('practice-hero-primary'));
      const sheet = screen.getByTestId('reminder-choice');
      expect(within(sheet).getByRole('heading')).toHaveTextContent(/^Today 17:00$/);
      fireEvent.click(within(sheet).getByTestId('reminder-use-previous'));
      expect(await screen.findByTestId('session-editor')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('session-settings-open'));
      expect(screen.getByTestId('session-date')).toHaveValue('2026-12-08');
      expect(screen.getByTestId('session-time')).toHaveValue('17:00');
      expect(screen.getByTestId('session-editor')).toHaveTextContent('Rondo');
    });

    it('tomorrow: one tap plans the slot', async () => {
      jest.setSystemTime(monday);
      mockSettings.schedule = tueSchedule;
      render(<TrainingWeekStrip t={t} locale="en" nextGame={null} gameOnCard />);
      const row = screen.getByTestId('week-training-row');
      expect(row).toHaveAttribute('data-state', 'reminder-tomorrow');
      // A slot alone (no practice yet) is enough for the row (U5). The row SHOWS the short
      // text that fits a 320 px phone; the full sentence is its accessible name (U4).
      expect(row).toHaveTextContent('Tomorrow 17:00: plan it');
      // On a 320 px phone only the day and time (the action from 360 px up).
      expect(screen.getByTestId('week-reminder-action')).toHaveClass('hidden', 'min-[360px]:inline');
      expect(row).toHaveAccessibleName(/Tomorrow .*17:00 – no practice session planned yet · Plan/);
      fireEvent.click(row);
      expect(await screen.findByTestId('session-editor')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('session-settings-open'));
      expect(screen.getByTestId('session-date')).toHaveValue('2026-12-08');
      expect(screen.getByTestId('session-time')).toHaveValue('17:00');
      expect(screen.queryByTestId('reminder-choice')).not.toBeInTheDocument();
    });
  });
});
