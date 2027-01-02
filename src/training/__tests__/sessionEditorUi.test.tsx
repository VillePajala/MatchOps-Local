import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { drill, session } from '../../../tests/fixtures/training';
import SessionEditor, { placeSetMenu } from '../SessionEditor';
import { HOLD_MS, HOLD_SLOP_PX, dropIndex, shiftOf } from '../useDragReorder';
import { getStarterDrills } from '../starterDrills';
import { SHEET_CLOSE_BUTTON, sheetShowsClose } from '@/components/BottomSheet';
import { FEATURE_VIDEOS, featureVideoEmbedUrl } from '@/config/featureVideos';
import TrainingHomePanel, { TrainingPanelModal } from '../TrainingHomePanel';
import { HomeRunningPracticeChip, NextTrainingCard, TrainingWeekStrip, slimWhen } from '../TrainingThisWeek';
import { AppRunBackGuard } from '../PracticeHero';
import type { TrainingSchedule, TrainingSession } from '../types';
import type { TFunction } from 'i18next';
import { RunningPracticeChip } from '../PracticeHero';
import { acceptAiConsent, primeAccountModelIdsForTests, resetAiProviderStateForTests, setAiProviderKey } from '@/utils/aiProvider';
import { setLabsEnabled } from '@/utils/labs';
import { __historyBusyForTests } from '@/hooks/useModalHardwareBack';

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
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT }) }));

jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), info: jest.fn() },
}));

const mockShowToast = jest.fn();
const mockDismissToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: mockShowToast, dismissToast: mockDismissToast }) }));

const mockDrills = [drill(), drill({ id: 'drill_2', name: 'Passing square', durationMinutes: 10, isFavorite: true })];
/** The drill library save: resolves the saved drill (the real hook is tested on its own). */
const mockSaveDrill = jest.fn(async (d: unknown) => d);
/** The coach's sports (owner r18): a test turns futsal on to see the Laji choices. */
let mockSports: { main: 'soccer' | 'futsal' } = { main: 'soccer' };
jest.mock('../useDrills', () => ({
  useCoachSports: () => mockSports,
  useDrills: () => ({ drills: mockDrills, isLoading: false, isError: false, save: mockSaveDrill, remove: jest.fn() }),
}));
const mockRoster = ['Aino', 'Bea', 'Cia', 'Dani', 'Eli', 'Fia'].map((name, i) => ({ id: `p${i + 1}`, name }));
jest.mock('@/hooks/useTeamQueries', () => ({
  useTeamsQuery: () => ({ data: [{ id: 'team_1', name: 'PEPO P10' }, { id: 'team_2', name: 'PEPO T11' }] }),
}));
jest.mock('../usePracticeTeams', () => ({ usePracticeTeams: () => [{ id: 'team_1', name: 'PEPO P10' }, { id: 'team_2', name: 'PEPO T11' }] }));
// The whole age group (#2): the master roster. Attendance off by default (#3); levels (#13).
const mockSettings: {
  attendanceEnabled: boolean;
  levels: { id: string; name: string }[];
  playerLevels: Record<string, string>;
  schedule: TrainingSchedule;
} = {
  attendanceEnabled: false,
  levels: [],
  playerLevels: {},
  schedule: { slots: [], daysOff: [] },
};
const mockUpdateSettings = jest.fn().mockResolvedValue(true);
jest.mock('../useTrainingSettings', () => ({
  useTrainingRoster: () => mockRoster,
  useTrainingSettings: () => ({ ...mockSettings, update: mockUpdateSettings }),
}));
// The calendar's games (the shared saved-games query); tested in trainingCalendarUi.test.tsx.
jest.mock('../useCalendarGames', () => ({ useCalendarGames: () => [] }));
jest.mock('@/hooks/usePersonnel', () => ({ usePersonnel: () => ({ data: [{ id: 'c1', name: 'Ville', role: 'head_coach' }, { id: 'c2', name: 'Sanna', role: 'assistant_coach' }] }) }));
jest.mock('@/hooks/useWakeLock', () => ({ useWakeLock: () => ({ syncWakeLock: jest.fn().mockResolvedValue(undefined) }) }));
jest.mock('@/hooks/useKnownVenues', () => ({ useKnownVenues: () => [{ name: 'Kimpinen' }] }));
/** The coach's warm-up plan (the real hook is tested on its own). */
const mockWarmupPlan: { sections: { id: string; title: string; content: string }[] } | undefined = {
  sections: [
    { id: 'w1', title: 'Kokoontuminen', content: 'Päivän ohjelma' },
    { id: 'w2', title: 'Pallotyöskentely', content: '• Parit\n• Maalivahdit' },
  ],
};
jest.mock('@/hooks/useWarmupPlan', () => ({ useWarmupPlan: () => ({ plan: mockWarmupPlan }) }));

/** "Harjoitus kuvasta (AI)": decoding and cropping need a real canvas (photoImage.test.ts); stand-ins here. */
const mockLoadPhoto = jest.fn();
const mockExportCropped = jest.fn();
jest.mock('../photoImage', () => ({
  ...jest.requireActual('../photoImage'),
  loadPhoto: (file: File) => mockLoadPhoto(file),
  exportCroppedPhoto: (photo: unknown, crop: unknown) => mockExportCropped(photo, crop),
}));

let mockSessions: TrainingSession[] = [];
const mockSave = jest.fn();
const mockRemove = jest.fn();
/** Aktiivinen aika's saved measurements: none (the live one stays real, in localStorage). */
jest.mock('../useActiveTime', () => ({
  ...jest.requireActual('../liveActiveTime'),
  useActiveTimeRecords: () => ({ records: [], isLoading: false, save: jest.fn(async (r: unknown) => r) }),
  detachActiveTimeFrom: jest.fn(async () => 0),
}));
jest.mock('../useTrainingSessions', () => ({
  useTrainingSessions: () => ({ sessions: mockSessions, isLoading: false, isError: false, save: mockSave, remove: mockRemove }),
}));

// jsdom has no PointerEvent: without one fireEvent.pointer* drops clientY / pointerId / button.
if (typeof window.PointerEvent === 'undefined') {
  class TestPointerEvent extends MouseEvent {
    pointerId: number;
    pointerType: string;
    isPrimary: boolean;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 1;
      this.pointerType = init.pointerType ?? 'touch';
      this.isPrimary = init.isPrimary ?? true;
    }
  }
  (window as unknown as { PointerEvent: typeof TestPointerEvent }).PointerEvent = TestPointerEvent;
}

const blank = (overrides: Partial<TrainingSession> = {}) => session({ blocks: [], attendance: [], durationMinutes: 60, theme: undefined, ...overrides });

const renderEditor = (s: TrainingSession, isNew = true) => {
  const onSave = jest.fn().mockResolvedValue(true);
  const onDelete = jest.fn().mockResolvedValue(true);
  const onClose = jest.fn();
  render(<SessionEditor session={s} isNew={isNew} onSave={onSave} onDelete={isNew ? undefined : onDelete} onClose={onClose} />);
  return { onSave, onDelete, onClose };
};

/** Saves a session that has no drills: Save, then "Save anyway" in the check (E7). */
const saveEmpty = async () => {
  await act(async () => {
    fireEvent.click(screen.getByTestId('session-save'));
  });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save anyway' }));
  });
};

/** r5: date, time, length, place and "Treeniaika toistuu viikoittain" are in the sheet behind the summary card's pencil. */
const openSettings = () => fireEvent.click(screen.getByTestId('session-settings-open'));
/** r5: the theme field opens from "+ Teema" in the summary card. */
const typeTheme = (value: string) => {
  if (!screen.queryByTestId('session-theme')) fireEvent.click(screen.getByTestId('session-theme-new'));
  fireEvent.change(screen.getByTestId('session-theme'), { target: { value } });
};
/** The ⋯ menu's entries (r25: only "Poista harjoitustapahtuma"). */
const menuItem = (id: string) => {
  fireEvent.click(screen.getByTestId('session-menu'));
  fireEvent.click(screen.getByTestId(id));
};

/** r25: a harjoite is removed from its own edit sheet ("Poista treenistä"). */
const removeFromPractice = async (row: HTMLElement) => {
  fireEvent.click(within(row).getByTestId('block-edit'));
  fireEvent.click(await screen.findByTestId('drill-remove-from-practice'));
};

const blockTypes = () => screen.queryAllByTestId('session-block').map((b) => b.getAttribute('data-block-type'));
const blockNumbers = () => screen.queryAllByTestId('block-number').map((n) => n.textContent);

/**
 * Opens a lazily loaded Treenit surface (the drill library, the theme and photo sheets, the practice
 * card, the session editor, the settings sheet) inside an async act().
 * Its chunk resolves after the click and its first render is heavy in jsdom (the library draws ~45
 * starter-drill pictures: 0.6-1.5 s). Outside act() React renders it time-sliced while findBy's 1 s
 * budget runs, so a slow machine failed the test now and then ("Browse the starter drills"). Inside
 * act() the chunk and the render are flushed before the assertions, however long they take.
 */
const openLazy = async (open: () => void) => {
  await act(async () => {
    open();
  });
};

beforeEach(() => {
  mockSports = { main: 'soccer' };
  jest.clearAllMocks();
  mockSessions = [];
  mockSettings.attendanceEnabled = false;
  mockSettings.levels = [];
  mockSettings.playerLevels = {};
  mockSettings.schedule = { slots: [], daysOff: [] };
  // Treenit opens on Tapahtumat unless a test switches (the choice is kept on this device).
  window.localStorage.removeItem('matchops.training.segment');
});

