/**
 * The match, planner and Home sheets on the shared BottomSheet (visual step 11): what closes each
 * of them is exactly what closed it before. One row per sheet, under BOTH choices of the X
 * (SHEET_CLOSE_BUTTON). Used during live matches, so a changed way out is a bug, not a detail.
 * What a sheet whose back belongs to its host does there: ModalManager, PlaytimePlannerModal(.createGames)
 * and StartScreen tests.
 * @critical
 */
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { TFunction } from 'i18next';
import AttendanceSheet from '../AttendanceSheet';
import DepartureSheet from '../DepartureSheet';
import QuickGoalSheet from '../QuickGoalSheet';
import { GoalsCard } from '../GameStatsModal/components/GoalsCard';
import PlanSubSheet from '../PlanSubSheet';
import PlanCreateGamesSheet from '../PlanCreateGamesSheet';
import AfterRecordModal from '../AfterRecordModal';
import { IosInstallGuideSheet } from '../IosInstallGuide';
import HomeBasic from '../HomeBasic';
import type { BottomSheetProps } from '../BottomSheet';
import type { AttendanceDeps } from '@/services/attendance';
import type { HomeSummary } from '@/utils/homeSummary';
import type { PlanGame, PlaytimePlan } from '@/utils/playtimePlanner/types';
import type { AppState, Player } from '@/types';
import { TestFixtures } from '../../../tests/fixtures';
import { AndroidBackHistory } from '../../../tests/utils/androidBackHistory';
import { __resetModalHardwareBackForTests } from '@/hooks/useModalHardwareBack';

let mockCloseRule: 'always' | 'asToday' = 'asToday';
jest.mock('../BottomSheet', () => {
  const actual = jest.requireActual<typeof import('../BottomSheet')>('../BottomSheet');
  const R = jest.requireActual<typeof import('react')>('react');
  return {
    ...actual,
    __esModule: true,
    default: (props: BottomSheetProps) => R.createElement(actual.default, { ...props, closeButtonRule: mockCloseRule }),
  };
});
jest.mock('@/utils/logger', () => {
  const log = { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), info: jest.fn() };
  return { __esModule: true, default: log, createLogger: () => log };
});
const mockToast = { showToast: jest.fn(), dismissToast: jest.fn() };
jest.mock('@/datastore/factory', () => ({ getDataStore: jest.fn() }));
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => mockToast }));
jest.mock('@/utils/savedGames', () => ({ updateGameEvent: jest.fn() }));
const mockT = (key: string, fallback?: string | Record<string, unknown>, more?: Record<string, unknown>) => {
  const options = (typeof fallback === 'object' ? fallback : more) ?? {};
  const text = typeof fallback === 'string' ? fallback : String(options.defaultValue_other ?? options.defaultValue ?? key);
  return text.replace(/\{\{(\w+)\}\}/g, (_m, n: string) => String(options[n] ?? ''));
};
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ i18n: { language: 'en' }, t: mockT }),
  Trans: ({ defaults }: { defaults?: string }) => defaults ?? null,
}));
const t = mockT as unknown as TFunction;

const squad: Player[] = ['Lumi', 'Eetu', 'Helmi', 'Onni', 'Siiri'].map((name, i) => ({ id: `p${i + 1}`, name }));
const goal = { id: 'g1', type: 'goal' as const, time: 60, scorerId: 'p1' };
const planGame = { id: 'pg1', label: 'Game 1', formationId: '5v5-2-2', numberOfPeriods: 2, periodMinutes: 12, included: true, startingSlots: [{ slotId: 'gk', playerId: 'p1' }], subs: [] } as PlanGame;
const plan = { id: 'cup', name: 'Cup', version: 1, createdAt: '', updatedAt: '', players: [], games: [planGame] } as unknown as PlaytimePlan;
const game: AppState = TestFixtures.games.newGame({ availablePlayers: squad, selectedPlayerIds: squad.map((p) => p.id), gameStatus: 'notStarted', isPlayed: false, gameEvents: [] });
const saveGame = jest.fn(async (_id: string, g: AppState) => g);
const deps = {
  getGame: jest.fn(async () => game),
  saveGame,
  getPlanLink: jest.fn(async () => null),
  getPlan: jest.fn(async () => null),
  savePlan: jest.fn(),
  getMasterRoster: jest.fn(async () => squad),
  setGameSubs: jest.fn(),
};
const onAdjust = jest.fn();
let submitGames: jest.Mock;

/** A page with one button that opens the sheet, so focus has somewhere to go back to. */
const page = (sheet: (close: () => void) => React.ReactNode) => {
  function Page() {
    const [open, setOpen] = React.useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Open it
        </button>
        {open && sheet(() => setOpen(false))}
      </>
    );
  }
  render(<Page />);
  return screen.getByRole('button', { name: 'Open it' });
};
/** The match being finished; its two sheets open from its own buttons. */
const finishing = async (button: string) => {
  render(<AfterRecordModal gameId="g" userId="u" onClose={jest.fn()} deps={deps as unknown as React.ComponentProps<typeof AfterRecordModal>['deps']} />);
  return screen.findByTestId(button);
};
/** The Goals card of the finish screen: its sheets open from its buttons and rows. */
const goalActions = {
  clock: () => ({ seconds: 90, ended: false }), add: jest.fn(), amend: jest.fn(), undoAdd: jest.fn(), restore: jest.fn(), recalculateScore: jest.fn(),
};
const goalsCard = (opener: string) => {
  render(<GoalsCard gameEvents={[goal]} players={squad} homeScore={2} awayScore={0} homeOrAway="home" actions={goalActions} onUpdateGoal={jest.fn()} onDeleteGoal={jest.fn()} />);
  return opener === 'goals-add' ? screen.getByTestId(opener) : screen.getByRole('button', { name: new RegExp(opener) });
};
const home = () => {
  const summary = {
    resume: null, lastPlayed: null, vuosi: null, recent: [], upcoming: null, upcomingList: [], countsReady: true, playedCount: 0,
    counts: { players: 5, teams: 1, personnel: 0, seasons: 0, tournaments: 0 }, basicCard: { kind: 'empty' },
  } as unknown as HomeSummary;
  const props = { onOpenGame: jest.fn(), onNewGame: jest.fn(), onOpenAttendance: jest.fn(), onShowPlan: jest.fn(), onOpenPlannerAt: jest.fn(), onOpenPlayers: jest.fn(), onLoadGame: jest.fn(), onViewStats: jest.fn(), onSwitchToFull: jest.fn() };
  render(<HomeBasic summary={summary} {...props} locale="en" t={t} />);
  return screen.getByTestId('all-features');
};

interface Row {
  /** Puts the page up and returns the button that opens the sheet. */
  page: () => HTMLElement | Promise<HTMLElement>;
  /** The dialog's name. */
  name: string;
  outside: boolean;
  escape: boolean;
  /** The phone's back: the sheet (or the screen in this test) closes it, or nobody here does. */
  back: boolean;
  /** It has an X today, and what that X is called. */
  x?: string;
  /** Where the focus is once it is open, and whether the opener gets it back. */
  focus: 'opener' | 'sheet';
  focusReturns?: boolean;
}