describe('SessionEditor: the harjoitteet', () => {
  /** U12: a row names its drill's own type; a practice-only harjoite has no kind, a warm-up says so. */
  it("each row's kind is the library drill's type, not a bare \"Drill\"", () => {
    renderEditor(
      blank({
        blocks: [
          { id: 'w', type: 'activity', phase: 'warmup', minutes: 10, drillId: null, title: 'Lämppä', description: 'Kevyt hölkkä' },
          { id: 'r', type: 'activity', phase: 'main', minutes: 15, drillId: 'drill_1', title: 'Rondo 4v1' },
          { id: 'f', type: 'activity', phase: 'main', minutes: 20, drillId: null, title: 'Peli' },
        ],
      }),
    );
    // r5: each row starts with its clock time; a harjoite with no drill reads "… min to fill".
    // The dot is glued to the word after it (a no-break space, verifier S3).
    expect(screen.getAllByTestId('block-kind').map((k) => k.textContent)).toEqual(['17:30 ·\u00a0Warm-up', '17:40 ·\u00a0Rondo', '17:55 ·\u00a020 min to fill']);
  });

  /** owner r3 2026-12-11: a row whose harjoite has no picture shows the no-picture tile (the name is beside it). */
  it('a row with no picture: the no-picture tile with the part\'s glyph, no text on it', () => {
    renderEditor(blank({ blocks: [{ id: 'r', type: 'activity', phase: 'warmup', minutes: 15, drillId: 'drill_1', title: 'Rondo 4v1' }] }));
    const none = within(screen.getByTestId('session-block')).getByTestId('drill-thumb-none');
    expect(none).toHaveAttribute('data-kind', 'warmup');
    expect(within(none).queryByTestId('drill-thumb-none-label')).not.toBeInTheDocument();
  });

  /** r29 O13 (owner: variant C): the harjoite list is a drill card (5 px), its pictures sharp. */
  it('the harjoite list is a drill card and its row pictures are sharp', () => {
    renderEditor(blank({ blocks: [{ id: 'r', type: 'activity', phase: 'main', minutes: 15, drillId: 'drill_1', title: 'Rondo 4v1' }] }));
    expect(screen.getByTestId('session-list')).toHaveClass('drill-card');
    const tile = within(screen.getByTestId('session-block')).getByTestId('drill-thumb-none').closest('.drill-pic');
    expect(tile).not.toBeNull();
    expect(tile!.className).not.toMatch(/\brounded-/);
  });

  /** @critical A2 / #7: add a drill, a part in groups and the warm-up; reorder with buttons; total vs planned. */
  it('adds a drill, a part in groups and a warm-up harjoite; reorders; shows the total against the planned length', async () => {
    const { onSave } = renderEditor(blank());
    expect(screen.getByTestId('session-no-blocks')).toBeInTheDocument();
    // No team choice: a practice is for the whole age group (#2).
    expect(screen.queryByTestId('session-team')).not.toBeInTheDocument();

    // A library drill: "Add a drill" (r38 A23: on "All", also for the first one), one tap on the drill.
    fireEvent.click(screen.getByTestId('add-drill'));
    const picker = screen.getByTestId('drill-picker');
    expect(within(picker).getByTestId('drill-picker-shelf-all')).toHaveAttribute('aria-pressed', 'true');
    // Favourites first.
    expect(within(picker).getAllByTestId('drill-picker-item')[0]).toHaveTextContent('Passing square');
    fireEvent.click(within(picker).getAllByTestId('drill-picker-item')[1]);
    // r38 B1: the picker stays open with "1 added · Done".
    expect(screen.getByTestId('drill-picker-done')).toHaveTextContent('1 added · Done');
    fireEvent.click(screen.getByTestId('drill-picker-done'));
    expect(screen.queryByTestId('drill-picker')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('add-groups'));
    // The warm-up is an ordinary harjoite (#18): a warm-up starter from the picker.
    fireEvent.click(screen.getByTestId('add-drill'));
    expect(within(screen.getByTestId('drill-picker')).getByTestId('drill-picker-shelf-all')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(screen.getByTestId('drill-picker-search'), { target: { value: 'traffic' } });
    fireEvent.click(screen.getAllByTestId('drill-picker-starter')[0]);
    fireEvent.click(screen.getByTestId('drill-picker-done'));
    expect(blockTypes()).toEqual(['activity', 'groups', 'activity']);
    expect(blockNumbers()).toEqual(['2']);

    // 12 (drill) + 15 (A: one harjoite) + 10 (warm-up starter, owner r16) = 37 of 60.
    expect(screen.getByTestId('session-total-minutes')).toHaveTextContent('37 / 60 min');
    expect(screen.getByTestId('session-balance')).toHaveTextContent('23 min free');

    // The warm-up longer: over the planned length.
    const warm = screen.getAllByTestId('session-block')[2];
    for (let i = 0; i < 6; i++) fireEvent.click(within(warm).getByTestId('block-minutes-more'));
    expect(screen.getByTestId('session-balance')).toHaveTextContent(/min over/);

    // Move the warm-up to the top: up twice. The first one's "up" is disabled.
    fireEvent.click(within(screen.getAllByTestId('session-block')[2]).getByTestId('block-up'));
    fireEvent.click(within(screen.getAllByTestId('session-block')[1]).getByTestId('block-up'));
    expect(within(screen.getAllByTestId('session-block')[0]).getByTestId('block-up')).toBeDisabled();
    expect(blockNumbers()).toEqual(['3']);

    // Remove the drill (r25: "Poista treenistä" in its own edit sheet).
    await removeFromPractice(screen.getAllByTestId('session-block')[1]);
    expect(screen.queryByTestId('drill-editor')).not.toBeInTheDocument();
    expect(blockTypes()).toEqual(['activity', 'groups']);

    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    const saved: TrainingSession = onSave.mock.calls[0][0];
    expect(saved.blocks.map((b) => b.type)).toEqual(['activity', 'groups']);
    expect(saved.blocks[0]).toMatchObject({ type: 'activity', phase: 'warmup', drillId: 'starter_traffic_lights' });
    expect(saved.blocks[1]).toMatchObject({ type: 'groups', model: 'same' });
  });

  /** P (owner 2026-12-10): rows reorder by the drag handle; no arrows; the keyboard and screen readers still move them. */
  describe('reorder by the drag handle (P)', () => {
    const three = () =>
      blank({
        blocks: [
          { id: 'a', type: 'activity', phase: 'main', minutes: 10, drillId: null, title: 'Alpha' },
          { id: 'b', type: 'activity', phase: 'main', minutes: 10, drillId: null, title: 'Bravo' },
          { id: 'c', type: 'activity', phase: 'main', minutes: 10, drillId: null, title: 'Charlie' },
        ],
      });
    const titles = () => screen.getAllByTestId('block-name').map((n) => n.textContent);
    /** jsdom has no layout: the rows stand 100 px tall, one under the other. */
    const layRows = () =>
      screen.getAllByTestId('session-block').forEach((li, i) => {
        li.getBoundingClientRect = () => ({ top: i * 100, height: 100, bottom: i * 100 + 100, left: 0, right: 300, width: 300, x: 0, y: i * 100, toJSON: () => ({}) });
      });
    const handle = (i: number) => within(screen.getAllByTestId('session-block')[i]).getByTestId('block-drag');

    it('a drag drops the row where it is let go; the others slide aside meanwhile', async () => {
      const { onSave } = renderEditor(three());
      // No visible arrows: the up / down buttons are for screen readers only.
      expect(within(screen.getAllByTestId('session-block')[1]).getByTestId('block-up')).toHaveClass('sr-only');
      expect(within(screen.getAllByTestId('session-block')[1]).getByTestId('block-up')).toHaveAttribute('tabindex', '-1');
      expect(handle(0)).toHaveAccessibleName('Reorder: Alpha');
      // r24: a finger may scroll the list over the handles (the row lifts only after a hold).
      expect(handle(0).style.touchAction).toBe('pan-y');
      layRows();
      fireEvent.pointerDown(handle(0), { button: 0, pointerType: 'mouse', pointerId: 7, clientY: 50 });
      fireEvent.pointerMove(handle(0), { pointerId: 7, clientY: 210 });
      const rows = screen.getAllByTestId('session-block');
      // Past Bravo's middle, not Charlie's: Alpha follows the finger, Bravo slides up.
      expect(rows[0].style.transform).toBe('translateY(160px)');
      expect(rows[1].style.transform).toBe('translateY(-100px)');
      expect(rows[2].style.transform).toBe('translateY(0px)');
      fireEvent.pointerMove(handle(0), { pointerId: 7, clientY: 900 });
      // Never out of the list.
      expect(rows[0].style.transform).toBe('translateY(200px)');
      fireEvent.pointerUp(handle(0), { pointerId: 7, clientY: 900 });
      expect(titles()).toEqual(['Bravo', 'Charlie', 'Alpha']);
      expect(screen.getAllByTestId('session-block').every((li) => li.style.transform === '')).toBe(true);
      // r38 A27: a drag says what moved, with Kumoa (it puts the order back).
      expect(mockShowToast).toHaveBeenLastCalledWith('Moved: Alpha', 'info', expect.objectContaining({ durationMs: 6000 }));
      act(() => mockShowToast.mock.calls[mockShowToast.mock.calls.length - 1][2].action.onClick());
      expect(titles()).toEqual(['Alpha', 'Bravo', 'Charlie']);
      layRows();
      fireEvent.pointerDown(handle(0), { button: 0, pointerType: 'mouse', pointerId: 8, clientY: 50 });
      fireEvent.pointerMove(handle(0), { pointerId: 8, clientY: 900 });
      fireEvent.pointerUp(handle(0), { pointerId: 8, clientY: 900 });
      expect(titles()).toEqual(['Bravo', 'Charlie', 'Alpha']);
      await act(async () => {
        fireEvent.click(screen.getByTestId('session-save'));
      });
      expect((onSave.mock.calls[0][0] as TrainingSession).blocks.map((b) => b.id)).toEqual(['b', 'c', 'a']);
    });

    /** Owner round 2: a clear grip and "Järjestä vetämällä tästä" once, by the first row's handle. */
    it('the one-time drag hint: by the first handle; the first drag puts it away for good, a tap on it too', () => {
      window.localStorage.removeItem('matchops.training.dragHintSeen');
      renderEditor(three());
      expect(screen.getAllByTestId('block-drag-hint')).toHaveLength(1);
      expect(within(screen.getAllByTestId('session-block')[0]).getByTestId('block-drag-hint')).toHaveTextContent('Drag from here to reorder');
      // The grip: 48 px tall (r5: a slim ⋮⋮ column beside the minutes).
      expect(handle(0).className).toMatch(/\bh-12\b/);
      layRows();
      fireEvent.pointerDown(handle(1), { button: 0, pointerType: 'mouse', pointerId: 9, clientY: 150 });
      fireEvent.pointerUp(handle(1), { pointerId: 9, clientY: 150 });
      expect(screen.queryByTestId('block-drag-hint')).not.toBeInTheDocument();
      expect(window.localStorage.getItem('matchops.training.dragHintSeen')).toBe('1');
      cleanup();
      renderEditor(three());
      expect(screen.queryByTestId('block-drag-hint')).not.toBeInTheDocument();

      // A tap on the hint puts it away too.
      cleanup();
      window.localStorage.removeItem('matchops.training.dragHintSeen');
      renderEditor(three());
      fireEvent.click(screen.getByTestId('block-drag-hint'));
      expect(screen.queryByTestId('block-drag-hint')).not.toBeInTheDocument();
      expect(window.localStorage.getItem('matchops.training.dragHintSeen')).toBe('1');
    });

    it('a cancelled drag, a lost capture or Escape puts the row back (the editor stays open)', () => {
      const { onClose } = renderEditor(three());
      layRows();
      fireEvent.pointerDown(handle(2), { button: 0, pointerType: 'mouse', pointerId: 3, clientY: 250 });
      fireEvent.pointerMove(handle(2), { pointerId: 3, clientY: 20 });
      fireEvent.pointerCancel(handle(2), { pointerId: 3 });
      expect(titles()).toEqual(['Alpha', 'Bravo', 'Charlie']);
      fireEvent.pointerDown(handle(2), { button: 0, pointerType: 'mouse', pointerId: 4, clientY: 250 });
      fireEvent.pointerMove(handle(2), { pointerId: 4, clientY: 20 });
      act(() => {
        fireEvent.keyDown(window, { key: 'Escape' });
      });
      fireEvent.pointerUp(handle(2), { pointerId: 4, clientY: 20 });
      expect(titles()).toEqual(['Alpha', 'Bravo', 'Charlie']);
      // Capture lost without a pointerup (a system gesture): back too.
      fireEvent.pointerDown(handle(2), { button: 0, pointerType: 'mouse', pointerId: 5, clientY: 250 });
      fireEvent.pointerMove(handle(2), { pointerId: 5, clientY: 20 });
      fireEvent(handle(2), new window.PointerEvent('lostpointercapture', { bubbles: true, pointerId: 5 }));
      expect(titles()).toEqual(['Alpha', 'Bravo', 'Charlie']);
      expect(screen.getAllByTestId('session-block').every((li) => li.style.transform === '')).toBe(true);
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByTestId('session-editor')).toBeInTheDocument();
    });

    /**
     * r24 (owner): scrolling the list grabbed a handle and reordered by accident. A finger lifts the
     * row only after a HOLD_MS press without moving; a finger that moves first is a scroll.
     * @critical
     */
    describe('a finger: press and hold (r24)', () => {
      beforeEach(() => jest.useFakeTimers());
      afterEach(() => jest.useRealTimers());

      it('a finger that moves at once scrolls: no row lifts, nothing reorders', () => {
        renderEditor(three());
        layRows();
        fireEvent.pointerDown(handle(0), { button: 0, pointerType: 'touch', pointerId: 11, clientX: 10, clientY: 50 });
        fireEvent.pointerMove(handle(0), { pointerType: 'touch', pointerId: 11, clientX: 10, clientY: 50 + HOLD_SLOP_PX + 2 });
        act(() => {
          jest.advanceTimersByTime(HOLD_MS + 50);
        });
        fireEvent.pointerMove(handle(0), { pointerType: 'touch', pointerId: 11, clientX: 10, clientY: 260 });
        fireEvent.pointerUp(handle(0), { pointerType: 'touch', pointerId: 11, clientX: 10, clientY: 260 });
        expect(screen.getAllByTestId('session-block').every((li) => li.style.transform === '')).toBe(true);
        expect(titles()).toEqual(['Alpha', 'Bravo', 'Charlie']);
      });

      it('a quick tap or a press let go before the hold lifts nothing', () => {
        renderEditor(three());
        layRows();
        fireEvent.pointerDown(handle(1), { button: 0, pointerType: 'touch', pointerId: 12, clientX: 10, clientY: 150 });
        act(() => {
          jest.advanceTimersByTime(HOLD_MS - 20);
        });
        fireEvent.pointerUp(handle(1), { pointerType: 'touch', pointerId: 12, clientX: 10, clientY: 150 });
        act(() => {
          jest.advanceTimersByTime(500);
        });
        expect(screen.getAllByTestId('session-block').every((li) => li.style.position === '')).toBe(true);
        expect(titles()).toEqual(['Alpha', 'Bravo', 'Charlie']);
      });

      it('a hold lifts the row; it then follows the finger and drops; the page does not scroll meanwhile', () => {
        renderEditor(three());
        layRows();
        fireEvent.pointerDown(handle(0), { button: 0, pointerType: 'touch', pointerId: 13, clientX: 10, clientY: 50 });
        // A tremble inside the slop does not cancel the hold.
        fireEvent.pointerMove(handle(0), { pointerType: 'touch', pointerId: 13, clientX: 12, clientY: 53 });
        act(() => {
          jest.advanceTimersByTime(HOLD_MS);
        });
        const rows = screen.getAllByTestId('session-block');
        expect(rows[0].style.position).toBe('relative');
        // The lifted row keeps the page still: a touchmove is cancelled.
        const move = new Event('touchmove', { bubbles: true, cancelable: true });
        window.dispatchEvent(move);
        expect(move.defaultPrevented).toBe(true);
        fireEvent.pointerMove(handle(0), { pointerType: 'touch', pointerId: 13, clientX: 12, clientY: 213 });
        expect(rows[0].style.transform).toBe('translateY(160px)');
        fireEvent.pointerUp(handle(0), { pointerType: 'touch', pointerId: 13, clientX: 12, clientY: 213 });
        expect(titles()).toEqual(['Bravo', 'Alpha', 'Charlie']);
        // After the drop the page scrolls again.
        const after = new Event('touchmove', { bubbles: true, cancelable: true });
        window.dispatchEvent(after);
        expect(after.defaultPrevented).toBe(false);
      });

      it('the browser taking the scroll (pointercancel) before the hold lets the press go', () => {
        renderEditor(three());
        layRows();
        fireEvent.pointerDown(handle(2), { button: 0, pointerType: 'touch', pointerId: 14, clientX: 10, clientY: 250 });
        fireEvent.pointerCancel(handle(2), { pointerType: 'touch', pointerId: 14 });
        act(() => {
          jest.advanceTimersByTime(HOLD_MS + 50);
        });
        expect(screen.getAllByTestId('session-block').every((li) => li.style.position === '')).toBe(true);
      });
    });

    it('the arrow keys on a handle move the row one place; the screen reader buttons still work', () => {
      renderEditor(three());
      fireEvent.keyDown(handle(0), { key: 'ArrowDown' });
      expect(titles()).toEqual(['Bravo', 'Alpha', 'Charlie']);
      fireEvent.keyDown(handle(0), { key: 'ArrowUp' });
      expect(titles()).toEqual(['Bravo', 'Alpha', 'Charlie']);
      fireEvent.click(within(screen.getAllByTestId('session-block')[2]).getByTestId('block-up'));
      expect(titles()).toEqual(['Bravo', 'Charlie', 'Alpha']);
      // One row alone has nothing to reorder: no handle.
      cleanup();
      renderEditor(blank({ blocks: [{ id: 'a', type: 'activity', phase: 'main', minutes: 10, drillId: null, title: 'Alpha' }] }));
      expect(screen.queryByTestId('block-drag')).not.toBeInTheDocument();
    });

    it('dropIndex / shiftOf: the middle of a passed row decides; the rows between slide by the dragged row\'s size', () => {
      const rects = [0, 100, 200, 300].map((top) => ({ top, height: 100 }));
      expect(dropIndex(rects, 0, 60)).toBe(0);
      expect(dropIndex(rects, 0, 100)).toBe(1);
      expect(dropIndex(rects, 0, 300)).toBe(3);
      expect(dropIndex(rects, 3, -160)).toBe(2);
      expect(dropIndex(rects, 3, -200)).toBe(1);
      expect(dropIndex([], 0, 10)).toBe(0);
      expect([0, 1, 2, 3].map((i) => shiftOf(i, 0, 2, 100))).toEqual([0, -100, -100, 0]);
      expect([0, 1, 2, 3].map((i) => shiftOf(i, 3, 1, 100))).toEqual([0, 100, 100, 0]);
    });
  });

  it('place, theme, time and the expected count are saved; blank text is dropped; an old team is kept', async () => {
    const { onSave, onClose } = renderEditor(blank());
    // "+ New" opens the text field, which still completes from the venue book.
    openSettings();
    expect(screen.queryByTestId('session-place')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('session-place-new'));
    expect(document.querySelector('#session-place-venues option[value="Kimpinen"]')).not.toBeNull();
    fireEvent.change(screen.getByTestId('session-place'), { target: { value: 'Kimpinen' } });
    fireEvent.change(screen.getByTestId('session-time'), { target: { value: '17:30' } });
    fireEvent.change(screen.getByTestId('session-expected-count'), { target: { value: '30' } });
    fireEvent.click(screen.getByTestId('session-settings-done'));
    expect(screen.queryByTestId('session-settings')).not.toBeInTheDocument();
    typeTheme('   ');
    await saveEmpty();
    const saved: TrainingSession = onSave.mock.calls[0][0];
    expect(saved).toMatchObject({ location: 'Kimpinen', startTime: '17:30', expectedCount: 30, teamId: 'team_1' });
    expect(saved).not.toHaveProperty('theme');
    expect(onClose).toHaveBeenCalled();
  });

  it('saves a session without a team (#2)', async () => {
    const { teamId: _t, ...teamless } = blank();
    const { onSave } = renderEditor(teamless);
    await saveEmpty();
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('teamId');
  });

  /**
   * Design review E7: saving a session with no drills asks first; "Keep
   * editing" saves nothing, "Save anyway" saves.
   * @edge-case
   */
  it('asks before saving a session with no drills', async () => {
    const { onSave, onClose } = renderEditor(blank());
    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText('Save without drills?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByText('Save without drills?')).not.toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await saveEmpty();
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0].blocks).toEqual([]);
  });

  /**
   * Design review E3: the trash removes a drill at once, and the toast's Undo
   * puts it back where it was.
   * @critical
   */
  it('removing a drill offers Undo, which restores it at its place', async () => {
    const { onSave } = renderEditor(blank());
    for (const i of [0, 1, 2]) {
      fireEvent.click(screen.getByTestId('add-drill'));
      fireEvent.click(within(screen.getByTestId('drill-picker')).getByTestId('drill-picker-shelf-all'));
      fireEvent.click(within(screen.getByTestId('drill-picker')).getAllByTestId('drill-picker-starter')[i]);
    }
    const names = () => screen.getAllByTestId('block-name').map((n) => n.textContent);
    const before = names();
    expect(before).toHaveLength(3);
    // r25: no bins on drill rows (the remove-mode is gone); "Poista treenistä" in the row's edit sheet.
    expect(screen.queryByTestId('block-remove')).not.toBeInTheDocument();
    await removeFromPractice(screen.getAllByTestId('session-block')[1]);
    expect(names()).toEqual([before[0], before[2]]);
    expect(mockShowToast).toHaveBeenCalledWith('Drill removed', 'info', expect.objectContaining({ action: expect.objectContaining({ label: 'Undo' }) }));
    const { action } = mockShowToast.mock.calls[mockShowToast.mock.calls.length - 1][2];
    act(() => action.onClick());
    expect(names()).toEqual(before);
    // A second Undo does not add it twice.
    act(() => action.onClick());
    expect(names()).toEqual(before);
    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    expect(onSave.mock.calls[0][0].blocks).toHaveLength(3);
  });

  /** r25: a break has no edit sheet, so its row carries its own bin; drill rows have none. */
  it('a break is removed from its own row, with "Break removed" and Undo', () => {
    const blocks = [
      { id: 'd', type: 'activity' as const, phase: 'main' as const, minutes: 20, drillId: null, title: 'Harjoite' },
      { id: 'b', type: 'activity' as const, phase: 'break' as const, minutes: 5, drillId: null, title: 'Tauko' },
    ];
    renderEditor(blank({ blocks }), false);
    const rows = screen.getAllByTestId('session-block');
    expect(within(rows[0]).queryByTestId('block-remove')).not.toBeInTheDocument();
    fireEvent.click(within(rows[1]).getByTestId('block-remove'));
    expect(screen.getAllByTestId('session-block')).toHaveLength(1);
    expect(mockShowToast).toHaveBeenCalledWith('Break removed', 'info', expect.objectContaining({ action: expect.objectContaining({ label: 'Undo' }) }));
  });

  const row = (id: string, minutes: number, extra: Record<string, unknown> = {}) => ({
    id,
    type: 'activity' as const,
    phase: 'main' as const,
    minutes,
    drillId: null,
    title: id,
    ...extra,
  });
  const lastToastAction = () => mockShowToast.mock.calls[mockShowToast.mock.calls.length - 1][2].action;

  /**
   * T28 "D" (owner 2026-12-19): a long press (500 ms) on a row's picture or name starts ONE selection
   * with that row ticked (vibration when the device has it); the click that ends the press is swallowed.
   * @critical
   */
  describe('the selection (T28 "D")', () => {
    let vibrate: jest.Mock;
    beforeEach(() => {
      jest.useFakeTimers();
      vibrate = jest.fn();
      Object.defineProperty(window.navigator, 'vibrate', { value: vibrate, configurable: true });
    });
    afterEach(() => {
      jest.useRealTimers();
    });
    const pt = (y = 40) => ({ clientX: 60, clientY: y, button: 0 });
    /** A real press: down, hold, up, then the click the browser sends after a pointer tap (detail 1). */
    const press = (el: HTMLElement, { hold = 500, moveTo }: { hold?: number; moveTo?: number } = {}) => {
      fireEvent.pointerDown(el, pt());
      if (moveTo !== undefined) fireEvent.pointerMove(el, pt(moveTo));
      act(() => {
        jest.advanceTimersByTime(hold);
      });
      fireEvent.pointerUp(el, pt(moveTo));
      fireEvent.click(el, { detail: 1 });
    };
    const rowEl = (i: number) => screen.getAllByTestId('session-block')[i];
    const names = () => screen.getAllByTestId('block-name').map((n) => n.textContent);
    const ticked = () => screen.queryAllByTestId('rasti-pick').map((b) => b.getAttribute('aria-pressed') === 'true');
    const mark = () => screen.getByTestId('selection-rasti');
    const plain = () => [row('A', 8), row('B', 12), { ...row('Tauko', 5), phase: 'break' as const }, row('C', 15)];

    it('a long press ticks the pressed row; the click after it is swallowed; share, ⋯ and Save step aside', () => {
      renderEditor(blank({ blocks: plain() }), false);
      expect(screen.getByTestId('session-share')).toBeInTheDocument();
      press(within(rowEl(1)).getByTestId('block-edit'));
      expect(vibrate).toHaveBeenCalledWith(15);
      // Ticked, not unticked again by the press's own click, and the drill editor did not open.
      expect(ticked()).toEqual([false, true, false, false]);
      expect(screen.queryByTestId('drill-editor')).not.toBeInTheDocument();
      expect(screen.getByTestId('selection-count')).toHaveTextContent('1 selected');
      // T36: "✕ 1 selected" sits in the time card's link row (the same grid cell as the faded links),
      // and the bottom bar is one row of actions with the Save bar's 56 px buttons.
      expect(within(screen.getByTestId('session-list-row')).getByTestId('selection-count')).toBeInTheDocument();
      expect(within(screen.getByTestId('session-list-row')).getByTestId('selection-end')).toBeInTheDocument();
      const bar = screen.getByTestId('selection-bar');
      expect(within(bar).queryByTestId('selection-count')).not.toBeInTheDocument();
      expect(within(bar).getByTestId('selection-delete').className).toContain('min-h-14');
      expect(within(bar).getByTestId('selection-rasti').className).toContain('min-h-14');
      // T31: share, ⋯ and the list links step aside but keep their room (faded, out of reach), so
      // nothing above the list changes height; Save gives way to the selection bar.
      for (const id of ['session-actions', 'session-list-actions']) {
        const el = screen.getByTestId(id);
        expect(el.className).toContain('opacity-0');
        expect(el).toHaveAttribute('aria-hidden', 'true');
        expect(el).toHaveAttribute('inert');
      }
      expect(screen.queryByRole('button', { name: 'Share' })).not.toBeInTheDocument();
      expect(screen.queryByTestId('session-save')).not.toBeInTheDocument();
      // The steppers and handles keep their room but are out of sight and reach (T31: faded, not removed).
      for (const id of ['block-controls', 'block-handle']) {
        for (const c of screen.getAllByTestId(id)) {
          expect(c.className).toContain('opacity-0');
          expect(c).toHaveAttribute('aria-hidden', 'true');
          expect(c).toHaveAttribute('inert');
        }
      }
      expect(screen.getAllByTestId('block-drag')).toHaveLength(4);
      // T31: the content slides right by the circle's room with a transform (no reflow), and the
      // slide and the fades switch off with reduced motion.
      for (const c of screen.getAllByTestId('block-content')) {
        expect(c.className).toContain('translate-x-[34px]');
        expect(c.className).toContain('transition-transform');
        expect(c.className).toContain('motion-reduce:transition-none');
      }
      expect(screen.getAllByTestId('block-handle')[0].className).toContain('motion-reduce:transition-none');
      // The 22 px circle; the row is the target.
      expect(screen.getAllByTestId('rasti-pick-circle')[0].className).toContain('h-[22px]');
      // A break is pressable too (it can be removed), and a tap now toggles rows.
      fireEvent.click(screen.getAllByTestId('rasti-pick')[2], { detail: 1 });
      expect(ticked()).toEqual([false, true, true, false]);
    });

    it('a tap opens the row; a short press, a scroll, the handle, the stepper and the bin never start it', () => {
      renderEditor(blank({ blocks: plain() }), false);
      // Too short: an ordinary tap, which opens the drill.
      press(within(rowEl(0)).getByTestId('block-edit'), { hold: 450 });
      expect(screen.queryByTestId('selection-bar')).not.toBeInTheDocument();
      expect(screen.getByTestId('drill-editor')).toBeInTheDocument();
      fireEvent.click(within(screen.getByTestId('drill-editor')).getByTestId('drill-editor-cancel'));
      // A finger that moves over 10 px is scrolling.
      fireEvent.pointerDown(within(rowEl(0)).getByTestId('block-edit'), pt(40));
      fireEvent.pointerMove(within(rowEl(0)).getByTestId('block-edit'), pt(51));
      act(() => {
        jest.advanceTimersByTime(800);
      });
      fireEvent.pointerCancel(within(rowEl(0)).getByTestId('block-edit'));
      expect(screen.queryByTestId('selection-bar')).not.toBeInTheDocument();
      // 10 px or less is still a press.
      // The handle has its own hold (a drag, its own 10 ms buzz); neither it nor the stepper starts the selection.
      for (const id of ['block-minutes-more', 'block-drag']) {
        fireEvent.pointerDown(within(rowEl(1)).getByTestId(id), pt());
        act(() => {
          jest.advanceTimersByTime(800);
        });
        fireEvent.pointerUp(within(rowEl(1)).getByTestId(id), pt());
      }
      fireEvent.pointerDown(within(rowEl(2)).getByTestId('block-remove'), pt());
      act(() => {
        jest.advanceTimersByTime(800);
      });
      fireEvent.pointerUp(within(rowEl(2)).getByTestId('block-remove'), pt());
      expect(screen.queryByTestId('selection-bar')).not.toBeInTheDocument();
      expect(vibrate).not.toHaveBeenCalledWith(15);
      press(within(rowEl(3)).getByTestId('block-edit'), { moveTo: 50 });
      expect(ticked()).toEqual([false, false, false, true]);
    });

    it('a press that never got its click does not eat a later tap or a keyboard Enter (the leftover flag)', () => {
      renderEditor(blank({ blocks: plain() }), false);
      // Android's own long-press gesture: the pointer is cancelled and no click follows.
      const edit = within(rowEl(0)).getByTestId('block-edit');
      fireEvent.pointerDown(edit, pt());
      act(() => {
        jest.advanceTimersByTime(500);
      });
      fireEvent.pointerCancel(edit, pt());
      expect(ticked()).toEqual([true, false, false, false]);
      // A keyboard Enter (a click with no pointer, detail 0) on another row ticks it at once.
      fireEvent.click(screen.getAllByTestId('rasti-pick')[1], { detail: 0 });
      expect(ticked()).toEqual([true, true, false, false]);
      // A tap well after the lift is a new tap.
      fireEvent.pointerDown(edit, pt());
      act(() => {
        jest.advanceTimersByTime(100);
      });
      fireEvent.pointerUp(edit, pt());
      act(() => {
        jest.advanceTimersByTime(1000);
      });
      fireEvent.click(screen.getAllByTestId('rasti-pick')[3], { detail: 1 });
      expect(ticked()).toEqual([true, true, false, true]);
    });

    it('"Valitse" starts the same mode with nothing ticked; the last untick, ✕, Escape and back end it', () => {
      renderEditor(blank({ blocks: plain() }), false);
      // The live regions are mounted (empty) before the mode starts, so the first count is read out.
      expect(screen.getByTestId('selection-live-count')).toBeEmptyDOMElement();
      expect(screen.getByTestId('selection-live-reason')).toBeEmptyDOMElement();
      const actions = screen.getByTestId('session-list-actions');
      expect(within(actions).getByTestId('session-split')).toHaveTextContent('Split evenly');
      const start = within(actions).getByTestId('session-select');
      expect(start).toHaveTextContent('Select');
      expect(start).toHaveAccessibleName('Select drills to remove or make stations');
      fireEvent.click(start);
      expect(ticked()).toEqual([false, false, false, false]);
      expect(screen.getByTestId('selection-count')).toHaveTextContent('0 selected');
      expect(screen.getByTestId('selection-live-count')).toHaveTextContent('0 selected');
      expect(screen.getByTestId('selection-reason')).toHaveTextContent('Press the drills you want to select.');
      expect(screen.getByTestId('selection-delete')).toBeDisabled();
      fireEvent.click(screen.getAllByTestId('rasti-pick')[0], { detail: 1 });
      expect(screen.getByTestId('selection-live-count')).toHaveTextContent('1 selected');
      expect(screen.getByTestId('selection-live-reason')).toHaveTextContent('Stations need at least 2.');
      // Unticking the last row ends the mode.
      fireEvent.click(screen.getAllByTestId('rasti-pick')[0], { detail: 1 });
      expect(screen.queryByTestId('selection-bar')).not.toBeInTheDocument();
      expect(screen.getByTestId('selection-live-count')).toBeEmptyDOMElement();
      expect(screen.getByTestId('session-save')).toBeInTheDocument();
      // ✕
      fireEvent.click(screen.getByTestId('session-select'));
      fireEvent.click(screen.getByTestId('selection-end'));
      expect(screen.queryByTestId('selection-bar')).not.toBeInTheDocument();
      // Escape ends the mode, not the editor.
      fireEvent.click(screen.getByTestId('session-select'));
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByTestId('selection-bar')).not.toBeInTheDocument();
      expect(screen.getByTestId('session-editor')).toBeInTheDocument();
    });

    it('Rasteiksi needs 2-6 drills and no break or empty row; otherwise it is off and says why', () => {
      const blocks = [...plain(), row('', 10, { title: '' }), ...['d', 'e', 'f', 'g'].map((id) => row(id, 5))];
      renderEditor(blank({ blocks }), false);
      fireEvent.click(screen.getByTestId('session-select'));
      const pick = (i: number) => fireEvent.click(screen.getAllByTestId('rasti-pick')[i], { detail: 1 });
      const off = (reason: string) => {
        expect(mark()).toHaveAttribute('aria-disabled', 'true');
        expect(mark()).toHaveAttribute('aria-describedby', 'session-select-reason');
        expect(screen.getByTestId('selection-reason')).toHaveTextContent(reason);
        expect(screen.getByTestId('selection-reason')).toHaveAttribute('id', 'session-select-reason');
      };
      pick(0);
      off('Stations need at least 2.');
      // T36: no standing hint line - pressing it while off says why in a short note and changes nothing.
      expect(screen.getByTestId('selection-reason')).toHaveClass('sr-only');
      mockShowToast.mockClear();
      fireEvent.click(mark());
      expect(mockShowToast.mock.calls.map((c) => c.slice(0, 2))).toEqual([['Stations need at least 2.', 'info']]);
      expect(screen.getByTestId('selection-bar')).toBeInTheDocument();
      expect(screen.queryByTestId('rasti-section')).not.toBeInTheDocument();
      pick(1);
      expect(mark()).toHaveAttribute('aria-disabled', 'false');
      expect(mark()).not.toHaveAttribute('aria-describedby');
      expect(screen.queryByTestId('selection-reason')).not.toBeInTheDocument();
      pick(2);
      off("A break can't be a station.");
      pick(2);
      pick(4);
      off("An empty row can't be a station.");
      pick(4);
      for (const i of [3, 5, 6, 7, 8]) pick(i);
      expect(screen.getByTestId('selection-count')).toHaveTextContent('7 selected');
      off('6 stations at most.');
      // Poista still works for any number.
      expect(screen.getByTestId('selection-delete')).toBeEnabled();
    });

    /** r35 rules 4-6 through the new bar: one set at the topmost pick with its minutes; Kumoa puts the plan back. */
    it('Rasteiksi makes one set at the topmost pick; Kumoa puts the plan back; a saved plan keeps the marks', async () => {
      const { onSave } = renderEditor(blank({ blocks: plain() }), false);
      press(within(rowEl(0)).getByTestId('block-edit'));
      fireEvent.click(screen.getAllByTestId('rasti-pick')[3], { detail: 1 });
      fireEvent.click(mark());
      expect(screen.getByTestId('rasti-section-title')).toHaveTextContent('Stations');
      // r38 A16: the set lasts as long as the drills it replaced (8 + 15 = 23 -> 2 × 12); the toast says so.
      expect(screen.getByTestId('rasti-minutes')).toHaveValue('12');
      expect(screen.getByTestId('rasti-rounds-prefix')).toHaveTextContent('2 ×');
      expect(names()).toEqual(['A', 'C', 'B', 'Tauko']);
      expect(screen.queryByTestId('selection-bar')).not.toBeInTheDocument();
      expect(mockShowToast).toHaveBeenLastCalledWith('Stations: 2 × 12 min. Length changed by +1 min.', 'info', expect.objectContaining({ durationMs: 6000 }));
      act(() => lastToastAction().onClick());
      expect(screen.queryByTestId('rasti-section')).not.toBeInTheDocument();
      expect(names()).toEqual(['A', 'B', 'Tauko', 'C']);
      fireEvent.click(screen.getByTestId('session-select'));
      fireEvent.click(screen.getAllByTestId('rasti-pick')[0], { detail: 1 });
      fireEvent.click(screen.getAllByTestId('rasti-pick')[1], { detail: 1 });
      fireEvent.click(mark());
      await act(async () => {
        fireEvent.click(screen.getByTestId('session-save'));
      });
      const saved = onSave.mock.calls[0][0] as TrainingSession;
      expect(saved.blocks.map((b) => (b.type === 'activity' ? b.rasti?.groups ?? null : null))).toEqual([2, 2, null, null]);
    });

    /** Verifier (r35): a marking that takes an earlier set apart says so; Kumoa brings it back. */
    it('picking rows of an existing set uses the merge rule and says the earlier set was taken apart', () => {
      const set = { rasti: { section: 'old', groups: 3 } };
      renderEditor(blank({ blocks: [row('A', 8, set), row('B', 8, set), row('C', 8, set), row('D', 8), row('E', 8)] }), false);
      fireEvent.click(screen.getByTestId('session-select'));
      for (const i of [1, 2, 3]) fireEvent.click(screen.getAllByTestId('rasti-pick')[i], { detail: 1 });
      fireEvent.click(mark());
      expect(mockShowToast).toHaveBeenLastCalledWith('Stations: 3 × 8 min. The earlier stations were taken apart.', 'info', expect.anything());
      act(() => lastToastAction().onClick());
      expect(screen.getAllByTestId('rasti-section')).toHaveLength(1);
      expect(screen.getAllByTestId('session-block')).toHaveLength(5);
      expect(screen.getByTestId('rasti-minutes')).toHaveValue('8');
    });

    it('Poista removes the ticked rows with "Removed: <name>" and Kumoa; after a later edit Kumoa puts them back in place', () => {
      renderEditor(blank({ blocks: plain() }), false);
      press(within(rowEl(1)).getByTestId('block-edit'));
      fireEvent.click(screen.getByTestId('selection-delete'));
      expect(names()).toEqual(['A', 'Tauko', 'C']);
      expect(screen.queryByTestId('selection-bar')).not.toBeInTheDocument();
      expect(mockShowToast).toHaveBeenLastCalledWith('Removed: B', 'info', expect.objectContaining({ durationMs: 6000 }));
      const undoB = lastToastAction();
      // A later edit (the first row's minutes): Kumoa keeps it and puts B back after A.
      fireEvent.click(screen.getAllByTestId('block-minutes-more')[0]);
      act(() => undoB.onClick());
      expect(names()).toEqual(['A', 'B', 'Tauko', 'C']);
      expect(screen.getAllByTestId('block-minutes')[0]).toHaveValue('13');
      // Twice is not two rows.
      act(() => undoB.onClick());
      expect(names()).toEqual(['A', 'B', 'Tauko', 'C']);
      // Two names, then more.
      fireEvent.click(screen.getByTestId('session-select'));
      fireEvent.click(screen.getAllByTestId('rasti-pick')[0], { detail: 1 });
      fireEvent.click(screen.getAllByTestId('rasti-pick')[2], { detail: 1 });
      fireEvent.click(screen.getByTestId('selection-delete'));
      expect(mockShowToast).toHaveBeenLastCalledWith('Removed: A and Tauko', 'info', expect.anything());
      // Nothing changed since: Kumoa is the plan as it was.
      act(() => lastToastAction().onClick());
      expect(names()).toEqual(['A', 'B', 'Tauko', 'C']);
      fireEvent.click(screen.getByTestId('session-select'));
      for (const i of [0, 1, 3]) fireEvent.click(screen.getAllByTestId('rasti-pick')[i], { detail: 1 });
      fireEvent.click(screen.getByTestId('selection-delete'));
      expect(mockShowToast).toHaveBeenLastCalledWith('Removed: A and 2 more', 'info', expect.anything());
      expect(names()).toEqual(['Tauko']);
    });

    it('two removals with the same name each keep their own Kumoa', () => {
      renderEditor(blank({ blocks: [row('Pelit', 10, { id: 'p1' }), row('X', 10), row('Pelit', 10, { id: 'p2' })] }), false);
      press(within(rowEl(0)).getByTestId('block-edit'));
      fireEvent.click(screen.getByTestId('selection-delete'));
      const first = lastToastAction();
      press(within(rowEl(1)).getByTestId('block-edit'));
      fireEvent.click(screen.getByTestId('selection-delete'));
      expect(mockShowToast.mock.calls.slice(-2).map((c) => c[0])).toEqual(['Removed: Pelit', 'Removed: Pelit']);
      expect(names()).toEqual(['X']);
      // The second toast replaces the first in the ToastProvider; its Kumoa brings back the second row.
      act(() => lastToastAction().onClick());
      expect(screen.getAllByTestId('session-block').map((r) => r.getAttribute('data-block-id'))).toEqual(['X', 'p2']);
      act(() => first.onClick());
      expect(screen.getAllByTestId('session-block').map((r) => r.getAttribute('data-block-id'))).toEqual(['p1', 'X', 'p2']);
    });

    /**
     * T29 "H2": the set header is one line - "▦ Rastit 17:40–18:10 [− 10 +] min ⋯" - with "Pura rastit" behind ⋯
     * (Kumoa). r35 rule 8: ONE "min / kierros" stepper (minimum 1); rule 9f: a removal that ends a set comes back whole.
     * @critical
     */
    it('the set header: the stepper, ⋯ → Pura rastit with Kumoa; a removal that ended a set comes back whole', () => {
      const set = { rasti: { section: 's1', groups: 2 } };
      renderEditor(blank({ startTime: '17:30', blocks: [row('A', 8, set), row('B', 8, set), row('G', 20)] }), false);
      const head = screen.getByTestId('rasti-section');
      expect(screen.getByTestId('rasti-section-title')).toHaveTextContent('Stations');
      expect(within(head).getByTestId('rasti-section-times')).toHaveTextContent('17:30–17:46');
      expect(head).not.toHaveTextContent('groups rotate');
      expect(screen.getAllByTestId('block-minutes')).toHaveLength(1); // only G's
      // r38 D8: one press is one minute per round.
      fireEvent.click(screen.getByTestId('rasti-minutes-more'));
      expect(screen.getByTestId('rasti-minutes')).toHaveValue('9');
      for (let i = 0; i < 8; i++) fireEvent.click(screen.getByTestId('rasti-minutes-less'));
      expect(screen.getByTestId('rasti-minutes')).toHaveValue('1');
      expect(screen.getByTestId('rasti-minutes-less')).toBeDisabled();

      // Each set's ⋯ has its own name; Pura rastit is behind it, with Kumoa.
      const more = screen.getByTestId('rasti-set-menu');
      expect(more).toHaveAccessibleName('Stations 17:30–17:32: more');
      expect(screen.queryByTestId('rasti-unmark')).not.toBeInTheDocument();
      fireEvent.click(more);
      expect(more).toHaveAttribute('aria-expanded', 'true');
      fireEvent.click(screen.getByTestId('rasti-unmark'));
      expect(screen.queryByTestId('rasti-section')).not.toBeInTheDocument();
      expect(mockShowToast).toHaveBeenLastCalledWith('Stations unmarked.', 'info', expect.objectContaining({ durationMs: 6000 }));
      const undoUnmark = lastToastAction();
      // A later edit: Kumoa marks the rows again and keeps the edit.
      fireEvent.click(screen.getAllByTestId('block-minutes-more')[2]);
      act(() => undoUnmark.onClick());
      expect(screen.getByTestId('rasti-section')).toBeInTheDocument();
      expect(screen.getAllByTestId('block-minutes')[0]).toHaveValue('25');

      // In the selection the header shows the minutes as text; the stepper and ⋯ keep their room
      // (T31: the header's height never changes) but are faded and out of reach.
      press(within(rowEl(0)).getByTestId('block-edit'));
      const controls = screen.getByTestId('rasti-section-controls');
      expect(controls.className).toContain('opacity-0');
      expect(controls).toHaveAttribute('aria-hidden', 'true');
      expect(controls).toHaveAttribute('inert');
      expect(within(controls).getByTestId('rasti-minutes')).toBeInTheDocument();
      expect(within(controls).getByTestId('rasti-set-menu')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /: more$/ })).not.toBeInTheDocument();
      expect(screen.getByTestId('rasti-section-minutes')).toHaveTextContent('1 min / round');
      fireEvent.click(screen.getByTestId('selection-delete'));
      expect(screen.queryByTestId('rasti-section')).not.toBeInTheDocument();
      expect(mockShowToast).toHaveBeenLastCalledWith('Removed: A. Stations removed: only one was left.', 'info', expect.anything());
      act(() => lastToastAction().onClick());
      expect(screen.getByTestId('rasti-section')).toBeInTheDocument();
      expect(names()).toEqual(['A', 'B', 'G']);
    });

    it('the rows: a big picture, two title lines always reserved, the caption wraps, the stepper under the name', () => {
      renderEditor(blank({ blocks: [row('A', 8, { drillId: 'drill_1', title: 'Hännänryöstö kahdessa ryhmässä' }), row('B', 8)] }), false);
      const r = rowEl(0);
      expect(r.className).toContain('[--pic:max(84px,min(30cqw,6.5rem))]');
      expect(r.querySelector('[data-drill-picture]')?.className).toContain('w-[var(--pic)]');
      const name = within(r).getByTestId('block-name');
      expect(name.className).toContain('min-h-[2.4em]');
      expect(name.className).toContain('line-clamp-4');
      expect(within(r).getByTestId('block-kind').className).not.toContain('truncate');
      // The stepper sits in the name's column, under it.
      expect(name.parentElement).toContainElement(within(r).getByTestId('block-minutes'));
      expect(within(r).getByTestId('block-edit')).toHaveAccessibleName(/Hännänryöstö kahdessa ryhmässä Edit$/);
    });
  });





  /** r35 rule 9a: ↑ on the row under a set steps over the whole set. */
  it('a row moved with ↑ / ↓ never lands inside a set', () => {
    const set = { rasti: { section: 's1', groups: 2 } };
    renderEditor(blank({ blocks: [row('A', 8, set), row('B', 8, set), row('G', 20)] }), false);
    fireEvent.click(screen.getAllByTestId('block-up')[2]);
    expect(screen.getAllByTestId('block-name').map((n) => n.textContent)).toEqual(['G', 'A', 'B']);
    expect(screen.getByTestId('rasti-section')).toBeInTheDocument();
  });

  /** r35 rule 10: the steppers' floor is 1 min; a stored 0 shows in amber until changed. */
  it('the minutes floor is 1; a stored 0 is amber', () => {
    renderEditor(blank({ blocks: [row('A', 5), row('Z', 0)] }), false);
    const [a, z] = screen.getAllByTestId('block-minutes');
    fireEvent.click(screen.getAllByTestId('block-minutes-less')[0]);
    expect(a).toHaveValue('1');
    expect(z.className).toContain('text-action');
    expect(a.className).not.toContain('text-action');
  });



  /** Fix A + E (r5 mockup 3a): a "<" back arrow before the title. r25: the ⋯ menu keeps only the rare "delete". */
  it('has a back arrow before the title, and a ⋯ menu with only the delete, which explains itself', () => {
    const blocks = [10, 15].map((m, i) => ({ id: `a${i}`, type: 'activity' as const, phase: 'main' as const, minutes: m, drillId: null, title: `Harjoite ${i + 1}` }));
    const { onClose } = renderEditor(blank({ durationMinutes: 60, blocks }), false);
    const back = screen.getByTestId('session-cancel');
    expect(back).toHaveAccessibleName('Back');
    expect(back).toBeVisible();
    fireEvent.click(screen.getByTestId('session-menu'));
    const list = screen.getByTestId('session-menu-list');
    expect(within(list).getAllByRole('menuitem').map((m) => m.getAttribute('data-testid'))).toEqual(['session-delete']);
    expect(within(list).getByTestId('session-delete')).toHaveTextContent('Asks you first');
    // Nothing happens until an entry is chosen.
    expect(onClose).not.toHaveBeenCalled();
  });

  it('asks before throwing away changes; deletes an existing session after asking', async () => {
    const { onClose, onDelete } = renderEditor(blank(), false);
    fireEvent.click(screen.getByTestId('add-groups'));
    fireEvent.click(screen.getByTestId('session-cancel'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

    menuItem('session-delete');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    });
    expect(onDelete).toHaveBeenCalledWith('ts_1');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});