const SHEETS: Record<string, Row> = {
  attendance: {
    page: () => page((close) => <AttendanceSheet gameId="g" mode="save" userId="u" onClose={close} deps={deps as unknown as AttendanceDeps} />),
    name: 'Who is here?', outside: true, escape: false, back: true, focus: 'opener',
  },
  departure: {
    page: () =>
      page((close) => (
        <DepartureSheet
          travel={{ departure: '07:39', arriveBy: '08:15', travelMinutes: 41, arrivalBufferMinutes: 45, isEstimate: true, distanceKm: 39, departsPreviousDay: false }}
          onAdjust={onAdjust}
          onClose={close}
          t={t}
        />
      )),
    name: 'Departure', outside: true, escape: true, back: true, focus: 'sheet', focusReturns: true,
  },
  'quick goal': {
    page: () => page((close) => <QuickGoalSheet eventId="g1" gameEvents={[{ ...goal, scorerId: undefined }]} players={squad} homeScore={1} awayScore={0} onUpdateGameEvent={jest.fn()} onClose={close} />),
    name: 'Who scored?', outside: true, escape: true, back: false, focus: 'opener',
  },
  'goals card: scorer': { page: () => goalsCard('goals-add'), name: 'Who scored?', outside: true, escape: true, back: true, x: 'Close', focus: 'sheet', focusReturns: true },
  'goals card: edit': { page: () => goalsCard('Lumi'), name: 'Edit goal', outside: true, escape: true, back: true, x: 'Close', focus: 'sheet', focusReturns: true },
  'planned change': {
    page: () => page((close) => <PlanSubSheet game={planGame} slotId="gk" players={squad} onAdd={jest.fn()} onClose={close} />),
    name: 'Substitution · GK (Lumi)', outside: true, escape: false, back: false, focus: 'sheet', focusReturns: true,
  },
  'create matches': {
    page: () => page((close) => <PlanCreateGamesSheet plan={plan} games={[planGame]} teams={[]} seasons={[]} tournaments={[]} knownVenues={[]} onSubmit={submitGames} onDone={jest.fn()} onClose={close} />),
    name: 'Create matches', outside: true, escape: false, back: false, focus: 'sheet', focusReturns: true,
  },
  'finish a match: scorer': { page: () => finishing('after-record-add-goal'), name: 'Who scored?', outside: true, escape: false, back: true, focus: 'opener' },
  'finish a match: squad': { page: () => finishing('after-record-squad-change'), name: 'Select Players', outside: true, escape: false, back: true, focus: 'opener' },
  'iPhone guide': { page: () => page((close) => <IosInstallGuideSheet onClose={close} />), name: 'Add MatchOps to the Home Screen', outside: true, escape: true, back: true, focus: 'opener' },
  'all features': { page: home, name: 'All features', outside: true, escape: true, back: true, x: 'Close', focus: 'opener' },
};

let h: AndroidBackHistory;
beforeEach(() => {
  jest.clearAllMocks();
  submitGames = jest.fn(async () => ({ created: [], failed: [], skipped: [] }));
  __resetModalHardwareBackForTests();
  h = new AndroidBackHistory().install();
});
afterEach(() => {
  cleanup();
  h.uninstall();
  __resetModalHardwareBackForTests();
});

const open = async (row: Row) => {
  const opener = await row.page();
  opener.focus();
  await h.tap(opener);
  const dialog = await screen.findByRole('dialog', { name: row.name });
  // A moment later: the goal sheets ignore the rest of a double tap (useDoubleTapGuard).
  const shownAt = Date.now();
  jest.spyOn(Date, 'now').mockReturnValue(shownAt + 1000);
  return { opener, dialog, isOpen: () => screen.queryByRole('dialog', { name: row.name }) !== null };
};

describe.each(['asToday', 'always'] as const)('the X rule "%s"', (rule) => {
  beforeEach(() => {
    mockCloseRule = rule;
  });

  describe.each(Object.entries(SHEETS))('%s', (_label, row) => {
    it('a tap inside never closes it; a tap outside as before', async () => {
      const { dialog, isOpen } = await open(row);
      fireEvent.click(dialog);
      fireEvent.click(within(dialog).getByRole('heading', { level: 2 }));
      expect(isOpen()).toBe(true);
      await act(async () => void fireEvent.click(dialog.parentElement!));
      expect(isOpen()).toBe(!row.outside);
    });

    it('Escape as before', async () => {
      const { isOpen } = await open(row);
      await act(async () => void fireEvent.keyDown(document, { key: 'Escape' }));
      expect(isOpen()).toBe(!row.escape);
    });

    it("the phone's back as before", async () => {
      const { isOpen } = await open(row);
      await h.userBack();
      expect(isOpen()).toBe(!row.back);
      if (row.back) expect(h.exited).toBe(false);
    });

    it('focus as before', async () => {
      const { opener, dialog } = await open(row);
      expect(row.focus === 'sheet' ? dialog : opener).toHaveFocus();
      if (!row.focusReturns) return;
      await act(async () => void fireEvent.click(dialog.parentElement!));
      expect(opener).toHaveFocus();
    });

    it('the X: only where there was one, unless the owner chooses "always"; it closes and saves nothing', async () => {
      const { dialog, isOpen } = await open(row);
      const x = dialog.querySelector('h2')!.closest('.flex-shrink-0')!.querySelector(':scope > button');
      expect(!!x).toBe(rule === 'always' || !!row.x);
      if (!x) return;
      expect(x).toHaveAccessibleName(row.x ?? 'Close');
      await act(async () => void fireEvent.click(x));
      expect(isOpen()).toBe(false);
      expect(saveGame).not.toHaveBeenCalled();
      expect(onAdjust).not.toHaveBeenCalled();
    });
  });
});

describe('what closing keeps', () => {
  it.each(['back', 'outside', 'X'] as const)('departure: a typed drive time is saved when closed with %s', async (way) => {
    mockCloseRule = 'always';
    const { dialog, isOpen } = await open(SHEETS.departure);
    fireEvent.change(screen.getByLabelText('Drive time'), { target: { value: '36' } });
    if (way === 'back') await h.userBack();
    else fireEvent.click(way === 'X' ? within(dialog).getByRole('button', { name: 'Close' }) : dialog.parentElement!);
    expect(isOpen()).toBe(false);
    expect(onAdjust).toHaveBeenCalledTimes(1);
    expect(onAdjust).toHaveBeenCalledWith({ travelMinutes: 36 });
  });

  it.each(['back', 'outside', 'X'] as const)('attendance: a marked absence is dropped when closed with %s, like Cancel', async (way) => {
    mockCloseRule = 'always';
    const { dialog, isOpen } = await open(SHEETS.attendance);
    fireEvent.click(await screen.findByRole('button', { name: 'Helmi' }));
    if (way === 'back') await h.userBack();
    else fireEvent.click(way === 'X' ? within(dialog).getByRole('button', { name: 'Close' }) : dialog.parentElement!);
    expect(isOpen()).toBe(false);
    expect(saveGame).not.toHaveBeenCalled();
  });

  it.each(['back', 'outside', 'X'] as const)('finish a match: a changed squad is dropped when closed with %s, like Cancel', async (way) => {
    mockCloseRule = 'always';
    const { dialog, isOpen } = await open(SHEETS['finish a match: squad']);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Helmi/ }));
    if (way === 'back') await h.userBack();
    else fireEvent.click(way === 'X' ? within(dialog).getByRole('button', { name: 'Close' }) : dialog.parentElement!);
    expect(isOpen()).toBe(false);
    expect(saveGame).not.toHaveBeenCalled();
    expect(screen.getByTestId('after-record-squad-line')).toHaveTextContent('5 players');
  });
});

describe('while something else owns the way out', () => {
  it('create matches: while they are being created, neither a tap outside nor the X closes it', async () => {
    mockCloseRule = 'always';
    let finish: (v: unknown) => void = () => {};
    submitGames = jest.fn(() => new Promise((resolve) => (finish = resolve)));
    const { dialog, isOpen } = await open(SHEETS['create matches']);
    fireEvent.change(screen.getByLabelText('Your team name'), { target: { value: 'Kotkat' } });
    fireEvent.change(within(dialog).getByLabelText(/Opponent/), { target: { value: 'Haukat' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /^Create/ }));
    await waitFor(() => expect(dialog).toHaveAttribute('aria-busy', 'true'));
    fireEvent.click(dialog.parentElement!);
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeDisabled();
    expect(isOpen()).toBe(true);
    await act(async () => finish({ created: [], failed: [], skipped: [] }));
  });
});