describe('SessionEditor: the warm-up and starter drills', () => {
  /**
   * #18: no "Warm-up" button (it copied the match warm-up plan as text only);
   * (r38 A23: the picker no longer opens on the warm-up shelf; a first-time coach took it for all drills.)
   * @critical
   */
  it('the picker opens on all shelves, also for an empty practice (r38 A23); it stays open to add several (r38 B1)', () => {
    renderEditor(blank());
    expect(screen.queryByTestId('add-warmup')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('add-drill'));
    const picker = screen.getByTestId('drill-picker');
    expect(within(picker).getByTestId('drill-picker-shelf-all')).toHaveAttribute('aria-pressed', 'true');
    expect(within(picker).getByTestId('drill-picker-shelf-warmup')).toHaveAttribute('aria-pressed', 'false');
    const starters = within(picker).getAllByTestId('drill-picker-starter');
    expect(starters.length).toBeGreaterThan(1);
    expect(screen.queryByTestId('drill-picker-done')).not.toBeInTheDocument();
    fireEvent.click(starters[0]);
    fireEvent.click(starters[1]);
    expect(blockTypes()).toEqual(['activity', 'activity']);
    expect(starters[0]).toHaveAttribute('aria-pressed', 'true');
    expect(within(starters[0]).getByTestId('drill-picker-added')).toHaveTextContent('Added');
    expect(screen.getByTestId('drill-picker-done')).toHaveTextContent('2 added · Done');
    // A second tap takes it out again.
    fireEvent.click(starters[0]);
    expect(blockTypes()).toEqual(['activity']);
    expect(starters[0]).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('drill-picker-done')).toHaveTextContent('1 added · Done');
    fireEvent.click(screen.getByTestId('drill-picker-done'));
    expect(screen.queryByTestId('drill-picker')).not.toBeInTheDocument();
    expect(blockTypes()).toEqual(['activity']);
  });

  /** A6c: a starter drill can go straight into a session (the harjoite keeps a copy). */
  it('the drill picker offers the MatchOps starter drills next to your own, by category', async () => {
    const { onSave } = renderEditor(blank());
    fireEvent.click(screen.getByTestId('add-drill'));
    const picker = screen.getByTestId('drill-picker');
    fireEvent.click(within(picker).getByTestId('drill-picker-shelf-all'));
    expect(within(picker).getAllByTestId('drill-picker-item')).toHaveLength(2);
    expect(within(picker).getByRole('heading', { name: 'Warm-up & ball routines' })).toBeInTheDocument();
    expect(within(picker).getAllByTestId('drill-picker-starter').length).toBeGreaterThan(2);
    fireEvent.change(within(picker).getByTestId('drill-picker-search'), { target: { value: 'traffic' } });
    expect(within(picker).queryAllByTestId('drill-picker-item')).toHaveLength(0);
    const starters = within(picker).getAllByTestId('drill-picker-starter');
    expect(starters).toHaveLength(1);
    expect(starters[0]).toHaveTextContent('Traffic lights');
    fireEvent.click(starters[0]);

    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    const saved = onSave.mock.calls[0][0] as TrainingSession;
    expect(saved.blocks[0]).toMatchObject({ type: 'activity', phase: 'warmup', drillId: 'starter_traffic_lights', title: 'Traffic lights', minutes: 10 });
    expect(saved.blocks[0].type === 'activity' && saved.blocks[0].diagram?.players.length).toBeGreaterThan(0);
  });
});

/** #16: harjoitteet are designed and edited inside the practice. */
describe('SessionEditor: designing and editing harjoitteet in the practice', () => {
  /** @critical "New drill" opens the drill editor in place; saving adds it to the practice AND the library. */
  it('"New drill" designs a drill in place: saved to the library and added to the practice', async () => {
    const { onSave } = renderEditor(blank());
    fireEvent.click(screen.getByTestId('add-drill'));
    fireEvent.click(screen.getByTestId('drill-picker-new'));
    expect(screen.queryByTestId('drill-picker')).not.toBeInTheDocument();
    fireEvent.change(screen.getByTestId('drill-name'), { target: { value: 'Maalipeli 4v4' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    expect(mockSaveDrill).toHaveBeenCalledTimes(1);
    const libraryDrill = mockSaveDrill.mock.calls[0][0] as { id: string; name: string; source: string };
    expect(libraryDrill).toMatchObject({ name: 'Maalipeli 4v4', source: 'own' });
    expect(screen.queryByTestId('drill-editor')).not.toBeInTheDocument();
    expect(screen.getByTestId('block-name')).toHaveTextContent('Maalipeli 4v4');

    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    expect(onSave.mock.calls[0][0].blocks[0]).toMatchObject({ type: 'activity', drillId: libraryDrill.id, title: 'Maalipeli 4v4' });
  });

  /** Owner r19: every coach sees "Laji" on the practice and in the picker (in view); a football coach starts on football. */
  it('a football-only coach: the sport row on the practice and the sport filter in the picker, both on football', () => {
    renderEditor(blank());
    openSettings();
    expect(screen.getByTestId('session-sport-row')).toBeInTheDocument();
    expect(screen.getByTestId('session-sport-soccer')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('session-settings-done'));
    fireEvent.click(screen.getByTestId('add-drill'));
    expect(screen.getByTestId('drill-picker-sport')).toHaveAttribute('role', 'group');
    expect(screen.getByTestId('drill-picker-sport-soccer')).toHaveAttribute('aria-pressed', 'true');
    // Futsal shows the futsal starters (the indoor ones).
    fireEvent.click(screen.getByTestId('drill-picker-sport-futsal'));
    expect(screen.getByTestId('drill-picker-sport-futsal')).toHaveAttribute('aria-pressed', 'true');
  });

  /**
   * Owner r18: a coach whose teams are futsal gets futsal practices - "Laji" starts on futsal, the
   * picker starts on futsal (indoor starters), and a new drill made there is a futsal drill.
   * @critical
   */
  it('a futsal coach: the practice starts on futsal; the picker and a new drill follow; "Laji" changes it', async () => {
    mockSports = { main: 'futsal' };
    // The whole age group (no team): the coach's main sport.
    renderEditor(blank({ teamId: undefined }));
    openSettings();
    expect(screen.getByTestId('session-sport-futsal')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('session-settings-done'));
    fireEvent.click(screen.getByTestId('add-drill'));
    expect(screen.getByTestId('drill-picker-sport-futsal')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('drill-picker-new'));
    fireEvent.change(screen.getByTestId('drill-name'), { target: { value: 'Salipeli' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    expect((mockSaveDrill.mock.calls[0][0] as { gameType: string }).gameType).toBe('futsal');

    // "Laji" to football: the picker follows.
    openSettings();
    fireEvent.click(screen.getByTestId('session-sport-soccer'));
    expect(screen.getByTestId('session-sport-soccer')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('session-settings-done'));
    fireEvent.click(screen.getByTestId('add-drill'));
    expect(screen.getByTestId('drill-picker-sport-soccer')).toHaveAttribute('aria-pressed', 'true');
  });

  const editTo = async (name: string) => {
    fireEvent.click(screen.getByTestId('block-edit'));
    fireEvent.change(screen.getByTestId('drill-name'), { target: { value: name } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
  };

  /** @critical editing asks: update the library / save as a new version / only this practice. */
  it('editing one of your library drills asks where the change goes: "Update the library"', async () => {
    renderEditor(blank({ blocks: [{ id: 'b1', type: 'activity', phase: 'main', minutes: 12, drillId: 'drill_1', title: 'Rondo 4v1' }] }));
    await editTo('Rondo 5v2');
    const dialog = screen.getByTestId('save-choice');
    expect(within(dialog).getAllByRole('button').map((b) => b.getAttribute('data-testid'))).toEqual([
      // The X: this sheet had none before the shared one, so the owner's choice decides (BottomSheet).
      ...(sheetShowsClose(SHEET_CLOSE_BUTTON, true) ? ['save-choice-close'] : []),
      'save-choice-library',
      'save-choice-version',
      'save-choice-only',
      'save-choice-cancel',
    ]);
    await act(async () => {
      fireEvent.click(screen.getByTestId('save-choice-library'));
    });
    expect(mockSaveDrill).toHaveBeenCalledWith(expect.objectContaining({ id: 'drill_1', name: 'Rondo 5v2' }));
    expect(screen.queryByTestId('drill-editor')).not.toBeInTheDocument();
    expect(screen.getByTestId('block-name')).toHaveTextContent('Rondo 5v2');
  });

  it('"Save as a new version": a new drill in the library, the practice points at it', async () => {
    const { onSave } = renderEditor(blank({ blocks: [{ id: 'b1', type: 'activity', phase: 'main', minutes: 12, drillId: 'drill_1', title: 'Rondo 4v1' }] }));
    await editTo('Rondo for the kids');
    await act(async () => {
      fireEvent.click(screen.getByTestId('save-choice-version'));
    });
    const version = mockSaveDrill.mock.calls[0][0] as { id: string; name: string };
    expect(version.id).not.toBe('drill_1');
    expect(version.name).toBe('Rondo for the kids');
    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    expect(onSave.mock.calls[0][0].blocks[0]).toMatchObject({ drillId: version.id, title: 'Rondo for the kids' });
  });

  it('"Only this practice": the library is untouched; cancel keeps the drill editor open', async () => {
    const { onSave } = renderEditor(blank({ blocks: [{ id: 'b1', type: 'activity', phase: 'main', minutes: 12, drillId: 'drill_1', title: 'Rondo 4v1' }] }));
    await editTo('Rondo today');
    await act(async () => {
      fireEvent.click(screen.getByTestId('save-choice-cancel'));
    });
    expect(screen.queryByTestId('save-choice')).not.toBeInTheDocument();
    expect(screen.getByTestId('drill-editor')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('drill-save')).toBeEnabled());
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('save-choice-only'));
    });
    expect(mockSaveDrill).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    expect(onSave.mock.calls[0][0].blocks[0]).toMatchObject({ drillId: 'drill_1', title: 'Rondo today' });
  });

  it('a free harjoite (no library drill) offers "Save to the library" and "Only this practice"', async () => {
    renderEditor(blank({ blocks: [{ id: 'b1', type: 'activity', phase: 'warmup', minutes: 10, drillId: null, description: 'Jog' }] }));
    fireEvent.click(screen.getByTestId('block-edit'));
    expect(screen.getByTestId('drill-description')).toHaveValue('Jog');
    fireEvent.change(screen.getByTestId('drill-name'), { target: { value: 'Lämmittely' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    expect(screen.queryByTestId('save-choice-library')).not.toBeInTheDocument();
    expect(screen.getByTestId('save-choice-version')).toHaveTextContent('Save to the library');
  });
});

describe('SessionEditor: parts in groups (Ryhmissä)', () => {
  /** @critical model B: pistes with their coaches (#10), the rotation, a drill per piste. */
  it('B: sets the pistes, the rotation, a drill and the coaches per piste; shows the rotation', async () => {
    const { onSave } = renderEditor(blank());
    fireEvent.click(screen.getByTestId('add-groups'));
    // New parts start as A: same harjoitteet per group.
    expect(screen.getByTestId('group-model-same')).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByTestId('group-model-rotate'));
    expect(screen.getAllByTestId('station')).toHaveLength(3);

    fireEvent.click(screen.getByTestId('station-count-more'));
    expect(screen.getAllByTestId('station')).toHaveLength(4);
    fireEvent.click(screen.getByTestId('rotation-minutes-less'));
    expect(screen.getByTestId('rotation-minutes')).toHaveValue('7');
    expect(screen.getByTestId('session-total-minutes')).toHaveTextContent('28 / 60 min');

    // Piste 1 from the library, piste 2 as free text, coaches at piste 1.
    fireEvent.click(screen.getAllByTestId('station-pick-drill')[0]);
    fireEvent.click(screen.getAllByTestId('drill-picker-item')[0]);
    expect(screen.getAllByTestId('station')[0]).toHaveTextContent('Passing square');
    fireEvent.change(screen.getAllByTestId('station-title')[0], { target: { value: '1v1' } });
    const coaches1 = within(screen.getAllByTestId('station-coaches')[0]);
    fireEvent.click(coaches1.getByRole('button', { name: 'Ville' }));
    fireEvent.click(coaches1.getByRole('button', { name: 'Sanna' }));
    expect(coaches1.getByRole('button', { name: 'Ville' })).toHaveAttribute('aria-pressed', 'true');
    expect(coaches1.getByRole('button', { name: 'Sanna' })).toHaveAttribute('aria-pressed', 'true');

    // Rotation: group 1 goes 1 -> 2 -> 3 -> 4, group 2 starts at 2.
    const rows = within(screen.getByTestId('rotation-table')).getAllByRole('row');
    expect(within(rows[0]).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Groups', '0–7′', '7–14′', '14–21′', '21–28′']);
    expect(within(rows[1]).getAllByRole('cell').map((c) => c.textContent)).toEqual(['1', '2', '3', '4']);
    expect(within(rows[2]).getAllByRole('cell').map((c) => c.textContent)).toEqual(['2', '3', '4', '1']);

    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    const block = onSave.mock.calls[0][0].blocks[0];
    expect(block).toMatchObject({ type: 'groups', model: 'rotate', rotationMinutes: 7, minutes: 28 });
    expect(block.groups).toHaveLength(4);
    expect(block.drills[0]).toMatchObject({ drillId: 'drill_2', title: 'Passing square', coachIds: ['c1', 'c2'] });
    expect(block.drills[1]).toMatchObject({ drillId: null, title: '1v1', coachIds: [] });
  });

  /** Model A: several harjoitteet in turn, each its own length; the group count is free. */
  it('A: harjoitteet in turn with their own minutes; the group sizing from the expected count', async () => {
    const { onSave } = renderEditor(blank({ expectedCount: 30 }));
    fireEvent.click(screen.getByTestId('add-groups'));
    fireEvent.click(screen.getByTestId('group-count-more'));
    expect(screen.getByTestId('group-sizing')).toHaveTextContent('30 players, 4 groups → 7–8 / group');
    fireEvent.click(screen.getByTestId('part-add-library'));
    fireEvent.click(screen.getAllByTestId('drill-picker-item')[1]);
    expect(screen.getAllByTestId('station')).toHaveLength(2);
    // 15 + 12 (the rondo).
    expect(screen.getByTestId('session-total-minutes')).toHaveTextContent('27 / 60 min');
    // No rotation in A.
    expect(screen.queryByTestId('rotation-table')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    const block = onSave.mock.calls[0][0].blocks[0];
    expect(block).toMatchObject({ model: 'same', minutes: 27 });
    expect(block.drills.map((d: { minutes: number }) => d.minutes)).toEqual([15, 12]);
  });

  it('a second part reuses the groups of the first (named once per practice)', () => {
    renderEditor(blank());
    fireEvent.click(screen.getByTestId('add-groups'));
    fireEvent.click(screen.getByTestId('edit-groups'));
    fireEvent.change(within(screen.getByTestId('groups-editor')).getAllByTestId('group-name')[0], { target: { value: 'Leijonat' } });
    fireEvent.click(screen.getByTestId('groups-done'));
    fireEvent.click(screen.getByTestId('add-groups'));
    const parts = screen.getAllByTestId('session-block');
    expect(within(parts[1]).getAllByTestId('group-summary-item')[0]).toHaveTextContent('Leijonat');
  });

  /** @critical #12 / #10: groups named in advance, coaches per group (A / C), select-and-place from the whole roster. */
  it('names the groups, gives each its coaches and moves a player by tapping', async () => {
    const { onSave } = renderEditor(blank());
    fireEvent.click(screen.getByTestId('add-groups'));
    fireEvent.click(screen.getByTestId('group-count-less'));
    // Attendance off: everyone (six), split evenly.
    expect(screen.getAllByTestId('group-summary-item').map((g) => g.textContent)).toEqual([
      'Group 1 · 3Aino, Cia, Eli',
      'Group 2 · 3Bea, Dani, Fia',
    ]);

    fireEvent.click(screen.getByTestId('edit-groups'));
    const editor = screen.getByTestId('groups-editor');
    expect(within(editor).getByTestId('groups-sizing')).toHaveTextContent('6 players, 2 groups → 3 / group');
    fireEvent.change(within(editor).getAllByTestId('group-name')[0], { target: { value: 'Leijonat' } });
    fireEvent.click(within(within(editor).getAllByTestId('group-coaches')[0]).getByRole('button', { name: 'Sanna' }));
    // Tap Aino, then group 2.
    fireEvent.click(within(editor).getByRole('button', { name: 'Aino' }));
    expect(within(editor).getByTestId('groups-hint')).toHaveTextContent('Tap a group for Aino.');
    fireEvent.click(within(editor).getByRole('button', { name: 'Move Aino to Group 2' }));
    expect(within(within(editor).getAllByTestId('group')[1]).getAllByTestId('group-player').map((p) => p.textContent)).toEqual(['Bea', 'Dani', 'Fia', 'Aino']);
    fireEvent.click(within(editor).getByTestId('groups-done'));
    expect(screen.queryByTestId('groups-editor')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('group-summary-item')[0]).toHaveTextContent('Leijonat · 2Sanna');

    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    const groups = onSave.mock.calls[0][0].blocks[0].groups;
    expect(groups.map((g: { name?: string; playerIds: string[]; coachIds: string[] }) => [g.name, g.playerIds, g.coachIds])).toEqual([
      ['Leijonat', ['p3', 'p5'], ['c2']],
      [undefined, ['p2', 'p4', 'p6', 'p1'], []],
    ]);
    expect(onSave.mock.calls[0][0].blocks[0].grouping).toBe('hand');
  });

  it('with attendance on, players marked away are left out', () => {
    mockSettings.attendanceEnabled = true;
    renderEditor(blank({ attendance: [{ playerId: 'p2', status: 'absent' }] }));
    fireEvent.click(screen.getByTestId('add-groups'));
    fireEvent.click(screen.getByTestId('group-count-less'));
    expect(screen.getAllByTestId('group-summary-item').map((g) => g.textContent)).toEqual([
      'Group 1 · 3Aino, Dani, Fia',
      'Group 2 · 2Cia, Eli',
    ]);
  });

  /** @critical #13: level groups and mixed groups from the training-local levels. */
  it('levels: "By level" makes level groups, "Mixed" spreads the levels; a level variant per harjoite', async () => {
    mockSettings.levels = [
      { id: 'k', name: 'Kilpa' },
      { id: 'h', name: 'Harraste' },
    ];
    mockSettings.playerLevels = { p1: 'k', p2: 'k', p3: 'k', p4: 'h', p5: 'h', p6: 'h' };
    const { onSave } = renderEditor(blank());
    fireEvent.click(screen.getByTestId('add-groups'));
    fireEvent.click(screen.getByTestId('group-count-less'));
    fireEvent.click(screen.getByTestId('edit-groups'));
    const editor = screen.getByTestId('groups-editor');
    fireEvent.click(within(editor).getByTestId('groups-by-level'));
    const players = () => within(editor).getAllByTestId('group').map((g) => within(g).queryAllByTestId('group-player').map((p) => p.textContent));
    expect(players()).toEqual([
      ['AinoKilpa', 'BeaKilpa', 'CiaKilpa'],
      ['DaniHarraste', 'EliHarraste', 'FiaHarraste'],
    ]);
    expect(within(editor).getAllByTestId('group-level').map((x) => (x as HTMLSelectElement).value)).toEqual(['k', 'h']);
    fireEvent.click(within(editor).getByTestId('groups-split'));
    expect(players().map((g) => g.filter((n) => n?.endsWith('Kilpa')).length)).toEqual([2, 1]);
    fireEvent.click(within(editor).getByTestId('groups-by-level'));
    fireEvent.click(within(editor).getByTestId('groups-done'));
    expect(screen.getAllByTestId('group-summary-item')[0]).toHaveTextContent('Group 1 · 3 · Kilpa');

    // A level variant of the harjoite.
    fireEvent.click(screen.getByTestId('level-variants-toggle'));
    fireEvent.change(screen.getAllByTestId('level-variant')[1], { target: { value: 'Smaller area' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    const block = onSave.mock.calls[0][0].blocks[0];
    expect(block.grouping).toBe('level');
    expect(block.groups.map((g: { levelId?: string }) => g.levelId)).toEqual(['k', 'h']);
    expect(block.drills[0].levelVariants).toEqual([{ levelId: 'h', text: 'Smaller area' }]);
  });
});

describe('TrainingHomePanel', () => {
  const t = mockT as unknown as TFunction;

  /**
   * Release review U2: on first open, while there is no practice, a one-time
   * "Näin aloitat" card points at the ready drills and a practice from a theme.
   * @critical
   */
  describe('the first-open card', () => {
    beforeEach(() => window.localStorage.removeItem('matchops.training.introDismissed'));

    it('shows while there is no practice; "Got it" hides it for good (this device)', () => {
      const { unmount } = render(<TrainingHomePanel t={t} locale="fi" />);
      const card = screen.getByTestId('training-intro');
      expect(within(card).getByRole('heading', { name: 'A practice session ready in minutes' })).toBeInTheDocument();
      // The real starter count, not a hard-coded number.
      expect(card).toHaveTextContent(/from \d+ starter drills/);
      fireEvent.click(within(card).getByTestId('training-intro-close'));
      expect(screen.queryByTestId('training-intro')).not.toBeInTheDocument();
      unmount();
      render(<TrainingHomePanel t={t} locale="fi" />);
      expect(screen.queryByTestId('training-intro')).not.toBeInTheDocument();
    });

    /** r5: three steps as a picture and ONE primary button. */
    it('shows three numbered steps and one primary button', () => {
      render(<TrainingHomePanel t={t} locale="fi" />);
      const steps = within(screen.getByTestId('training-intro-steps')).getAllByRole('listitem');
      expect(steps.map((li) => li.textContent)).toEqual([
        expect.stringContaining('Pick a theme'),
        expect.stringContaining('Get the drills'),
        expect.stringContaining('Open it on the pitch'),
      ]);
      const card = screen.getByTestId('training-intro');
      // The X, the step-2 link and the one primary.
      expect(within(card).getAllByRole('button').map((b) => b.getAttribute('data-testid'))).toEqual([
        'training-intro-close',
        'training-intro-starters',
        'training-intro-theme',
      ]);
      // The intro is the empty state: no second "nothing planned" card under it.
      expect(screen.queryByTestId('sessions-empty')).not.toBeInTheDocument();
    });

    it('"Browse the starter drills" switches to Drills, on the starter drills', async () => {
      render(<TrainingHomePanel t={t} locale="fi" />);
      await openLazy(() => fireEvent.click(screen.getByTestId('training-intro-starters')));
      expect(await screen.findByTestId('drill-library')).toBeInTheDocument();
      expect(screen.getByTestId('training-segment-drills')).toHaveAttribute('aria-selected', 'true');
      // r13: one library; the starter drills are shown by its Valmiit view chip (on; a tap lets go).
      expect(screen.getByTestId('drill-view-starter')).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('starter-drills')).toBeInTheDocument();
      expect(screen.queryByTestId('drill-empty')).not.toBeInTheDocument();
      // The card belongs to Tapahtumat; it is still there (not dismissed) when the coach comes back.
      expect(screen.queryByTestId('training-intro')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('training-segment-sessions'));
      expect(screen.getByTestId('training-intro')).toBeInTheDocument();
    });

    it('the X hides it for good', () => {
      const { unmount } = render(<TrainingHomePanel t={t} locale="fi" />);
      fireEvent.click(screen.getByTestId('training-intro-close'));
      expect(screen.queryByTestId('training-intro')).not.toBeInTheDocument();
      expect(window.localStorage.getItem('matchops.training.introDismissed')).toBe('1');
      unmount();
      render(<TrainingHomePanel t={t} locale="fi" />);
      expect(screen.queryByTestId('training-intro')).not.toBeInTheDocument();
    });

    it('its primary is "New session from a theme" (the theme sheet)', async () => {
      render(<TrainingHomePanel t={t} locale="fi" />);
      // r28 O5: its own short label (one line on a phone), not the theme sheet's long title.
      expect(screen.getByTestId('training-intro-theme')).toHaveTextContent(/^Start from a theme$/);
      await openLazy(() => fireEvent.click(screen.getByTestId('training-intro-theme')));
      expect(await screen.findByTestId('theme-practice')).toBeInTheDocument();
    });

    it('never once there is a practice', () => {
      mockSessions = [session({ id: 'one' })];
      render(<TrainingHomePanel t={t} locale="fi" />);
      expect(screen.queryByTestId('training-intro')).not.toBeInTheDocument();
    });
  });

  /**
   * A robot coach lost a half-made practice when the app closed (2027-01-01).
   * Unmounting without Save or Discard stands for the phone ending the app.
   * @critical
   */
  describe('a practice left half-made when the app closed', () => {
    const open = () => render(<TrainingHomePanel t={t} locale="fi" />);
    const startAndLeave = async () => {
      const { unmount } = open();
      fireEvent.click(screen.getByTestId('training-new-session'));
      await openLazy(() => fireEvent.click(screen.getByTestId('training-new-blank')));
      typeTheme('Syötöt');
      unmount();
    };
    beforeEach(() => {
      for (const key of Object.keys(window.localStorage)) if (key.startsWith('matchops.training.drafts.')) window.localStorage.removeItem(key);
      mockSave.mockImplementation(async (s: TrainingSession) => s);
    });

    it('Treenit offers it; Continue opens it with everything in it, and saving puts the card away', async () => {
      await startAndLeave();
      open();
      expect(screen.getByTestId('unfinished-practice')).toHaveTextContent('Syötöt');
      await openLazy(() => fireEvent.click(screen.getByTestId('unfinished-practice-continue')));
      expect(screen.queryByTestId('unfinished-practice')).not.toBeInTheDocument();
      // Leaving still asks: the work is not saved yet.
      fireEvent.click(screen.getByTestId('session-cancel'));
      fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
      await saveEmpty();
      expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({ theme: 'Syötöt' }));
      await waitFor(() => expect(screen.queryByTestId('session-save')).not.toBeInTheDocument());
      expect(screen.queryByTestId('unfinished-practice')).not.toBeInTheDocument();
    });

    it('a new practice that opens with drills in it (from a theme) is kept untouched too, and leaving asks', () => {
      const onDraftChange = jest.fn();
      const onClose = jest.fn();
      const made = session();
      render(<SessionEditor session={made} isNew onSave={jest.fn()} onDraftChange={onDraftChange} onClose={onClose} />);
      expect(onDraftChange).toHaveBeenLastCalledWith({ draft: made, repeat: null });
      fireEvent.click(screen.getByTestId('session-cancel'));
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Keep editing' })).toBeInTheDocument();
    });

    it('Discard asks first, then it is gone for good', async () => {
      await startAndLeave();
      const { unmount } = open();
      fireEvent.click(screen.getByTestId('unfinished-practice-discard'));
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.getByTestId('unfinished-practice')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('unfinished-practice-discard'));
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Discard' }));
      expect(screen.queryByTestId('unfinished-practice')).not.toBeInTheDocument();
      unmount();
      open();
      expect(screen.queryByTestId('unfinished-practice')).not.toBeInTheDocument();
    });

    it('discarding in the editor leaves nothing behind, nor does opening one and changing nothing', async () => {
      const { unmount } = open();
      fireEvent.click(screen.getByTestId('training-new-session'));
      await openLazy(() => fireEvent.click(screen.getByTestId('training-new-blank')));
      typeTheme('Syötöt');
      fireEvent.click(screen.getByTestId('session-cancel'));
      fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
      expect(screen.queryByTestId('unfinished-practice')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('training-new-session'));
      await openLazy(() => fireEvent.click(screen.getByTestId('training-new-blank')));
      unmount();
      open();
      expect(screen.queryByTestId('unfinished-practice')).not.toBeInTheDocument();
    });
  });

  /** Release review U1: the basic layout's Treenit modal. Escape closes it only when nothing is on top. */
  it('the basic layout modal: both parts are there; Escape closes it, but not while a surface it opened is on top', async () => {
    window.localStorage.setItem('matchops.training.introDismissed', '1');
    const onClose = jest.fn();
    render(<TrainingPanelModal t={t} locale="fi" onClose={onClose} />);
    const modal = screen.getByTestId('training-panel-modal');
    expect(within(modal).getByTestId('home-training-panel')).toBeInTheDocument();
    await openLazy(() => fireEvent.click(within(modal).getByTestId('training-segment-drills')));
    expect(await within(modal).findByTestId('drill-library')).toBeInTheDocument();
    fireEvent.click(within(modal).getByTestId('training-segment-sessions'));
    fireEvent.click(screen.getByTestId('training-new-session'));
    expect(screen.getByTestId('training-new-sheet')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByTestId('training-new-sheet')).not.toBeInTheDocument());
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  /**
   * Phase 1 S (owner 2026-12-10): Tapahtumat | Harjoitteet at the top; the
   * choice is kept on this device. @critical
   */
  describe('Tapahtumat | Harjoitteet', () => {
    it('opens on Sessions; Drills shows the library in place; the choice is kept', async () => {
      const { unmount } = render(<TrainingHomePanel t={t} locale="fi" />);
      const tabs = within(screen.getByRole('tablist', { name: 'Training' })).getAllByRole('tab');
      expect(tabs.map((x) => x.textContent)).toEqual(['Sessions', 'Drills']);
      expect(screen.getByTestId('training-segment-sessions')).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByRole('tabpanel', { name: 'Sessions' })).toContainElement(screen.getByTestId('home-training-panel'));
      expect(screen.queryByTestId('drill-library')).not.toBeInTheDocument();
      // No separate "Drills" row any more: the segment is the way in.
      expect(screen.queryByTestId('training-drills-row')).not.toBeInTheDocument();

      await openLazy(() => fireEvent.click(screen.getByTestId('training-segment-drills')));
      expect(screen.getByTestId('training-segment-drills')).toHaveAttribute('aria-selected', 'true');
      const panel = screen.getByRole('tabpanel', { name: 'Drills' });
      expect(await within(panel).findByTestId('drill-library')).toBeInTheDocument();
      // r5 / r13: no view chip and no filter on - the own drills and the starter drills in one library.
      within(panel).queryAllByRole('button', { pressed: true }).forEach((b) => expect(b.getAttribute('data-testid') ?? '').not.toMatch(/^drill-view-/));
      expect(within(panel).queryByTestId('drill-filter-summary')).not.toBeInTheDocument();
      expect(within(panel).getByTestId('starter-drills')).toBeInTheDocument();
      expect(screen.queryByTestId('home-training-panel')).not.toBeInTheDocument();
      expect(screen.queryByTestId('training-settings-row')).not.toBeInTheDocument();
      expect(window.localStorage.getItem('matchops.training.segment')).toBe('drills');

      unmount();
      await openLazy(() => render(<TrainingHomePanel t={t} locale="fi" />));
      expect(screen.getByTestId('training-segment-drills')).toHaveAttribute('aria-selected', 'true');
      expect(await screen.findByTestId('drill-library')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('training-segment-sessions'));
      expect(window.localStorage.getItem('matchops.training.segment')).toBe('sessions');
      expect(screen.getByTestId('home-training-panel')).toBeInTheDocument();
    });

    /** owner r3 2026-12-11: the "+" is the same button in the same row on both tabs; on Drills it starts a new drill. */
    it('the "+" sits beside the segment on both tabs; on Drills it starts a new drill', async () => {
      render(<TrainingHomePanel t={t} locale="fi" />);
      const row = screen.getByTestId('training-segments').parentElement as HTMLElement;
      expect(within(row).getByTestId('training-new-session')).toHaveAccessibleName('New practice session');
      await openLazy(() => fireEvent.click(screen.getByTestId('training-segment-drills')));
      const library = await screen.findByTestId('drill-library');
      // The same place: the drill's "+" in the segment's row; the search row is search + filter only.
      expect(within(row).getByTestId('drill-new')).toHaveAccessibleName('New drill');
      expect(within(row).queryByTestId('training-new-session')).not.toBeInTheDocument();
      expect(within(library).queryByTestId('drill-new')).not.toBeInTheDocument();
      fireEvent.click(within(row).getByTestId('drill-new'));
      expect(await screen.findByTestId('drill-editor', {}, { timeout: 5000 })).toBeInTheDocument();
    });

    /** @edge-case an unknown stored value, or storage that refuses: Sessions. */
    it('an unknown stored value opens Sessions; refused storage still switches', () => {
      window.localStorage.setItem('matchops.training.segment', 'nonsense');
      render(<TrainingHomePanel t={t} locale="fi" />);
      expect(screen.getByTestId('training-segment-sessions')).toHaveAttribute('aria-selected', 'true');
      const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('QuotaExceededError');
      });
      fireEvent.click(screen.getByTestId('training-segment-drills'));
      expect(screen.getByTestId('training-segment-drills')).toHaveAttribute('aria-selected', 'true');
      setItem.mockRestore();
    });

    it('the compact month calendar stays on Sessions, with a small Month / Week toggle (no List)', () => {
      window.localStorage.removeItem('matchops.training.calendarView');
      render(<TrainingHomePanel t={t} locale="fi" />);
      expect(screen.getByTestId('sessions-mode-month')).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('sessions-mode-week')).toBeInTheDocument();
      expect(screen.queryByTestId('sessions-mode-list')).not.toBeInTheDocument();
      expect(screen.getByTestId('calendar-month-grid')).toBeInTheDocument();
    });
  });

  /** Phase 1 S: one "+ New practice session" opens a sheet - Blank · From a theme · From a photo (AI, labs only). @critical */
  describe('the "+ New practice session" sheet', () => {
    afterEach(() => {
      setLabsEnabled(false);
      localStorage.clear();
      resetAiProviderStateForTests();
    });

    /** Polish #11: the suggested way (From a theme) first, as on a slot day's sheet; Blank after it. */
    it('without the AI: From a theme, then Blank; Blank opens the editor', async () => {
      render(<TrainingHomePanel t={t} locale="fi" />);
      fireEvent.click(screen.getByTestId('training-new-session'));
      const sheet = screen.getByTestId('training-new-sheet');
      expect(within(sheet).getByRole('dialog', { name: 'New practice session' })).toBeInTheDocument();
      expect(within(sheet).getAllByRole('button').map((b) => b.getAttribute('data-testid'))).toEqual([
        null, // the X
        'training-new-from-theme',
        'training-new-blank',
      ]);
      expect(within(sheet).getByTestId('training-new-blank')).toHaveTextContent('BlankYou pick the drills yourself');
      fireEvent.click(within(sheet).getByTestId('training-new-blank'));
      expect(screen.queryByTestId('training-new-sheet')).not.toBeInTheDocument();
      expect(await screen.findByTestId('session-editor')).toBeInTheDocument();
    });

    it('From a theme opens the theme sheet and closes this one', async () => {
      render(<TrainingHomePanel t={t} locale="fi" />);
      fireEvent.click(screen.getByTestId('training-new-session'));
      await openLazy(() => fireEvent.click(screen.getByTestId('training-new-from-theme')));
      expect(screen.queryByTestId('training-new-sheet')).not.toBeInTheDocument();
      expect(await screen.findByTestId('theme-practice')).toBeInTheDocument();
    });

    /** Robot coach "young": back lost the theme, the age and the length. @critical */
    it('From a theme: what was chosen is still there after closing, until started over', async () => {
      render(<TrainingHomePanel t={t} locale="fi" />);
      const open = async () => {
        fireEvent.click(screen.getByTestId('training-new-session'));
        await openLazy(() => fireEvent.click(screen.getByTestId('training-new-from-theme')));
        await screen.findByTestId('theme-practice');
      };
      const close = () => fireEvent.click(screen.getByTestId('theme-practice-close'));
      const theme = () => screen.getByTestId('theme-practice-input') as HTMLInputElement;
      const date = () => screen.getByTestId('theme-practice-date') as HTMLInputElement;
      await open();
      const firstDate = date().value;
      expect(firstDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      // Only looking keeps nothing.
      close();
      await open();
      expect(screen.queryByTestId('theme-practice-kept')).not.toBeInTheDocument();

      fireEvent.change(theme(), { target: { value: '1v1' } });
      fireEvent.change(date(), { target: { value: '2031-05-06' } });
      const minutes = () => screen.getByTestId('theme-practice-minutes') as HTMLInputElement;
      fireEvent.change(minutes(), { target: { value: '90' } });
      fireEvent.blur(minutes());
      expect(minutes()).toHaveValue('90');
      close();
      await open();
      expect(screen.getByTestId('theme-practice-kept')).toHaveTextContent('Unfinished practice session');
      expect(theme().value).toBe('1v1');
      expect(date().value).toBe('2031-05-06');
      expect(minutes()).toHaveValue('90');

      fireEvent.click(screen.getByTestId('theme-practice-start-over'));
      expect(theme().value).toBe('');
      expect(date().value).toBe(firstDate);
      expect(screen.queryByTestId('theme-practice-kept')).not.toBeInTheDocument();
      close();
      await open();
      expect(screen.queryByTestId('theme-practice-kept')).not.toBeInTheDocument();
    });

    it('From a theme: the chosen day goes to the practice, and its day opens the time sheet', async () => {
      render(<TrainingHomePanel t={t} locale="fi" />);
      fireEvent.click(screen.getByTestId('training-new-session'));
      await openLazy(() => fireEvent.click(screen.getByTestId('training-new-from-theme')));
      fireEvent.change(await screen.findByTestId('theme-practice-date'), { target: { value: '2031-05-06' } });
      fireEvent.click(screen.getAllByTestId('theme-practice-chip')[0]);
      await openLazy(() => fireEvent.click(screen.getByTestId('theme-practice-apply')));
      const when = await screen.findByTestId('session-when');
      expect(when).toHaveTextContent('5/6');
      await openLazy(() => fireEvent.click(when));
      expect(await screen.findByTestId('session-date')).toHaveValue('2031-05-06');
    });

    it('with the AI connected: From a photo (AI) is the third row', () => {
      setLabsEnabled(true);
      acceptAiConsent();
      setAiProviderKey('sk-proj-sheettest1234');
      render(<TrainingHomePanel t={t} locale="fi" />);
      fireEvent.click(screen.getByTestId('training-new-session'));
      const rows = within(screen.getByTestId('training-new-sheet')).getAllByRole('button').slice(1);
      expect(rows.map((b) => b.getAttribute('data-testid'))).toEqual(['training-new-from-theme', 'training-new-blank', 'training-new-from-photo']);
      expect(rows[2]).toHaveTextContent('From a photo (AI)');
    });

    it('the X, Escape and a tap outside close it without starting anything', async () => {
      render(<TrainingHomePanel t={t} locale="fi" />);
      fireEvent.click(screen.getByTestId('training-new-session'));
      fireEvent.click(within(screen.getByTestId('training-new-sheet')).getByRole('button', { name: 'Close' }));
      expect(screen.queryByTestId('training-new-sheet')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('training-new-session'));
      fireEvent.keyDown(document, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByTestId('training-new-sheet')).not.toBeInTheDocument());
      fireEvent.click(screen.getByTestId('training-new-session'));
      fireEvent.click(screen.getByTestId('training-new-sheet'));
      expect(screen.queryByTestId('training-new-sheet')).not.toBeInTheDocument();
      expect(screen.queryByTestId('session-editor')).not.toBeInTheDocument();
    });
  });

  it('the next practice is the hero; the rest of every team are in "Coming up", the past behind a toggle; a row opens its Practice Card, Edit the editor', async () => {
    const today = new Date();
    const iso = (days: number) => {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + days);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    mockSessions = [
      session({ id: 'up', date: iso(2), theme: 'Syötöt' }),
      session({ id: 'other', date: iso(3), teamId: 'team_2', theme: 'Other team' }),
      session({ id: 'old', date: iso(-7), theme: 'Laukaukset' }),
    ];
    render(<TrainingHomePanel t={t} locale="fi" />);
    expect(screen.getByTestId('practice-hero-theme')).toHaveTextContent('Syötöt');
    expect(screen.getAllByTestId('session-row').map((r) => r.textContent)).toEqual([expect.stringContaining('Other team')]);
    expect(screen.getByTestId('session-row-summary')).toHaveTextContent('3 drills · 49 min');
    fireEvent.click(screen.getByTestId('sessions-past'));
    expect(screen.getAllByTestId('session-row')[1]).toHaveTextContent('Laukaukset');

    await openLazy(() => fireEvent.click(screen.getAllByTestId('session-row')[1]));
    expect(await screen.findByTestId('practice-card')).toBeInTheDocument();
    await openLazy(() => fireEvent.click(screen.getByTestId('card-edit')));
    expect(await screen.findByTestId('session-editor')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Practice session' })).toBeInTheDocument();
    // The card stays underneath, hidden from assistive tech while the editor is on top.
    expect(screen.getByTestId('practice-card')).toHaveAttribute('aria-hidden', 'true');
  });

  /** H2 @edge-case: a session without drills says so instead of "0 drills · 0 min". */
  it('a session row without drills says "No drills yet"', () => {
    // Tomorrow, after a practice today that is the hero card: the row is in "Coming up".
    const day = (n: number) => {
      const d = new Date();
      d.setDate(d.getDate() + n);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const iso = day(1);
    const heroSession = session({ id: 'hero', date: day(0), startTime: '', theme: 'Hero' });
    mockSessions = [heroSession, session({ id: 'empty', date: iso, blocks: [], theme: 'Tyhjä' })];
    render(<TrainingHomePanel t={t} locale="fi" />);
    expect(screen.getByTestId('session-row-summary')).toHaveTextContent('No drills yet');
    expect(screen.getByTestId('session-row-summary')).not.toHaveTextContent(/0 min/);
  });

  /** Owner 2026-12-10 (W): no theme - a short muted "No theme", never the long word that breaks on a 320 px row. */
  it('a session row without a theme says "No theme"', () => {
    // Tomorrow, after a practice today that is the hero card: the row is in "Coming up".
    const day = (n: number) => {
      const d = new Date();
      d.setDate(d.getDate() + n);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const iso = day(1);
    const heroSession = session({ id: 'hero', date: day(0), startTime: '', theme: 'Hero' });
    mockSessions = [heroSession, session({ id: 'nt', date: iso, theme: '' })];
    render(<TrainingHomePanel t={t} locale="fi" />);
    expect(screen.getByTestId('session-row-title')).toHaveTextContent(/^No theme$/);
    expect(screen.getByTestId('session-row-title')).toHaveClass('text-ink-3');
    expect(screen.getByTestId('session-row')).not.toHaveTextContent('Practice session');
  });

  it('shows the attendance summary on a session row only with attendance on', () => {
    // Tomorrow, after a practice today that is the hero card: the row is in "Coming up".
    const day = (n: number) => {
      const d = new Date();
      d.setDate(d.getDate() + n);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const iso = day(1);
    const heroSession = session({ id: 'hero', date: day(0), startTime: '', theme: 'Hero' });
    mockSessions = [
      heroSession,
      session({ id: 'taken', date: iso, theme: 'A', attendance: [
        { playerId: 'p1', status: 'present' },
        { playerId: 'p2', status: 'late' },
        { playerId: 'p3', status: 'absent' },
        { playerId: 'p4', status: 'excused' },
      ] }),
      session({ id: 'none', date: iso, startTime: '19:00', theme: 'B', attendance: [] }),
    ];
    const view = render(<TrainingHomePanel t={t} />);
    expect(screen.queryByTestId('session-attendance')).not.toBeInTheDocument();
    view.unmount();
    mockSettings.attendanceEnabled = true;
    render(<TrainingHomePanel t={t} />);
    const chips = screen.getAllByTestId('session-attendance');
    expect(chips).toHaveLength(1);
    expect(chips[0]).toHaveTextContent('2/4');
    expect(chips[0]).toHaveAccessibleName('2 of 4 here');
  });

  /** r28 O2 (owner option A): the Treenit video as a quiet link; the empty card carries it, else the list's end. */
  describe('the Treenit video link', () => {
    it('empty: under the plan button, not again at the end of the list', () => {
      window.localStorage.setItem('matchops.training.introDismissed', '1');
      render(<TrainingHomePanel t={t} />);
      const link = within(screen.getByTestId('sessions-empty')).getByTestId('sessions-empty-video');
      // This file's mocked i18n has no language: the app's default, Finnish (the texts are the English fallbacks).
      expect(link).toHaveAttribute('href', FEATURE_VIDEOS.treenit.fi.url);
      // r33 T10: it plays in the app's own player, not in YouTube.
      expect(link).not.toHaveAttribute('target');
      expect(link).toHaveTextContent(`Watch the video (${FEATURE_VIDEOS.treenit.fi.length})`);
      fireEvent.click(link);
      expect(screen.getByTestId('video-player-frame')).toHaveAttribute('src', featureVideoEmbedUrl(FEATURE_VIDEOS.treenit.fi));
      expect(screen.queryByTestId('training-video')).not.toBeInTheDocument();
    });

    it('with practices: one link at the end of the list, after the settings card', () => {
      const d = new Date();
      d.setDate(d.getDate() + 2);
      mockSessions = [session({ id: 'up', date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` })];
      render(<TrainingHomePanel t={t} />);
      const link = screen.getByTestId('training-video');
      expect(link).toHaveAttribute('href', FEATURE_VIDEOS.treenit.fi.url);
      expect(link).toHaveTextContent(`Watch the Training video (${FEATURE_VIDEOS.treenit.fi.length})`);
      expect(screen.getByTestId('training-settings-row').compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(screen.queryByTestId('sessions-empty-video')).not.toBeInTheDocument();
    });
  });

  it('empty: explains sessions; New session opens the editor, for the whole age group', async () => {
    window.localStorage.setItem('matchops.training.introDismissed', '1');
    render(<TrainingHomePanel t={t} />);
    expect(screen.getByTestId('sessions-empty')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('training-new-session'));
    await openLazy(() => fireEvent.click(screen.getByTestId('training-new-blank')));
    expect(await screen.findByTestId('session-editor')).toBeInTheDocument();
    expect(screen.queryByTestId('session-team')).not.toBeInTheDocument();
  });

  /** @critical #3 / #13: the training settings - attendance on / off, level names, each player's level. */
  it('training settings: the attendance switch saves at once; levels and player levels are saved together', async () => {
    render(<TrainingHomePanel t={t} />);
    await openLazy(() => fireEvent.click(screen.getByTestId('training-settings-row')));
    const sheet = await screen.findByTestId('training-settings');
    expect(within(sheet).getByTestId('settings-attendance')).not.toBeChecked();
    // X6: one switch needs no Save - the change is stored on the tap.
    await act(async () => {
      fireEvent.click(within(sheet).getByTestId('settings-attendance'));
    });
    expect(mockUpdateSettings).toHaveBeenCalledTimes(1);
    expect(mockUpdateSettings).toHaveBeenLastCalledWith({ attendanceEnabled: true });
    expect(within(sheet).getByTestId('settings-attendance')).toBeChecked();
    fireEvent.change(within(sheet).getByTestId('settings-level-new'), { target: { value: 'Kilpa' } });
    fireEvent.click(within(sheet).getByTestId('settings-level-add'));
    fireEvent.change(within(sheet).getByTestId('settings-level-new'), { target: { value: 'kilpa' } });
    fireEvent.click(within(sheet).getByTestId('settings-level-add'));
    expect(within(sheet).getAllByTestId('settings-level')).toHaveLength(1);
    // Aino's level.
    const aino = within(sheet).getAllByTestId('settings-player')[0];
    fireEvent.click(within(aino).getByRole('button', { name: 'Kilpa' }));
    expect(within(aino).getByRole('button', { name: 'Kilpa' })).toHaveAttribute('aria-pressed', 'true');
    await act(async () => {
      fireEvent.click(within(sheet).getByTestId('settings-save'));
    });
    expect(mockUpdateSettings).toHaveBeenCalledTimes(2);
    const saved = mockUpdateSettings.mock.calls[1][0];
    expect(saved).not.toHaveProperty('attendanceEnabled');
    expect(saved.levels).toEqual([{ id: expect.stringMatching(/^lvl_/), name: 'Kilpa' }]);
    expect(saved.playerLevels).toEqual({ p1: saved.levels[0].id });
    await waitFor(() => expect(screen.queryByTestId('training-settings')).not.toBeInTheDocument());
  });

  /** X6 @edge-case: a failed save puts the switch back and says so. */
  it('the attendance switch goes back and shows an error when the save fails', async () => {
    mockUpdateSettings.mockResolvedValueOnce(false);
    render(<TrainingHomePanel t={t} />);
    await openLazy(() => fireEvent.click(screen.getByTestId('training-settings-row')));
    const sheet = await screen.findByTestId('training-settings');
    await act(async () => {
      fireEvent.click(within(sheet).getByTestId('settings-attendance'));
    });
    expect(within(sheet).getByTestId('settings-attendance')).not.toBeChecked();
    expect(mockShowToast).toHaveBeenCalledWith('Could not save the settings. Try again.', 'error');
  });

  it('removing a level clears it from the players', async () => {
    mockSettings.levels = [{ id: 'k', name: 'Kilpa' }];
    mockSettings.playerLevels = { p1: 'k' };
    render(<TrainingHomePanel t={t} />);
    await openLazy(() => fireEvent.click(screen.getByTestId('training-settings-row')));
    const sheet = await screen.findByTestId('training-settings');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Remove level Kilpa' }));
    await act(async () => {
      fireEvent.click(within(sheet).getByTestId('settings-save'));
    });
    expect(mockUpdateSettings.mock.calls[0][0]).toMatchObject({ levels: [], playerLevels: {} });
  });
});

describe('Training part 5 on Home', () => {
  const t = mockT as unknown as TFunction;
  const iso = (days: number) => {
    const today = new Date();
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const game = {
    id: 'game_1',
    opponent: 'FC Kotka',
    date: iso(3),
    time: '10:00',
    mapsUrl: null,
  } as unknown as React.ComponentProps<typeof TrainingWeekStrip>['nextGame'];

  it('the Training tab has a "Warm-up" shortcut above the calendar that opens the warm-up plan', () => {
    const onOpenWarmup = jest.fn();
    render(<TrainingHomePanel t={t} locale="en" onOpenWarmup={onOpenWarmup} />);
    // Above the calendar, where a coach finds it without scrolling past the whole list.
    expect(screen.getByTestId('training-shortcuts').compareDocumentPosition(screen.getByTestId('home-training-panel')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(screen.getByTestId('training-warmup-row'));
    expect(onOpenWarmup).toHaveBeenCalledTimes(1);
  });

  /** A6 / owner 2026-12-07: the slim training row and, when the big card does not show it, the game row. @critical */
  it('the training row opens its Practice Card (with Edit); a game not on the big card has its own row', async () => {
    mockSessions = [
      session({ id: 'old', date: iso(-2), theme: 'Old' }),
      session({ id: 'next', date: iso(1), startTime: '17:30', theme: 'Syötöt' }),
      session({ id: 'later', date: iso(5), theme: 'Later' }),
    ];
    const onOpenGame = jest.fn();
    render(<TrainingWeekStrip t={t} locale="en" nextGame={game} onOpenGame={onOpenGame} />);
    // One slim row each: no heading, no tiles.
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    const training = screen.getByTestId('week-training-row');
    expect(training).toHaveTextContent('Tomorrow 17:30 · Syötöt');
    expect(training).toHaveTextContent('Syötöt');
    expect(screen.getByTestId('week-next-game')).toHaveTextContent('vs FC Kotka');

    fireEvent.click(screen.getByTestId('week-next-game'));
    expect(onOpenGame).toHaveBeenCalledWith('game_1');

    await openLazy(() => fireEvent.click(training));
    expect(await screen.findByTestId('practice-card')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Syötöt' })).toBeInTheDocument();
    await openLazy(() => fireEvent.click(screen.getByTestId('card-edit')));
    expect(await screen.findByTestId('session-editor')).toBeInTheDocument();
  });

  /** Owner 2026-12-07: no upcoming game -> only the slim training row, never the two tiles or an empty game tile. */
  it('no upcoming game: one slim training row, no game row, no tiles', () => {
    // A past practice only (a coach who uses Treenit, nothing planned next).
    mockSessions = [session({ id: 'old', date: iso(-3) })];
    render(<TrainingWeekStrip t={t} locale="en" nextGame={null} />);
    expect(screen.getByTestId('week-training-row')).toHaveTextContent('Plan a practice session');
    expect(screen.getByTestId('week-training-row').querySelector('.truncate')).toHaveClass('whitespace-nowrap');
    expect(screen.queryByTestId('week-next-game')).not.toBeInTheDocument();
    expect(screen.queryByTestId('week-no-game')).not.toBeInTheDocument();
    expect(screen.queryByTestId('week-no-training')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });

  /** Owner 2026-12-09 (release review U5): Treenit opts in by use. @critical */
  it('no practice and no slot: no training row at all (and no game row either)', () => {
    render(<TrainingWeekStrip t={t} locale="en" nextGame={game} onOpenGame={jest.fn()} />);
    expect(screen.queryByTestId('training-week-strip')).not.toBeInTheDocument();
    expect(screen.queryByTestId('week-training-row')).not.toBeInTheDocument();
    expect(screen.queryByTestId('week-next-game')).not.toBeInTheDocument();
  });

  /** Release review T13: a failed delete from the Home row's editor says so, like the Treenit tab. */
  it('a failed delete from the Home row shows the error toast', async () => {
    mockSessions = [session({ id: 'next', date: iso(1), startTime: '17:30', theme: 'Syötöt' })];
    mockRemove.mockResolvedValueOnce(false);
    render(<TrainingWeekStrip t={t} locale="en" nextGame={null} />);
    await openLazy(() => fireEvent.click(screen.getByTestId('week-training-row')));
    const cardEdit = await screen.findByTestId('card-edit');
    await openLazy(() => fireEvent.click(cardEdit));
    fireEvent.click(await screen.findByTestId('session-menu'));
    fireEvent.click(screen.getByTestId('session-delete'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    });
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Could not delete the practice session. Try again.', 'error'));
    expect(screen.getByTestId('session-editor')).toBeInTheDocument();
  });

  it('a game the big card already shows: no game row (the game is shown once)', () => {
    mockSessions = [session({ id: 'old', date: iso(-3) })];
    render(<TrainingWeekStrip t={t} locale="en" nextGame={game} onOpenGame={jest.fn()} gameOnCard />);
    expect(screen.getByTestId('week-training-row')).toBeInTheDocument();
    expect(screen.queryByTestId('week-next-game')).not.toBeInTheDocument();
  });

  it('"This week" shows the next training of every team (#2)', () => {
    mockSessions = [session({ id: 'a', date: iso(2), theme: 'Team one' }), session({ id: 'b', date: iso(1), teamId: undefined, theme: 'Whole group' })];
    render(<TrainingWeekStrip t={t} locale="en" nextGame={null} />);
    expect(screen.getByTestId('week-training-row')).toHaveTextContent('Whole group');
  });

  /** A6, basic layout: the next training on Home opens its Practice Card - no editing (light version). @critical */
  it('basic Home: the next training opens its Practice Card without Edit', async () => {
    mockSessions = [session({ id: 'next', date: iso(1), startTime: '', theme: 'Syötöt' })];
    render(<NextTrainingCard t={t} locale="en" />);
    const row = screen.getByTestId('basic-next-training');
    expect(row).toHaveTextContent('Next practice');
    expect(row).toHaveTextContent('Tomorrow · Syötöt');
    await openLazy(() => fireEvent.click(row));
    expect(await screen.findByTestId('practice-card')).toBeInTheDocument();
    expect(screen.queryByTestId('card-edit')).not.toBeInTheDocument();
    // Attendance is off by default (#3): no attendance step.
    expect(screen.queryByTestId('card-attendance-open')).not.toBeInTheDocument();
  });

  /** r5 design 4: on a practice day the basic Home shows the practice as a hero card (no pencil: no editing here). @critical */
  it('basic Home on a practice day: the hero card opens the Practice Card; no edit', async () => {
    mockSessions = [session({ id: 'next', date: iso(0), startTime: '', theme: 'Syötöt', expectedCount: 16 })];
    render(<NextTrainingCard t={t} locale="en" />);
    expect(screen.queryByTestId('basic-next-training')).not.toBeInTheDocument();
    const hero = screen.getByTestId('basic-practice-hero');
    expect(within(hero).getByTestId('practice-hero-badge')).toHaveTextContent('Today');
    expect(within(hero).getByTestId('practice-hero-theme')).toHaveTextContent('Syötöt');
    expect(within(hero).getByTestId('practice-hero-expected')).toHaveTextContent('16 players');
    expect(within(hero).getAllByTestId('hero-tile-drill')).toHaveLength(3);
    expect(within(hero).queryByTestId('practice-hero-edit')).not.toBeInTheDocument();
    await openLazy(() => fireEvent.click(within(hero).getByTestId('practice-hero-primary')));
    expect(await screen.findByTestId('practice-card')).toBeInTheDocument();
    expect(screen.queryByTestId('card-edit')).not.toBeInTheDocument();
  });

  /** Owner's final review 2026-12-30: the ordinary tiles are as tall as a rasti set's whole orange frame; every label says min. */
  it('the hero strip: every label says min, and the ordinary tiles are as tall as the rasti frame', () => {
    const block = (id: string, over = {}) => ({ id, type: 'activity' as const, phase: 'main' as const, minutes: 8, drillId: null, title: id, ...over });
    mockSessions = [
      session({
        id: 'next',
        date: iso(0),
        startTime: '',
        blocks: [
          block('a', { minutes: 10 }),
          block('r1', { rasti: { section: 's', groups: 2 } }),
          block('r2', { rasti: { section: 's', groups: 2 } }),
          block('b', { phase: 'break', minutes: 3 }),
        ],
      }),
    ];
    render(<NextTrainingCard t={t} locale="en" />);
    const strip = screen.getByTestId('hero-tiles');
    expect(within(strip).getAllByText(/\d min$/).map((e) => e.textContent)).toEqual(['10 min', '2 × 8 min', '3 min']);
    // The frame: 54 px pictures + 2 x 4 px padding + 2 x 2 px edge = 66 px.
    const frame = screen.getByTestId('hero-rasti-set').querySelector('.border-action')!;
    expect(frame).toHaveClass('border-2', 'p-[4px]');
    expect(frame.querySelectorAll('.h-\\[54px\\]')).toHaveLength(2);
    const [ordinary] = within(strip).getAllByTestId('hero-tile-drill');
    expect(ordinary.querySelector('.h-\\[66px\\]')).toBeInTheDocument();
    expect(within(strip).getByTestId('hero-tile-break').querySelector('.h-\\[66px\\]')).toBeInTheDocument();
  });

  /** owner r3 2026-12-11: a harjoite with no picture is a navy tile with its name and glyph, never an empty field. */
  it('the hero strip: a harjoite with no picture shows the no-picture tile with its name', () => {
    mockSessions = [
      session({
        id: 'next',
        date: iso(0),
        startTime: '',
        blocks: [{ id: 'a', type: 'activity', phase: 'main', minutes: 10, drillId: null, title: 'Kuljetus ja laukaus' }],
      }),
    ];
    render(<NextTrainingCard t={t} locale="en" />);
    const hero = screen.getByTestId('basic-practice-hero');
    // The label stays one line beside the day badge (owner r3: it wrapped next to "Tomorrow").
    expect(within(hero).getByTestId('practice-hero-label').parentElement).toHaveClass('whitespace-nowrap');
    const tile = within(hero).getByTestId('hero-tile-drill');
    expect(within(tile).getByTestId('drill-thumb-none')).toHaveAttribute('data-kind', 'main');
    expect(within(tile).getByTestId('drill-thumb-none-label')).toHaveTextContent('Kuljetus ja laukaus');
  });

  it('basic Home with attendance on: the Practice Card has the attendance step', async () => {
    mockSettings.attendanceEnabled = true;
    mockSessions = [session({ id: 'next', date: iso(1), startTime: '', theme: 'Syötöt' })];
    render(<NextTrainingCard t={t} locale="en" />);
    await openLazy(() => fireEvent.click(screen.getByTestId('basic-next-training')));
    expect(await screen.findByTestId('practice-card')).toBeInTheDocument();
    // Attendance is part of the light version.
    expect(screen.getByTestId('practice-card')).toHaveTextContent(/attendance/i);
  });

  it('basic Home shows nothing when no training is planned', () => {
    mockSessions = [session({ id: 'old', date: iso(-1) })];
    const { container } = render(<NextTrainingCard t={t} locale="en" />);
    expect(container).toBeEmptyDOMElement();
  });
});

/**
 * Treenit iteration 1 PR 1 (owner 2026-12-06, plan section 13 #1, #4-#6).
 */
describe('Iteration 1: chips, defaults and the slim Home row', () => {
  const t = mockT as unknown as TFunction;
  const iso = (days: number) => {
    const today = new Date();
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const placeChips = () => screen.getAllByTestId('session-place-chip').map((c) => c.textContent);

  /** #4: the place is one tap - earlier sessions' places and the venue book as chips. @critical */
  it('place chips: earlier places first, then the venue book; a tap sets it, a second tap clears it', async () => {
    mockSessions = [session({ id: 'old', date: iso(-7), location: 'Halli' })];
    const { onSave } = renderEditor(blank({ location: undefined }));
    openSettings();
    expect(placeChips()).toEqual(['Halli', 'Kimpinen']);
    const kimpinen = screen.getAllByTestId('session-place-chip')[1];
    fireEvent.click(kimpinen);
    expect(kimpinen).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(kimpinen);
    expect(kimpinen).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getAllByTestId('session-place-chip')[0]);
    await saveEmpty();
    expect(onSave.mock.calls[0][0]).toMatchObject({ location: 'Halli' });
  });

  it('a stored place that is not a chip opens in the text field; the session itself is not a chip source', () => {
    mockSessions = [session({ id: 'ts_1', location: 'Koulun kenttä' })];
    renderEditor(blank({ location: 'Koulun kenttä' }), false);
    openSettings();
    expect(placeChips()).toEqual(['Kimpinen']);
    expect(screen.getByTestId('session-place')).toHaveValue('Koulun kenttä');
    expect(screen.getByTestId('session-place-new')).toHaveAttribute('aria-pressed', 'true');
  });

  /** #5: theme chips - used themes (most used first), then the focus tags; typing still works. */
  it('theme chips: used themes first, then the focus tags; a tap sets the theme, typing still works', async () => {
    mockSessions = [
      session({ id: 'a', date: iso(-7), theme: 'Pienpelit' }),
      session({ id: 'b', date: iso(-5), theme: 'Pienpelit' }),
      session({ id: 'c', date: iso(-3), theme: 'Rohkeus' }),
    ];
    const { onSave } = renderEditor(blank());
    // r24: the card's scrolling row shows the most used first; "More themes…" opens them all with the field.
    expect(screen.getAllByTestId('session-theme-chip').map((c) => c.textContent).slice(0, 3)).toEqual(['Pienpelit', 'Rohkeus', 'warmup']);
    fireEvent.click(screen.getByTestId('session-theme-new'));
    const chips = screen.getAllByTestId('session-theme-chip').map((c) => c.textContent);
    // The mocked t returns the focus tag id as its label.
    expect(chips.slice(0, 4)).toEqual(['Pienpelit', 'Rohkeus', 'warmup', 'passing']);
    fireEvent.click(screen.getAllByTestId('session-theme-chip')[1]);
    expect(screen.getAllByTestId('session-theme-chip')[1]).toHaveAttribute('aria-pressed', 'true');
    // The field holds the chosen theme.
    expect(screen.getByTestId('session-theme')).toHaveValue('Rohkeus');
    typeTheme('Rohkeus ja 1v1');
    await saveEmpty();
    expect(onSave.mock.calls[0][0]).toMatchObject({ theme: 'Rohkeus ja 1v1' });
  });

  /**
   * r24 (owner): the r5 two chips read as if only two themes existed. The card shows up to eight in one
   * row that scrolls sideways (the chosen one first), and "More themes…" opens all of them, wrapped, with the field.
   */
  it('theme chips: the chosen theme first, up to eight in a scrolling row; "More themes…" opens all and the field, "Done" closes', () => {
    mockSessions = [session({ id: 'a', date: iso(-7), theme: 'Rohkeus' })];
    // 1 own theme + 10 focus tags = 11 options; the chosen one is the 11th.
    renderEditor(blank({ theme: 'physical' }));
    const shown = () => screen.getAllByTestId('session-theme-chip').map((c) => c.textContent);
    expect(shown()).toHaveLength(8);
    expect(shown().slice(0, 3)).toEqual(['physical', 'Rohkeus', 'warmup']);
    expect(screen.getByRole('button', { name: 'physical', pressed: true })).toBeInTheDocument();
    const row = screen.getByTestId('session-theme-chips');
    expect(row.className).toContain('overflow-x-auto');
    expect(row.className).not.toContain('flex-wrap');
    const more = screen.getByTestId('session-theme-new');
    expect(more).toHaveTextContent('More themes…');
    expect(more).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('session-theme')).not.toBeInTheDocument();
    fireEvent.click(more);
    expect(shown()).toHaveLength(11);
    expect(screen.getByTestId('session-theme-chips').className).toContain('flex-wrap');
    expect(screen.getByTestId('session-theme')).toHaveValue('physical');
    expect(more).toHaveTextContent('Done');
    fireEvent.click(more);
    expect(shown()).toHaveLength(8);
    // Clearing the choice shows the most used first.
    fireEvent.click(screen.getByRole('button', { name: 'physical', pressed: true }));
    expect(shown().slice(0, 2)).toEqual(['Rohkeus', 'warmup']);
  });

  it('a typed theme that is not a chip shows first, as the chosen chip', () => {
    mockSessions = [];
    renderEditor(blank({ theme: 'Oma teema' }));
    expect(screen.getAllByTestId('session-theme-chip')[0]).toHaveTextContent('Oma teema');
    expect(screen.getAllByTestId('session-theme-chip')[0]).toHaveAttribute('aria-pressed', 'true');
  });

  /** #6: "New session" starts from the previous practice. @critical */
  it('New session copies the start time, length and place of the previous practice', async () => {
    mockSessions = [session({ id: 'prev', date: iso(-7), startTime: '18:00', durationMinutes: 90, location: 'Halli', theme: 'Syötöt' })];
    render(<TrainingHomePanel t={t} />);
    fireEvent.click(screen.getByTestId('training-new-session'));
    await openLazy(() => fireEvent.click(screen.getByTestId('training-new-blank')));
    expect(await screen.findByTestId('session-editor')).toBeInTheDocument();
    expect(screen.getByTestId('session-total-minutes')).toHaveTextContent('0 / 90 min');
    expect(screen.queryByTestId('session-theme')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('session-theme-chip').filter((c) => c.getAttribute('aria-pressed') === 'true')).toHaveLength(0);
    openSettings();
    expect(screen.getByTestId('session-time')).toHaveValue('18:00');
    // One practice a week ago on this weekday: the rhythm is this weekday, today is free.
    expect(screen.getByTestId('session-date')).toHaveValue(iso(0));
    expect(screen.getByRole('button', { name: 'Halli', pressed: true })).toBeInTheDocument();
  });

  /** #1: with the next game on the big card, the strip is one slim training row (no game tile). @critical */
  it('slim row: the next training opens its Practice Card; no game tile', async () => {
    mockSessions = [session({ id: 'next', date: iso(1), startTime: '18:00', theme: 'Syötöt' })];
    render(<TrainingWeekStrip t={t} locale="en" nextGame={null} gameOnCard />);
    const row = screen.getByTestId('week-training-row');
    expect(row).toHaveTextContent('Tomorrow 18:00 · Syötöt');
    expect(row).toHaveAccessibleName('Next practice: Tomorrow 18:00 · Syötöt');
    expect(screen.queryByTestId('week-next-game')).not.toBeInTheDocument();
    expect(screen.queryByTestId('week-no-game')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    await openLazy(() => fireEvent.click(row));
    expect(await screen.findByTestId('practice-card')).toBeInTheDocument();
  });

  it('slim row with nothing planned: "Plan a training" opens a new session with the defaults', async () => {
    mockSessions = [session({ id: 'old', date: iso(-7), startTime: '17:30', location: 'Halli' })];
    render(<TrainingWeekStrip t={t} locale="en" nextGame={null} gameOnCard />);
    const row = screen.getByTestId('week-training-row');
    expect(row).toHaveTextContent('Plan a practice session');
    await openLazy(() => fireEvent.click(row));
    expect(await screen.findByTestId('session-editor')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Practice session' })).toBeInTheDocument();
    // A new practice has nothing to delete: no ⋯ menu at all (r25).
    expect(screen.queryByTestId('session-menu')).not.toBeInTheDocument();
    openSettings();
    expect(screen.getByTestId('session-time')).toHaveValue('17:30');
  });

  it('slimWhen: today / tomorrow, the weekday within six days, else weekday and date', () => {
    const today = '2026-12-09'; // Wednesday
    expect(slimWhen(t, { date: today, startTime: '18:00' }, today, 'en')).toBe('Today 18:00');
    expect(slimWhen(t, { date: '2026-12-10', startTime: '' }, today, 'en')).toBe('Tomorrow');
    expect(slimWhen(t, { date: '2026-12-15', startTime: '18:00' }, today, 'fi')).toBe('ti 18:00');
    expect(slimWhen(t, { date: '2026-12-16', startTime: '18:00' }, today, 'fi')).toMatch(/^ke 16\.12\.? 18:00$/);
  });
});

/**
 * #19 / #20 (owner 2026-12-06): Ryhmissä hidden (TRAINING_GROUPS_ENABLED off).
 * The add row is "Pick drills for the theme" (first, primary) and "Add a
 * drill"; nothing that only serves groups shows. A session that already has a
 * groups part still shows it, its harjoitteet stay editable, and it can be removed.
 */
/**
 * Iteration 5 (#28 / #29, owner 2026-12-07): the theme's tick list adds the
 * ticked drills after any already in the practice, in its list order; the
 * harjoitteet heading shows their total against the length; "Jaa aika tasan"
 * splits the length over this practice's harjoitteet, with Undo.
 */
describe('SessionEditor: the theme list, the heading total and the even split', () => {
  const act3 = (minutes: number[]) =>
    minutes.map((m, i) => ({ id: `a${i}`, type: 'activity' as const, phase: 'main' as const, minutes: m, drillId: null, title: `Harjoite ${i + 1}` }));
  const heading = () => screen.getByTestId('session-blocks-total');
  const blocksTotal = () => Number(/^(\d+) \//.exec(heading().textContent ?? '')?.[1] ?? 0);

  /** @critical #29c: "70 / 80 min" by the progress bar (r5); red only when over the length. */
  it('shows the total against the length beside the heading; split evenly; Undo puts the minutes back', async () => {
    const { onSave } = renderEditor(blank({ durationMinutes: 80, blocks: act3([10, 15, 45]) }), false);
    expect(heading()).toHaveTextContent('70 / 80 min');
    expect(heading()).toHaveAttribute('data-balanced', 'false');
    expect(heading().className).not.toContain('text-loss');

    fireEvent.click(screen.getByTestId('session-split'));
    // 80 over 3 in fives: 25 each, the leftover 5 to the longest before the split.
    expect(heading()).toHaveTextContent('80 / 80 min');
    expect(heading()).toHaveAttribute('data-balanced', 'true');
    expect(screen.getByTestId('session-total-minutes')).toHaveTextContent('80 / 80 min');
    expect(mockShowToast).toHaveBeenCalledWith('Time split evenly.', 'info', expect.objectContaining({ action: expect.objectContaining({ label: 'Undo' }) }));
    const { action } = mockShowToast.mock.calls[mockShowToast.mock.calls.length - 1][2];
    act(() => action.onClick());
    expect(heading()).toHaveTextContent('70 / 80 min');
    fireEvent.click(screen.getByTestId('session-split'));

    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    const saved = onSave.mock.calls[0][0] as TrainingSession;
    expect(saved.blocks.map((b) => b.minutes)).toEqual([25, 25, 30]);
    // Only the practice changed: the library was not touched.
    expect(mockSaveDrill).not.toHaveBeenCalled();
  });

  it('no split with fewer than two harjoitteet or without a length; no heading total for an empty practice', () => {
    renderEditor(blank({ durationMinutes: 80, blocks: act3([10]) }), false);
    expect(screen.queryByTestId('session-split')).not.toBeInTheDocument();
    expect(heading()).toHaveTextContent('10 / 80 min');
    cleanup();
    renderEditor(blank());
    expect(screen.queryByTestId('session-blocks-total')).not.toBeInTheDocument();
    expect(screen.queryByTestId('session-split')).not.toBeInTheDocument();
  });

  /**
   * r25: "Jaa aika tasan" sits by the total. r28 O6 (owner): always while a split is possible, centred -
   * also when the total already matches the length (25/20/20/25 = 90/90).
   */
  it('the even split stays by the total, centred, also when the total matches the length; Undo still works', () => {
    renderEditor(blank({ durationMinutes: 80, blocks: act3([10, 15, 45]) }), false);
    const split = screen.getByTestId('session-split');
    // T28 "D": a small "⚖ Jaa tasan" link at the start of the row, "Valitse" at its end.
    expect(split).toHaveTextContent('Split evenly');
    expect(screen.getByTestId('session-list-actions').className).toContain('justify-between');
    fireEvent.click(split);
    expect(screen.getByTestId('session-total-minutes')).toHaveTextContent('80 / 80 min');
    expect(screen.getByTestId('session-split')).toBeInTheDocument();
    cleanup();
    const four = [25, 20, 20, 25].map((m, i) => ({ id: `b${i}`, type: 'activity' as const, phase: 'main' as const, minutes: m, drillId: null, title: `Harjoite ${i + 1}` }));
    renderEditor(blank({ durationMinutes: 90, blocks: four }), false);
    expect(heading()).toHaveTextContent('90 / 90 min');
    expect(heading()).toHaveAttribute('data-balanced', 'true');
    fireEvent.click(screen.getByTestId('session-split'));
    expect(heading()).toHaveTextContent('90 / 90 min');
    expect(mockShowToast).toHaveBeenCalledWith('Time split evenly.', 'info', expect.objectContaining({ action: expect.objectContaining({ label: 'Undo' }) }));
    const { action } = mockShowToast.mock.calls[mockShowToast.mock.calls.length - 1][2];
    act(() => action.onClick());
    expect(heading()).toHaveTextContent('90 / 90 min');
  });

  /**
   * Verifier S1: "Jaa tasan" twice, then Kumoa. The second tap changes nothing, so it shows no toast:
   * an identical Kumoa toast would replace the first one, whose Kumoa holds the original minutes.
   * @critical @edge-case
   */
  it('a second "Split evenly" that changes nothing shows no toast, so Kumoa still brings the original minutes back', () => {
    mockShowToast.mockClear();
    const minutes = () => screen.getAllByTestId('block-minutes').map((m) => (m as HTMLInputElement).value);
    const blocks = act3([10, 10, 10, 10, 5, 15]);
    blocks[4] = { ...blocks[4], phase: 'break' as never, title: 'Juomatauko' };
    renderEditor(blank({ durationMinutes: 70, blocks }), false);
    const original = minutes();
    fireEvent.click(screen.getByTestId('session-split'));
    const afterFirst = minutes();
    expect(afterFirst).not.toEqual(original);
    const splitToasts = () => mockShowToast.mock.calls.filter((c) => c[0] === 'Time split evenly.');
    expect(splitToasts()).toHaveLength(1);
    fireEvent.click(screen.getByTestId('session-split'));
    expect(minutes()).toEqual(afterFirst);
    expect(splitToasts()).toHaveLength(1);
    act(() => splitToasts()[0][2].action.onClick());
    expect(minutes()).toEqual(original);
  });

  /**
   * Verifier S2: the editor's Kumoa toasts go when the editor closes (here: Tallenna right after a
   * removal), so a Kumoa that can no longer do anything never stays up. Plain toasts are left alone.
   * @critical @edge-case
   */
  it('closing the editor takes its Kumoa toasts down', async () => {
    mockShowToast.mockClear();
    mockDismissToast.mockClear();
    let n = 0;
    mockShowToast.mockImplementation((_m: string, _t: string, o?: { action?: unknown }) => (o?.action ? `undo-${++n}` : `plain-${++n}`));
    const { onSave, onClose } = renderEditor(blank({ durationMinutes: 70, blocks: act3([10, 10, 10]) }), false);
    fireEvent.click(screen.getByTestId('session-split'));
    expect(mockShowToast).toHaveBeenCalledWith('Time split evenly.', 'info', expect.objectContaining({ action: expect.anything() }));
    expect(mockDismissToast).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    cleanup();
    expect(mockDismissToast).toHaveBeenCalledWith('undo-1');
    expect(mockDismissToast.mock.calls.every(([id]) => String(id).startsWith('undo-'))).toBe(true);
    mockShowToast.mockReset();
  });

  /** r25: two practices at the same date and time are allowed; the date row says so, quietly, and saving works. */
  it('another practice at the same date and time: a quiet note in the date row, and it still saves', async () => {
    mockSessions = [
      session({ id: 'twin', date: '2026-12-20', startTime: '17:30' }),
      session({ id: 'gone', date: '2026-12-21', startTime: '17:30', status: 'cancelled' }),
    ];
    const blocks = act3([30, 30]);
    const { onSave } = renderEditor(blank({ id: 'mine', date: '2026-12-20', startTime: '17:30', blocks }), false);
    expect(screen.getByTestId('session-same-time')).toHaveTextContent('Another practice at the same time');
    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    cleanup();
    // A cancelled one, another time or no time: no note.
    for (const [date, startTime] of [['2026-12-21', '17:30'], ['2026-12-20', '18:00'], ['2026-12-20', '']]) {
      renderEditor(blank({ id: 'mine', date, startTime, blocks }), false);
      expect(screen.queryByTestId('session-same-time')).not.toBeInTheDocument();
      cleanup();
    }
  });

  /** @critical #28: the ticked drills are added in the list's order (a warm-up first, U12); no roles reach the practice. */
  it('"Pick drills for the theme" adds the ticked drills in list order, a warm-up first', () => {
    renderEditor(blank({ durationMinutes: 60 }));
    fireEvent.click(screen.getByTestId('session-suggest'));
    const sheet = screen.getByTestId('theme-practice');
    expect(within(sheet).getByRole('heading', { level: 2 })).toHaveTextContent('Pick drills for the theme');
    fireEvent.click(within(sheet).getAllByTestId('theme-practice-chip').find((b) => b.textContent === 'passing') as HTMLElement);
    const categories = new Map([...mockDrills, ...getStarterDrills('en')].map((d) => [d.id, d.category]));
    const ticked = within(sheet)
      .getAllByTestId('theme-practice-item')
      .filter((r) => (within(r).getByTestId('theme-practice-tick') as HTMLInputElement).checked)
      .map((r) => ({ name: within(r).getByTestId('theme-practice-name').textContent, warmup: categories.get(r.getAttribute('data-drill-id') ?? '') === 'warmup' }));
    expect(ticked.length).toBeGreaterThan(1);
    fireEvent.click(within(sheet).getByTestId('theme-practice-apply'));
    expect(screen.queryByTestId('theme-practice')).not.toBeInTheDocument();
    const expected = [...ticked.filter((x) => x.warmup), ...ticked.filter((x) => !x.warmup)].map((x) => x.name);
    expect(screen.getAllByTestId('block-name').map((n) => n.textContent)).toEqual(expected);
  });

  /** @critical Owner 2026-12-07: with harjoitteet already there the list skips them, fills what is left and appends. */
  it('with harjoitteet already in the practice: shown as already in it, the rest of the length filled, appended at the end', () => {
    renderEditor(blank({ durationMinutes: 80, blocks: act3([30]) }), false);
    // Put a theme-matching starter in the practice first.
    fireEvent.click(screen.getByTestId('session-suggest'));
    let sheet = screen.getByTestId('theme-practice');
    fireEvent.click(within(sheet).getAllByTestId('theme-practice-chip').find((b) => b.textContent === 'passing') as HTMLElement);
    const first = within(sheet).getAllByTestId('theme-practice-item')[0];
    const firstId = first.getAttribute('data-drill-id');
    const firstName = within(first).getByTestId('theme-practice-name').textContent;
    // Only the first ticked.
    if (!(within(first).getByTestId('theme-practice-tick') as HTMLInputElement).checked) fireEvent.click(first);
    for (const r of within(sheet).getAllByTestId('theme-practice-item')) {
      const box = within(r).getByTestId('theme-practice-tick') as HTMLInputElement;
      if (box.checked && r !== first) fireEvent.click(box);
    }
    fireEvent.click(within(sheet).getByTestId('theme-practice-apply'));
    expect(screen.getAllByTestId('block-name').map((n) => n.textContent)).toEqual(['Harjoite 1', firstName]);
    const before = blocksTotal();

    // Open again: the one already there is shown, cannot be ticked, and is not added twice.
    fireEvent.click(screen.getByTestId('session-suggest'));
    sheet = screen.getByTestId('theme-practice');
    const again = within(sheet).getAllByTestId('theme-practice-item').find((r) => r.getAttribute('data-drill-id') === firstId) as HTMLElement;
    expect(again).toHaveAttribute('data-in-practice', 'true');
    const box = within(again).getByTestId('theme-practice-tick') as HTMLInputElement;
    expect(box).toBeDisabled();
    expect(box.checked).toBe(false);
    expect(within(again).getByTestId('theme-practice-meta')).toHaveTextContent('already in the practice session');
    // The footer counts the practice's own minutes too; the pre-tick fits what is left.
    const footer = within(sheet).getByTestId('theme-practice-total').textContent ?? '';
    const [, totalText] = /· (\d+) \/ 80 min$/.exec(footer) ?? [];
    expect(Number(totalText)).toBeGreaterThan(before);
    expect(Number(totalText)).toBeLessThanOrEqual(80);
    const tickedNames = within(sheet)
      .getAllByTestId('theme-practice-item')
      .filter((r) => (within(r).getByTestId('theme-practice-tick') as HTMLInputElement).checked)
      .map((r) => within(r).getByTestId('theme-practice-name').textContent);
    expect(tickedNames).not.toContain(firstName);
    fireEvent.click(within(sheet).getByTestId('theme-practice-apply'));
    const names = screen.getAllByTestId('block-name').map((n) => n.textContent);
    expect(names.slice(0, 2)).toEqual(['Harjoite 1', firstName]);
    // Appended at the end (in list order, a ticked warm-up first among them, U12).
    expect([...names.slice(2)].sort()).toEqual([...tickedNames].sort());
    expect(names.filter((n) => n === firstName)).toHaveLength(1);
  });
});

describe('SessionEditor: Ryhmissä hidden', () => {
  beforeEach(() => {
    mockGroups.on = false;
  });
  afterEach(() => {
    mockGroups.on = true;
  });

  /** @critical */
  it('offers "+ Drill", "Break" and "Pick drills for the theme"; no groups, warm-up or expected count', () => {
    renderEditor(blank());
    expect(screen.getByTestId('session-no-blocks')).toHaveTextContent('Start from the theme or add drills one at a time.');
    const suggest = screen.getByTestId('session-suggest');
    const add = screen.getByTestId('add-drill');
    expect(add).toHaveTextContent('Drill');
    expect(screen.getByTestId('add-break')).toHaveTextContent('Break');
    // r5: the add buttons sit in the list; the theme list is a quiet link under it.
    expect(add.compareDocumentPosition(suggest) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Not amber (X3): the screen's one primary is Save.
    expect(suggest.className).not.toContain('s1-primary');
    expect(screen.getByTestId('session-save').className).toContain('s1-primary');
    expect(screen.queryByTestId('add-groups')).not.toBeInTheDocument();
    expect(screen.queryByTestId('add-warmup')).not.toBeInTheDocument();
    expect(screen.queryByTestId('session-expected')).not.toBeInTheDocument();
    // With a harjoite in the practice the theme list stays (owner 2026-12-07: it adds to the end).
    fireEvent.click(add);
    fireEvent.click(screen.getAllByTestId('drill-picker-starter')[0]);
    const after = screen.getByTestId('session-suggest');
    expect(after).toBeEnabled();
    expect(screen.queryByTestId('session-no-blocks')).not.toBeInTheDocument();
  });

  /** @critical An old groups part (converted from stations) is kept, shown, editable as harjoitteet and removable. */
  it('an existing groups part shows its harjoitteet and groups, edits a harjoite and can be removed', async () => {
    mockSettings.levels = [{ id: 'lvl_1', name: 'Kilpa' }];
    const old = session({
      expectedCount: 30,
      blocks: [
        session().blocks[1],
        {
          ...(session().blocks[2] as Extract<TrainingSession['blocks'][number], { type: 'groups' }>),
          groups: [
            { id: 'g1', name: 'Leijonat', playerIds: ['p1', 'p2'], coachIds: ['c1'], levelId: 'lvl_1' },
            { id: 'g2', name: 'Karhut', playerIds: ['p3'], coachIds: [] },
            { id: 'g3', playerIds: ['p4'], coachIds: [] },
          ],
        },
      ],
    });
    const { onSave } = renderEditor(old, false);
    expect(blockTypes()).toEqual(['activity', 'groups']);
    const part = screen.getAllByTestId('session-block')[1];
    expect(within(part).getByTestId('groups-part-legacy')).toBeInTheDocument();
    expect(within(part).getAllByTestId('station')).toHaveLength(3);
    expect(within(part).getAllByTestId('station-edit')).toHaveLength(3);
    // The groups and their players are shown, not their coaches or levels.
    const groups = within(part).getAllByTestId('group-summary-item');
    expect(groups[0]).toHaveTextContent('Leijonat · 2');
    expect(groups[0]).not.toHaveTextContent('Kilpa');
    expect(groups[0]).not.toHaveTextContent('Ville');
    for (const id of ['group-model-same', 'station-coaches', 'rotation-table', 'edit-groups', 'group-sizing', 'station-count', 'level-variants-toggle', 'part-add-library']) {
      expect(within(part).queryByTestId(id)).not.toBeInTheDocument();
    }
    expect(screen.queryByTestId('level-variants-toggle')).not.toBeInTheDocument();

    // A harjoite of the part is still edited in place.
    fireEvent.change(within(part).getAllByTestId('station-title')[0], { target: { value: 'Maalinteko' } });

    // Remove the part: the rest stays.
    fireEvent.click(within(part).getByTestId('block-remove'));
    expect(blockTypes()).toEqual(['activity']);
    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    const saved: TrainingSession = onSave.mock.calls[0][0];
    expect(saved.blocks.map((b) => b.id)).toEqual(['b_act']);
    // Nothing else is dropped: the stored expected count stays.
    expect(saved.expectedCount).toBe(30);
  });

  it('an existing groups part is saved as it was when only its harjoite changes', async () => {
    const old = session({ blocks: [session().blocks[2]] });
    const { onSave } = renderEditor(old, false);
    fireEvent.change(screen.getAllByTestId('station-title')[0], { target: { value: 'Maalinteko' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    const block = onSave.mock.calls[0][0].blocks[0];
    expect(block).toMatchObject({ type: 'groups', model: 'rotate', rotationMinutes: 8 });
    expect(block.drills[0]).toMatchObject({ title: 'Maalinteko', coachIds: ['personnel_1'] });
    expect(block.groups).toHaveLength(3);
  });

  it('the training settings have no levels', async () => {
    mockSettings.levels = [{ id: 'lvl_1', name: 'Kilpa' }];
    render(<TrainingHomePanel t={mockT as unknown as TFunction} />);
    await openLazy(() => fireEvent.click(screen.getByTestId('training-settings-row')));
    const sheet = await screen.findByTestId('training-settings');
    expect(within(sheet).getByTestId('settings-attendance')).toBeInTheDocument();
    expect(within(sheet).queryByTestId('settings-level')).not.toBeInTheDocument();
    expect(within(sheet).queryByTestId('settings-player')).not.toBeInTheDocument();
    // One setting, saved on the tap: no Save button (X6), and the hint does not mention groups (H3).
    expect(within(sheet).queryByTestId('settings-save')).not.toBeInTheDocument();
    expect(sheet).toHaveTextContent('Mark who is here in the open practice session.');
    expect(sheet).not.toHaveTextContent(/groups/i);
    await act(async () => {
      fireEvent.click(within(sheet).getByTestId('settings-attendance'));
    });
    // Only the switch is written: the stored levels are left as they are.
    expect(mockUpdateSettings).toHaveBeenCalledTimes(1);
    expect(mockUpdateSettings.mock.calls[0][0]).toEqual({ attendanceEnabled: true });
  });
});

describe('Harjoitus kuvasta (AI): a practice from a photo of a written plan', () => {
  const t = mockT as unknown as TFunction;
  const CROPPED = 'data:image/jpeg;base64,UExBTg==';
  const fetchMock = jest.fn();
  const connect = () => {
    setLabsEnabled(true);
    acceptAiConsent();
    setAiProviderKey('sk-proj-planuitest5678');
  };
  const starter = getStarterDrills('fi')[0];
  const answer = {
    title: 'Syöttöpeli ja vapaaksi juokseminen',
    date: '2026-12-14',
    startTime: '17:30',
    note: 'Kuvassa oli myös maalivahtien osuus, jota ei luettu.',
    blocks: [
      { start: '17:30', minutes: null, name: 'Lämmittely', description: null, coachingPoints: [], match: 's1', newDrill: null },
      { start: '17:45', minutes: 20, name: 'Passing square', description: null, coachingPoints: [], match: 'o1', newDrill: null },
      {
        start: null,
        minutes: 25,
        name: 'Pienpeli 4v4',
        description: null,
        coachingPoints: [],
        match: 'x77',
        newDrill: { name: 'Pienpeli 4v4', category: 'game', description: 'Kaksi pikkumaalia kummallakin.', coachingPoints: ['Leveys'], easier: null, harder: null, diagram: null },
      },
    ],
  };
  const ok = () => ({
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content: JSON.stringify(answer) }, finish_reason: 'stop' }], usage: { prompt_tokens: 5000, completion_tokens: 2000 } }),
  });

  beforeEach(() => {
    localStorage.clear();
    window.localStorage.setItem('matchops.training.panelMode', 'list');
    resetAiProviderStateForTests();
    primeAccountModelIdsForTests(null);
    global.fetch = fetchMock as unknown as typeof fetch;
    fetchMock.mockReset();
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      return this.getAttribute('data-testid') === 'practice-photo-picker-preview'
        ? ({ clearRect: jest.fn(), drawImage: jest.fn() } as unknown as CanvasRenderingContext2D)
        : null;
    } as unknown as typeof HTMLCanvasElement.prototype.getContext);
    mockLoadPhoto.mockImplementation(async () => ({ canvas: {}, width: 900, height: 1200 }));
    mockExportCropped.mockImplementation(() => ({ dataUrl: CROPPED, w: 900, h: 1200 }));
  });
  afterEach(() => {
    jest.restoreAllMocks();
    setLabsEnabled(false);
  });

  const openSheet = async () => {
    render(<TrainingHomePanel t={t} locale="fi" />);
    fireEvent.click(screen.getByTestId('training-new-session'));
    await openLazy(() => fireEvent.click(screen.getByTestId('training-new-from-photo')));
    expect(await screen.findByTestId('practice-photo')).toBeInTheDocument();
  };
  const pickPhoto = async () => {
    await act(async () => {
      fireEvent.change(screen.getByTestId('practice-photo-picker-input-gallery'), {
        target: { files: [new File([new Uint8Array([0xff, 0xd8])], 'plan.jpg', { type: 'image/jpeg' })] },
      });
    });
  };

  /** @critical labs-only: the entry exists only with the AI connected (labs + consent + key). */
  it('the entry sits beside "From a theme" in the new-session sheet only while the AI is connected', () => {
    const view = render(<TrainingHomePanel t={t} />);
    fireEvent.click(screen.getByTestId('training-new-session'));
    expect(screen.getByTestId('training-new-from-theme')).toBeInTheDocument();
    expect(screen.queryByTestId('training-new-from-photo')).not.toBeInTheDocument();
    view.unmount();
    connect();
    render(<TrainingHomePanel t={t} />);
    fireEvent.click(screen.getByTestId('training-new-session'));
    expect(screen.getByTestId('training-new-from-photo')).toHaveTextContent('From a photo (AI)');
    // Round 2 wording.
    expect(screen.getByTestId('training-new-from-photo')).toHaveTextContent('Take a photo of your plan and the AI makes a practice session');
  });

  /** Round 2: while the AI reads the plan, a centred card over the screen with Cancel (never below the fold). */
  it('reading the plan shows a card over the screen; Cancel takes it away and keeps the sheet', async () => {
    connect();
    fetchMock.mockImplementation(() => new Promise(() => {}));
    await openSheet();
    await pickPhoto();
    await act(async () => {
      fireEvent.click(screen.getByTestId('practice-photo-send'));
    });
    expect(screen.getByRole('alertdialog', { name: 'AI is reading the plan' })).toContainElement(screen.getByTestId('practice-photo-elapsed'));
    expect(screen.getByTestId('practice-photo-elapsed')).toHaveTextContent(/^0 s \(can take up to \d+ s\)$/);
    expect(screen.getByTestId('practice-photo-sending-overlay').parentElement).toBe(document.body);
    await act(async () => {
      fireEvent.click(screen.getByTestId('practice-photo-cancel'));
    });
    expect(screen.queryByTestId('practice-photo-sending')).not.toBeInTheDocument();
    expect(screen.getByTestId('practice-photo')).toBeInTheDocument();
  });

  /** @critical the practice opens in the session editor prefilled and UNSAVED: matches as references, new drills practice-only. */
  it('sends only the cropped photo with the catalogue and opens the practice editor prefilled', async () => {
    connect();
    fetchMock.mockResolvedValue(ok());
    await openSheet();
    expect(screen.getByTestId('practice-photo-send')).toBeDisabled();
    expect(screen.getByTestId('practice-photo-picker-privacy')).toHaveTextContent('Crop out names and faces');
    await pickPhoto();
    expect(screen.getByTestId('practice-photo-model')).toHaveTextContent(/about \$\d+\.\d\d on your account/);
    // Polish #9: the model and the dollars sit behind "Details"; the face says the price in words.
    expect(screen.getByTestId('practice-photo-cost-details')).toContainElement(screen.getByTestId('practice-photo-model'));
    expect(screen.getByTestId('practice-photo-cost-cost')).toHaveTextContent(/^Estimated price: /);
    await act(async () => {
      fireEvent.click(screen.getByTestId('practice-photo-send'));
    });
    expect(await screen.findByTestId('session-editor')).toBeInTheDocument();

    const body = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body));
    const user = body.messages[1].content as { type: string; text?: string; image_url?: { url: string; detail: string } }[];
    expect(user.filter((p) => p.type === 'image_url')).toEqual([{ type: 'image_url', image_url: { url: CROPPED, detail: 'high' } }]);
    const catalogue = user[1].text!;
    expect(catalogue).toContain(`s1 | ${starter.name}`);
    expect(catalogue).toContain('o1 | Passing square');
    expect(catalogue).not.toContain('drill_');

    expect(screen.queryByTestId('practice-photo')).not.toBeInTheDocument();
    expect(screen.getByTestId('session-ai-draft-note')).toHaveTextContent('Made by AI from your photo.');
    expect(screen.getByTestId('session-ai-counts')).toHaveTextContent('Drills you have: 2 · new for this practice session: 1 · 1 unclear parts were left out');
    expect(screen.getByTestId('session-ai-note')).toHaveTextContent('maalivahtien osuus');
    openSettings();
    expect(screen.getByLabelText('Date')).toHaveValue('2026-12-14');
    fireEvent.click(screen.getByTestId('session-settings-done'));
    expect(screen.getAllByTestId('session-block')).toHaveLength(3);
    expect(screen.getByTestId('session-editor')).toHaveTextContent(starter.name);
    expect(screen.getByTestId('session-editor')).toHaveTextContent('Pienpeli 4v4');
    expect(mockSave).not.toHaveBeenCalled();

    // Leaving asks first: the draft is unsaved work.
    fireEvent.click(screen.getByTestId('session-cancel'));
    expect(screen.getByText('Discard this practice session?')).toBeInTheDocument();
  });

  it('a failure says why and keeps the photo for one retry; a crop too large is not sent', async () => {
    connect();
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: '{"title":"x","bl' }, finish_reason: 'length' }], usage: { prompt_tokens: 1, completion_tokens: 12000 } }),
    });
    await openSheet();
    await pickPhoto();
    await act(async () => {
      fireEvent.click(screen.getByTestId('practice-photo-send'));
    });
    await waitFor(() => expect(screen.getByTestId('practice-photo-error')).toHaveAttribute('data-failure', 'cutOff'));
    expect(screen.getByTestId('practice-photo-error')).toHaveTextContent('cut off before the practice session was complete');
    expect(screen.getByTestId('practice-photo-picker-preview')).toBeInTheDocument();

    const { PhotoError } = jest.requireActual('../photoImage');
    mockExportCropped.mockImplementationOnce(() => {
      throw new PhotoError('tooLarge');
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('practice-photo-retry'));
    });
    expect(screen.getByTestId('practice-photo-error')).toHaveAttribute('data-failure', 'photoTooLarge');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('SessionEditor r5: the timeline editor', () => {
  const row = (id: string, minutes: number, extra: Partial<TrainingSession['blocks'][number]> = {}) =>
    ({ id, type: 'activity', phase: 'main', minutes, drillId: null, title: `Harjoite ${id}`, description: 'Ohje', ...extra }) as TrainingSession['blocks'][number];

  /** @critical the summary card: the day and the clock range from the start and the length; the sticky bar's balance. */
  it('summary: "Tue 15.12. · 17:30–19:00"; the bar says the total, the length and the free minutes', () => {
    renderEditor(blank({ date: '2026-12-15', startTime: '17:30', durationMinutes: 90, blocks: [row('a', 40), row('b', 45)] }), false);
    expect(screen.getByTestId('session-when').textContent).toMatch(/15.* · 17:30–19:00$/);
    expect(screen.getByTestId('session-blocks-total')).toHaveTextContent('85 / 90 min');
    expect(screen.getByTestId('session-total-minutes')).toHaveTextContent('85 / 90 min');
    expect(screen.getByTestId('session-balance')).toHaveTextContent('5 min free');
    expect(screen.getByTestId('session-save')).toHaveTextContent('Save');
  });

  it('each row shows its clock time; "Break" adds a 5-minute break (blue, no drill to open) at the end', async () => {
    const { onSave } = renderEditor(blank({ startTime: '17:30', blocks: [row('a', 20)] }), false);
    fireEvent.click(screen.getByTestId('add-break'));
    const rows = screen.getAllByTestId('session-block');
    expect(rows[1]).toHaveAttribute('data-phase', 'break');
    expect(within(rows[1]).getByTestId('block-kind')).toHaveTextContent('17:50');
    expect(within(rows[1]).getByTestId('block-name')).toHaveTextContent('Drinks break');
    // A break is not a drill: no "Ei harjoitetta", no drill editor.
    expect(rows[1]).not.toHaveAttribute('data-no-drill');
    expect(within(rows[1]).queryByTestId('block-edit')).not.toBeInTheDocument();
    expect(within(rows[1]).getByTestId('block-minutes')).toHaveDisplayValue('5');
    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    const saved = onSave.mock.calls[0][0] as TrainingSession;
    expect(saved.blocks[1]).toMatchObject({ type: 'activity', phase: 'break', minutes: 5, drillId: null });
    expect((saved.blocks[1] as { title?: string }).title).toBeUndefined();
  });

  it('a row with no drill is amber; "From the library" puts the drill in its place and keeps its minutes', async () => {
    const { onSave } = renderEditor(blank({ startTime: '17:30', blocks: [row('a', 20), row('empty', 25, { title: undefined, description: undefined })] }), false);
    const empty = screen.getAllByTestId('session-block')[1];
    expect(empty).toHaveAttribute('data-no-drill');
    expect(within(empty).getByTestId('block-kind')).toHaveTextContent('17:50 · 25 min to fill');
    expect(within(empty).getByTestId('block-name')).toHaveTextContent('No drill');
    // Without the AI only the library.
    expect(within(empty).queryByTestId('row-funnel-generate')).not.toBeInTheDocument();
    fireEvent.click(within(empty).getByTestId('block-pick-drill'));
    fireEvent.click(within(screen.getByTestId('drill-picker')).getByTestId('drill-picker-shelf-all'));
    fireEvent.click(within(screen.getByTestId('drill-picker')).getAllByTestId('drill-picker-item')[0]);
    const filled = screen.getAllByTestId('session-block')[1];
    expect(filled).not.toHaveAttribute('data-no-drill');
    expect(within(filled).getByTestId('block-name')).toHaveTextContent('Passing square');
    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    const saved = onSave.mock.calls[0][0] as TrainingSession;
    expect(saved.blocks).toHaveLength(2);
    expect(saved.blocks[1]).toMatchObject({ id: 'empty', drillId: 'drill_2', minutes: 25 });
  });

  it('a tap on a harjoite row opens it in the drill editor', () => {
    renderEditor(blank({ blocks: [row('a', 20)] }), false);
    fireEvent.click(screen.getByTestId('block-edit'));
    expect(screen.getByTestId('drill-editor')).toBeInTheDocument();
  });

  it('"Last time:" shows the note of the latest earlier practice, not a later one', () => {
    mockSessions = [
      session({ id: 'old', date: '2026-12-01', nextNote: 'Vanha muistiinpano' }),
      session({ id: 'prev', date: '2026-12-08', nextNote: 'Haltuunotot heikommalla jalalla' }),
      session({ id: 'later', date: '2026-12-20', nextNote: 'Myöhempi' }),
    ];
    renderEditor(blank({ id: 'this', date: '2026-12-15' }));
    expect(screen.getByTestId('session-last-note')).toHaveTextContent('Last time: Haltuunotot heikommalla jalalla');
  });

  it('the share button shares the practice once it has harjoitteet', () => {
    renderEditor(blank());
    expect(screen.queryByTestId('session-share')).not.toBeInTheDocument();
    cleanup();
    renderEditor(blank({ blocks: [row('a', 20)] }), false);
    expect(screen.getByTestId('session-share')).toBeInTheDocument();
  });
});

/**
 * Treenit back fix (owner 2026-12-11): every internal step is its own back
 * layer - one back = one step, never an app exit, never a lost edit.
 * (jsdom cannot reproduce an Android WebView dropping a history push; these
 * check the routing of each back.)
 */
describe('Treenit: the device back, one step at a time', () => {
  const t = mockT as unknown as TFunction;
  const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  /**
   * Lets the hook's deferred work and jsdom's history traversal land. It waits on the hook's own
   * state (__historyBusyForTests: no re-arm / retire / top-up timer, none of its traversals in
   * flight), one task turn at a time, plus one quiet turn. A fixed count of turns (4) was not
   * enough under load: the settings test below then went on while a retire traversal was still
   * in flight and failed now and then ("Discard changes?" never showed). A chain that never
   * settles fails here, with a clear message.
   */
  const settle = () =>
    act(async () => {
      let quiet = 0;
      for (let turn = 0; quiet < 2; turn += 1) {
        if (turn > 200) throw new Error('settle: the back hook still has history work pending after 200 task turns');
        await nextTask();
        quiet = __historyBusyForTests() ? 0 : quiet + 1;
      }
    });
  // A real traversal of jsdom's history (not a bare popstate): the entries the
  // back stack pushes, retires and keeps in reserve stay in step with it (back guard).
  // It waits for the back's own popstate (jsdom fires it a task or two later), then settles.
  const deviceBack = async () => {
    await settle();
    await act(async () => {
      const popped = new Promise<void>((resolve) => window.addEventListener('popstate', () => resolve(), { once: true }));
      window.history.back();
      await popped;
    });
    await settle();
  };
  const drillBlock = { id: 'b1', type: 'activity' as const, phase: 'main' as const, minutes: 12, drillId: 'drill_1', title: 'Rondo 4v1' };

  /** T28 "D" @critical: back closes the set ⋯ first, then ends the selection; the editor stays until the last back. */
  it('session editor: back closes the set ⋯, then ends the selection, then the editor', async () => {
    const set = { rasti: { section: 's1', groups: 2 } };
    const { onClose } = renderEditor(blank({ blocks: [{ ...drillBlock, ...set }, { ...drillBlock, id: 'b2', title: 'Peli', ...set }] }), false);
    fireEvent.click(screen.getByTestId('rasti-set-menu'));
    expect(screen.getByTestId('rasti-unmark')).toBeInTheDocument();
    await deviceBack();
    expect(screen.queryByTestId('rasti-unmark')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('session-select'));
    fireEvent.click(screen.getAllByTestId('rasti-pick')[0]);
    await deviceBack();
    expect(screen.queryByTestId('selection-bar')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('session-block')).toHaveLength(2);
    expect(screen.getByTestId('session-editor')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await deviceBack();
    expect(onClose).toHaveBeenCalled();
  });

  /** @critical back with unsaved changes asks; back on the question keeps editing. */
  it('session editor: back with changes asks first; back on the question keeps editing; a clean editor closes', async () => {
    const { onClose } = renderEditor(blank(), false);
    fireEvent.click(screen.getByTestId('add-groups'));
    await deviceBack();
    expect(screen.getByRole('heading', { name: 'Discard changes?' })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await deviceBack();
    expect(screen.queryByRole('heading', { name: 'Discard changes?' })).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await deviceBack();
    expect(screen.getByRole('heading', { name: 'Discard changes?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('session editor: a clean editor closes on back', async () => {
    const { onClose } = renderEditor(blank({ blocks: [drillBlock] }), false);
    await deviceBack();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('session editor: back closes the ⋯ menu before the editor', async () => {
    const { onClose } = renderEditor(blank({ blocks: [drillBlock] }), false);
    fireEvent.click(screen.getByTestId('session-menu'));
    await deviceBack();
    expect(screen.queryByTestId('session-menu-list')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await deviceBack();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('"where does the change go": back cancels it and the drill editor stays open', async () => {
    renderEditor(blank({ blocks: [drillBlock] }));
    fireEvent.click(screen.getByTestId('block-edit'));
    fireEvent.change(screen.getByTestId('drill-name'), { target: { value: 'Rondo today' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    expect(screen.getByTestId('save-choice')).toBeInTheDocument();
    await deviceBack();
    expect(screen.queryByTestId('save-choice')).not.toBeInTheDocument();
    expect(screen.getByTestId('drill-editor')).toBeInTheDocument();
    expect(mockSaveDrill).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByTestId('drill-save')).toBeEnabled());
  });

  it('drill editor: back with changes asks; back on the question keeps editing', async () => {
    renderEditor(blank({ blocks: [drillBlock] }));
    fireEvent.click(screen.getByTestId('block-edit'));
    fireEvent.change(screen.getByTestId('drill-name'), { target: { value: 'Rondo today' } });
    await deviceBack();
    expect(screen.getByRole('heading', { name: 'Discard changes?' })).toBeInTheDocument();
    await deviceBack();
    expect(screen.queryByRole('heading', { name: 'Discard changes?' })).not.toBeInTheDocument();
    expect(screen.getByTestId('drill-editor')).toBeInTheDocument();
  });

  /**
   * Owner 2026-12-11: a practice left running with back shows "Treeni käynnissä ·
   * 14:32" on the Treenit tab and on Home (both layouts); a tap reopens the card
   * in run mode.
   * @critical
   */
  it.each([
    ['the Treenit tab', 'treenit-running-practice', () => <TrainingHomePanel t={t} />],
    ['Home', 'home-running-practice', () => <TrainingWeekStrip t={t} locale="en" nextGame={null} />],
    ['the basic Home', 'home-running-practice', () => <NextTrainingCard t={t} locale="en" />],
    ['Home during onboarding', 'home-running-practice', () => <HomeRunningPracticeChip t={t} />],
  ])('a running practice shows its chip on %s; a tap opens the card in run mode', async (_where, testId, ui) => {
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    mockSessions = [session({ id: 'ts_run', date: today, startTime: '23:59', theme: 'Syötöt' })];
    const startedAt = Date.now() - 2 * 60_000 - 5_000; // the 10 min warm-up, 2:05 in
    window.localStorage.setItem('matchops.training.timer.ts_run', JSON.stringify({ blockIndex: 0, startedAt, runStartedAt: startedAt, done: [] }));
    try {
      render(ui());
      const chip = screen.getByTestId(testId);
      expect(chip).toHaveAttribute('data-kind', 'running');
      expect(chip.textContent).toMatch(/Practice running · 7:5\d/);
      await openLazy(() => fireEvent.click(chip));
      expect(await screen.findByTestId('practice-run')).toBeInTheDocument();
    } finally {
      window.localStorage.removeItem('matchops.training.timer.ts_run');
    }
  });

  /**
   * Owner D2 (final review S3): the app-wide guard (AppRunBackGuard, rendered by the start screen)
   * asks the Treenit panel to reopen the running practice on back; here with the panel itself.
   * The tabs and the basic layout are covered in StartScreen.test.tsx.
   * @critical
   */
  it('a running practice: back at the Treenit root reopens the run view, round after round', async () => {
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    mockSessions = [session({ id: 'ts_run', date: today, startTime: '23:59', theme: 'Syötöt' })];
    const startedAt = Date.now() - 2 * 60_000 - 5_000;
    window.localStorage.setItem('matchops.training.timer.ts_run', JSON.stringify({ blockIndex: 0, startedAt, runStartedAt: startedAt, done: [] }));
    try {
      render(
        <>
          <TrainingHomePanel t={t} />
          <AppRunBackGuard onReopen={() => undefined} />
        </>,
      );
      await waitFor(() => expect(screen.getByTestId(/running-practice$/)).toHaveAttribute('data-kind', 'running'));
      expect(screen.queryByTestId('practice-run')).not.toBeInTheDocument();
      await deviceBack();
      expect(await screen.findByTestId('practice-run')).toBeInTheDocument();
      await deviceBack();
      await waitFor(() => expect(screen.queryByTestId('practice-run')).not.toBeInTheDocument());
      await deviceBack();
      expect(await screen.findByTestId('practice-run')).toBeInTheDocument();
    } finally {
      window.localStorage.removeItem('matchops.training.timer.ts_run');
    }
  });

  it('no run on this device: no chip', () => {
    mockSessions = [session({ id: 'ts_run', theme: 'Syötöt' })];
    render(<TrainingHomePanel t={t} />);
    expect(screen.queryByTestId('treenit-running-practice')).not.toBeInTheDocument();
  });

  /** Owner 2026-12-11: "Pelaajamäärä" on its own line, the two steppers side by side at full width (no overflow at 412 px). */
  it('drill editor: the player count label sits above two full-width steppers', () => {
    renderEditor(blank({ blocks: [drillBlock] }));
    fireEvent.click(screen.getByTestId('block-edit'));
    const row = screen.getByTestId('drill-players-row');
    expect(row).toHaveClass('flex-col');
    const group = within(row).getByRole('group');
    expect(group).toHaveClass('w-full');
    const wells = [screen.getByTestId('drill-players-min'), screen.getByTestId('drill-players-max')].map((input) => input.parentElement!);
    // flex-1!, not flex-1: the pill's own flex-none wins over a plain flex-1 in the built CSS.
    wells.forEach((well) => expect(well).toHaveClass('flex-1!', 'min-w-0'));
  });

  /** @critical owner 2026-12-11: Treenien asetukset asks before dropping unsaved changes; clean just closes. */
  it('training settings: unsaved slot changes ask on back and on X; clean closes', async () => {
    render(<TrainingHomePanel t={t} />);
    await openLazy(() => fireEvent.click(screen.getByTestId('training-settings-row')));
    let sheet = await screen.findByTestId('training-settings');
    fireEvent.click(within(sheet).getByTestId('settings-slot-add'));
    // Opening the form alone is no change.
    await deviceBack();
    expect(screen.queryByTestId('training-settings')).not.toBeInTheDocument();

    await openLazy(() => fireEvent.click(screen.getByTestId('training-settings-row')));
    sheet = await screen.findByTestId('training-settings');
    fireEvent.click(within(sheet).getByTestId('settings-slot-add'));
    fireEvent.change(within(sheet).getByTestId('slot-start'), { target: { value: '18:00' } });
    await deviceBack();
    // Wait for the dialog: the back is a history event, and a loaded machine can take more than one settle.
    expect(await screen.findByRole('heading', { name: 'Discard changes?' })).toBeInTheDocument();
    await deviceBack(); // = Keep editing
    expect(screen.queryByRole('heading', { name: 'Discard changes?' })).not.toBeInTheDocument();
    expect(screen.getByTestId('training-settings')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(await screen.findByRole('heading', { name: 'Discard changes?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(screen.queryByTestId('training-settings')).not.toBeInTheDocument());
    expect(mockUpdateSettings).not.toHaveBeenCalled();
  });
});

/**
 * T30 (owner 2026-12-19): a rasti set's ⋯ menu opened off the screen's left edge and was clipped when
 * the header wrapped (⋯ at the left). It is now right-aligned to ⋯ and clamped inside the screen.
 * @edge-case
 */
describe('placeSetMenu (T30)', () => {
  const rect = (left: number, top: number, width: number, height: number) =>
    ({ left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
  function place(buttonLeft: number, buttonTop: number, viewport: { w: number; h: number }, menu = { w: 280, h: 64 }) {
    Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: viewport.w });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: viewport.h });
    const button = document.createElement('button');
    document.body.appendChild(button);
    button.getBoundingClientRect = () => rect(buttonLeft, buttonTop, 44, 44);
    const el = document.createElement('div');
    Object.defineProperty(el, 'offsetWidth', { value: menu.w });
    Object.defineProperty(el, 'offsetHeight', { value: menu.h });
    const result = placeSetMenu(button, el);
    button.remove();
    return { ...result, screenLeft: buttonLeft + result.left };
  }
  const innerHeight = window.innerHeight;
  afterEach(() => {
    delete (document.documentElement as unknown as { clientWidth?: number }).clientWidth;
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: innerHeight });
  });

  it('⋯ at the right: right-aligned to ⋯', () => {
    const p = place(360, 200, { w: 412, h: 915 });
    expect(p.screenLeft).toBe(360 + 44 - 280);
    expect(p.above).toBe(false);
  });

  it('⋯ at the left (a wrapped header, 360 px, large text): clamped 8 px from the left edge, never off-screen', () => {
    for (const w of [360, 412]) {
      const p = place(165, 200, { w, h: 740 });
      expect(p.screenLeft).toBe(8);
      expect(p.screenLeft + 280).toBeLessThanOrEqual(w - 8);
    }
  });

  it('a narrow screen keeps the right margin too', () => {
    const p = place(250, 200, { w: 290, h: 740 }, { w: 258, h: 64 });
    expect(p.screenLeft).toBeGreaterThanOrEqual(8);
    expect(p.screenLeft + 258).toBeLessThanOrEqual(290 - 8);
  });

  it('opens above ⋯ when there is no room below', () => {
    expect(place(300, 700, { w: 412, h: 740 }).above).toBe(true);
    expect(place(300, 100, { w: 412, h: 740 }).above).toBe(false);
  });
});

/**
 * Verifier (r36): an overdue pause on the Home / Treenit row looked like the ordinary running row
 * (amber too). It takes the status line's overdue look; the words stay "paused" (owner 2026-12-19:
 * paused or not, no "still").
 * @edge-case
 */
describe('RunningPracticeChip: the overdue pause is clearly its own state', () => {
  const t = mockT as unknown as TFunction;
  const run = (paused?: { seconds: number; overdue: boolean }) => ({ kind: 'running' as const, session: session({ id: 's1' }), remainingSeconds: 300, paused });
  const chip = () => screen.getByTestId('running-practice-chip');

  it('running, paused and overdue each read and look different', () => {
    const view = render(<RunningPracticeChip t={t} live={run()} onOpen={jest.fn()} />);
    const runningClass = chip().className;
    expect(chip()).toHaveTextContent('Practice running · 5:00');
    view.rerender(<RunningPracticeChip t={t} live={run({ seconds: 70, overdue: false })} onOpen={jest.fn()} />);
    expect(chip()).toHaveTextContent('Practice paused 1:10');
    expect(chip()).toHaveAttribute('data-paused', 'true');
    view.rerender(<RunningPracticeChip t={t} live={run({ seconds: 200, overdue: true })} onOpen={jest.fn()} />);
    expect(chip()).toHaveTextContent('Practice paused 3:20');
    expect(chip()).not.toHaveTextContent(/still|running/);
    expect(chip()).toHaveAttribute('data-paused', 'overdue');
    expect(chip().className).not.toBe(runningClass);
    expect(chip().className).toContain('ring-2');
    expect(chip().querySelector('.text-action')).not.toBeNull();
  });
});
