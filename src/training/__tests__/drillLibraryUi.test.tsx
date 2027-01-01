import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { drill, session } from '../../../tests/fixtures/training';
import DrillLibrary from '../DrillLibrary';
import { matchCapsuleButtonStyle } from '@/styles/modalStyles';
import DrillDiagramEditor, {
  EDITOR_THEME_COLOR,
  LONG_PRESS_MS,
  PITCH_BORROW,
  SHEET_ROW_PX,
  capsuleMode,
  fitEditorPitch,
  peekItemWidth,
  planEditorLayout,
  sheetHeightFor,
  SHEET_GRIP_PX,
  SHEET_EDGE_BUDGET_PX,
  PICKER_COLORS,
  pickerColorOf,
  selectionLift,
  menuPlace,
  editorMargins,
  SNAP_MODE_KEY,
  readSnapMode,
} from '../DrillDiagramEditor';
import DrillDiagramBoard, { DisplayBoard, DrillDiagramThumb, FramedDrillThumb, boardDiscRadius, displayLinesInset, framedBoardBox, linesCentreShift } from '../DrillDiagramBoard';
import TrainingModal from '../TrainingModal';
import { TRAINING_FOR_EVERYONE, isTrainingVisible } from '../feature';
import DrillEditor from '../DrillEditor';
import { diagramAtFrame, diagramAspect, displayAspect, displayTurned } from '../diagram';
import { FUTSAL_FIELD_CONFIG } from '@/config/fieldConfigs';
import { FORM_CARD_FRAME, ZOOM_FIT, boardToBox, boxToBoard, clampView, fitBoard, formCardFit, formPictureFit, pinchView, viewWindow } from '../DiagramFullscreen';
import { FEATURE_VIDEOS, featureVideoEmbedUrl } from '@/config/featureVideos';
import { drawDiagram } from '../sharePractice';
import { COLOR_HEX } from '../diagramShapes';
import { __resetModalHardwareBackForTests } from '@/hooks/useModalHardwareBack';
import { useHorizontalSwipe } from '@/hooks/useHorizontalSwipe';
import { DRILL_OBJECT_TYPES, courtOf, normalizeDrillDiagram, type Drill, type DrillDiagram, type TrainingSession } from '../types';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string | Record<string, unknown>, options?: Record<string, unknown>) => {
      const text = typeof fallback === 'string' ? fallback : key;
      const vars = typeof fallback === 'object' ? fallback : options;
      if (!vars) return text;
      return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(vars[name] ?? ''));
    },
  }),
}));

// Sentry's area tag while a Treenit surface is open (release monitoring): the global
// test double (src/setupTests.mjs) is already loaded, so read its setTag.
const mockSetTag = jest.requireMock<{ setTag: jest.Mock }>('@sentry/nextjs').setTag;

// The guide opened from the editor ("?", "Näin piirrät") reads the layout setting.
jest.mock('@/hooks/useAppLayout', () => ({ useAppLayout: () => 'full' }));

const mockShowToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

/** An in-memory useDrills: the real hook is tested on its own (useDrills.test.tsx). */
let mockInitial: Drill[] = [];
const mockSave = jest.fn();
const mockRemove = jest.fn();
/** The coach's sports (owner r18): a test turns futsal on to see the Laji choices. */
let mockSports: { main: 'soccer' | 'futsal' } = { main: 'soccer' };
jest.mock('../useDrills', () => {
  const ReactActual = jest.requireActual<typeof import('react')>('react');
  return {
    useCoachSports: () => mockSports,
    useDrills: () => {
      const [drills, setDrills] = ReactActual.useState<Drill[]>(mockInitial);
      return {
        drills,
        isLoading: false,
        isError: false,
        save: async (d: Drill) => {
          const result = mockSave(d);
          if (result === null) return null;
          setDrills((list) => [d, ...list.filter((x) => x.id !== d.id)]);
          return d;
        },
        remove: async (id: string) => {
          mockRemove(id);
          setDrills((list) => list.filter((x) => x.id !== id));
          return true;
        },
      };
    },
  };
});

/** An in-memory useTrainingSessions ("Lisää harjoitustapahtumaan"): the real hook is tested on its own. */
let mockSessions: TrainingSession[] = [];
const mockSessionSave = jest.fn();
jest.mock('../useTrainingSessions', () => ({
  useTrainingSessions: () => ({
    sessions: mockSessions,
    isLoading: false,
    isError: false,
    save: (s: TrainingSession) => mockSessionSave(s),
    remove: jest.fn(),
    refetch: jest.fn(),
  }),
}));

/** The starred starter drills (fix C): an in-memory list; the real hook is tested on its own. */
let mockFavoriteStarters: string[] = [];
const mockToggleFavoriteStarter = jest.fn();
jest.mock('../useTrainingSettings', () => {
  const ReactActual = jest.requireActual<typeof import('react')>('react');
  return {
    useTrainingSettings: () => {
      const [favoriteStarters, setFavoriteStarters] = ReactActual.useState<string[]>(mockFavoriteStarters);
      return {
        favoriteStarters,
        toggleFavoriteStarter: async (id: string) => {
          const ok = (mockToggleFavoriteStarter(id) as boolean | undefined) ?? true;
          if (ok) setFavoriteStarters((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));
          return ok;
        },
      };
    },
  };
});

// jsdom has no PointerEvent: without one fireEvent.pointer* drops clientX / pointerId / isPrimary.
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

/**
 * The board as a 340 x 250 px picture (a half pitch at 340 px). Round 2: a half
 * pitch is always shown turned (goal on the right), so its box is 250 x 340 on
 * the screen; the helpers take the points in the picture's own pixels and
 * touch the screen where that point is shown (board (x, y) -> box (250 - y, x)).
 */
/** The board's box says whether it is shown turned (round 4: the zoom layer sits between the box and the board). */
const isTurned = (el: HTMLElement) => el.closest('[data-testid="drill-diagram-box"]')?.getAttribute('data-turned') === 'true';
const surface = () => {
  const el = screen.getByTestId('drill-diagram-surface');
  const turned = isTurned(el);
  const [w, h] = turned ? [250, 340] : [340, 250];
  el.getBoundingClientRect = () => ({ left: 0, top: 0, width: w, height: h, right: w, bottom: h, x: 0, y: 0, toJSON: () => ({}) });
  return el;
};
const onScreen = (el: HTMLElement, x: number, y: number) =>
  isTurned(el) ? { clientX: 250 - y, clientY: x } : { clientX: x, clientY: y };
/** A finger down and up on the same spot. */
const tapBoard = (x: number, y: number) => {
  const el = surface();
  fireEvent.pointerDown(el, { ...onScreen(el, x, y), pointerId: 1 });
  fireEvent.pointerUp(el, { ...onScreen(el, x, y), pointerId: 1 });
};
/** A finger pressed at one spot, moved through the points, lifted at the last one. */
const dragBoard = (from: [number, number], ...path: [number, number][]) => {
  const el = surface();
  fireEvent.pointerDown(el, { ...onScreen(el, from[0], from[1]), pointerId: 1 });
  for (const [x, y] of path) fireEvent.pointerMove(el, { ...onScreen(el, x, y), pointerId: 1 });
  const [lx, ly] = path[path.length - 1];
  fireEvent.pointerUp(el, { ...onScreen(el, lx, ly), pointerId: 1 });
};
/** The editor opens on the full screen (owner 2026-12-10: the form shows the picture as a preview only). */
const renderEditor = (ui: React.ReactElement) => {
  const result = render(ui);
  fireEvent.click(screen.getByTestId('diagram-fullscreen-open'));
  return result;
};
const lastDiagram = (onChange: jest.Mock) => onChange.mock.calls[onChange.mock.calls.length - 1][0] as DrillDiagram;
/**
 * Round 4: a tool as a coach picks it - on the magnet sheet (opened first if it is down to its row; owner r5:
 * every tool is on the sheet, no "Lisää…"). A selection's editor is closed first (it stands where the tools are).
 */
const pickTool = (tool: string) => {
  if (screen.queryByTestId('diagram-selection')) fireEvent.click(screen.getByTestId('diagram-done'));
  if (screen.queryByTestId('diagram-sheet-expand')) fireEvent.click(screen.getByTestId('diagram-sheet-expand'));
  fireEvent.click(screen.getByTestId(`diagram-tool-${tool}`));
};
/** Owner r5: the magnet row's order - the people, the ball and the markers, the equipment. */
const MAGNET_ORDER = [
  'playerA', 'playerB', 'playerN', 'gkA', 'gkB', 'coach',
  'ball', 'marker', 'cone', 'gate', 'cone_tall',
  'goal_small', 'goal', 'rebounder', 'bench', 'pole', 'corner_flag', 'hurdle', 'ladder', 'ring', 'mannequin', 'pin', 'balls',
];
const TILE_ORDER = ['pass', 'drib', 'run', 'text', 'zone_rect', 'zone_circle', 'zone_line', 'pen'];
/** The pitch bar's "..." menu, then one of its rows (#22). */
const fromActions = (testId: string) => {
  fireEvent.click(screen.getByTestId('diagram-actions-open'));
  fireEvent.click(within(screen.getByTestId('diagram-actions-menu')).getByTestId(testId));
};
/** The active phase's menu (r9): a tap on its number in the capsule, then the row. */
const fromPhaseMenu = (testId: string) => {
  if (!screen.queryByTestId('diagram-phase-menu')) fireEvent.click(document.querySelector('[data-testid="diagram-frame-cells"] [data-active="true"]') as HTMLElement);
  fireEvent.click(within(screen.getByTestId('diagram-phase-menu')).getByTestId(testId));
};

beforeEach(() => {
  window.localStorage.removeItem(SNAP_MODE_KEY);
  mockInitial = [];
  mockSessions = [];
  mockSessionSave.mockReset().mockImplementation(async (s: TrainingSession) => s);
  mockSave.mockReset().mockReturnValue(undefined);
  mockRemove.mockReset();
  mockShowToast.mockReset();
  mockFavoriteStarters = [];
  mockToggleFavoriteStarter.mockReset().mockReturnValue(true);
  mockSports = { main: 'soccer' };
});

describe('DrillDiagramEditor', () => {
  /** @critical tool, then taps on the board (select-and-place stays as an option). */
  it('places items with taps, draws an arrow with two taps, undoes and clears', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={null} onChange={onChange} />);
    // An empty board opens with the start card; "Start with an empty pitch" puts it away, Team A on.
    fireEvent.click(screen.getByTestId('diagram-start-blank'));
    expect(screen.queryByTestId('diagram-start')).not.toBeInTheDocument();
    expect(screen.getByTestId('diagram-tool-playerA')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('diagram-undo')).toBeDisabled();

    tapBoard(50, 200);
    tapBoard(100, 200);
    pickTool('playerB');
    tapBoard(150, 50);
    expect(screen.getAllByTestId('diagram-player').map((p) => p.getAttribute('data-side'))).toEqual(['A', 'A', 'B']);

    pickTool('pass');
    expect(screen.getByTestId('drill-diagram-hint')).toHaveTextContent('Drag from a player or the ball, or tap an empty spot where the arrow starts.');
    // A tap on a player (or just beside it) would select it; the start is an empty spot.
    tapBoard(50, 120);
    expect(screen.getByTestId('diagram-arrow-start')).toBeInTheDocument();
    expect(screen.getByTestId('drill-diagram-hint')).toHaveTextContent('Tap where the arrow ends.');
    // The arrow's second tap ends it, on a player too (it snaps onto them; nothing is selected).
    tapBoard(150, 50);
    expect(screen.getAllByTestId('diagram-arrow')).toHaveLength(1);
    expect(screen.queryByTestId('diagram-selection')).not.toBeInTheDocument();

    const last = lastDiagram(onChange);
    expect(last.players).toHaveLength(3);
    expect(last.arrows[0]).toMatchObject({ kind: 'pass', from: [10, 48], to: [last.players[2].x, last.players[2].y] });

    fireEvent.click(screen.getByTestId('diagram-undo'));
    expect(screen.queryAllByTestId('diagram-arrow')).toHaveLength(0);
    fromActions('diagram-clear');
    expect(screen.queryAllByTestId('diagram-player')).toHaveLength(0);
    // An empty board is stored as "no picture".
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  /** @critical owner 2026-12-06: items move with a finger; one drag = one undo step, reported once. */
  it('drags a player with a finger (pointer events), with any tool', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={onChange} />);
    // Player a1 sits at (10, 10) of 68 x 100: (50, 25) px. The placing tool is on.
    dragBoard([50, 25], [60, 40], [100, 100], [170, 125]);
    const d = lastDiagram(onChange);
    expect(d.players[0]).toMatchObject({ id: 'a1', x: 34, y: 50 });
    expect(d.players).toHaveLength(2);
    // A drag is not a tap: nothing new was placed. One undo puts it back.
    fireEvent.click(screen.getByTestId('diagram-undo'));
    expect(lastDiagram(onChange).players[0]).toMatchObject({ x: 10, y: 10 });
    expect(screen.getByTestId('diagram-undo')).toBeDisabled();
  });

  it('an arrow drawn by dragging; a lasso selects several and the panel acts on them', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={null} onChange={onChange} />);
    tapBoard(50, 50);
    tapBoard(100, 50);
    // Round 2: the portrait row has no Dribble - it is in the palette.
    pickTool('drib');
    // Round 5: a drag from the player itself would move it; from just beside it the line snaps onto it.
    dragBoard([70, 50], [120, 150], [200, 200]);
    expect(lastDiagram(onChange).arrows).toEqual([{ kind: 'drib', from: [10, 20], to: [40, 80] }]);

    fireEvent.click(screen.getByTestId('diagram-tool-select'));
    dragBoard([10, 10], [80, 60], [130, 70]);
    expect(screen.getByTestId('diagram-selection-count')).toHaveTextContent('2 selected');
    // Owner r11: Riviin / Jonoon as the screen shows them. The half pitch is turned (its y runs across the
    // screen): the two stand one above the other on the screen, so Jonoon has nothing to do ...
    const before = lastDiagram(onChange);
    fireEvent.click(screen.getByTestId('diagram-align-column'));
    expect(lastDiagram(onChange)).toBe(before);
    // ... and Riviin puts them side by side on the screen (the board's one x), never on one spot.
    fireEvent.click(screen.getByTestId('diagram-align-row'));
    const lined = lastDiagram(onChange).players;
    expect(lined.map((p) => p.x)).toEqual([15, 15]);
    expect(lined[0].y).not.toBe(lined[1].y);
    fireEvent.click(screen.getByTestId('diagram-number-players'));
    expect(screen.getAllByTestId('diagram-player-label').map((l) => l.textContent)).toEqual(['1', '2']);
    fireEvent.click(screen.getByTestId('diagram-duplicate'));
    expect(screen.getAllByTestId('diagram-player')).toHaveLength(4);
    fireEvent.click(screen.getByTestId('diagram-delete'));
    expect(screen.getAllByTestId('diagram-player')).toHaveLength(2);
  });

  it('select a placed item, then delete it', () => {
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
    fireEvent.click(screen.getByTestId('diagram-tool-select'));
    expect(screen.queryByTestId('diagram-delete')).not.toBeInTheDocument();
    tapBoard(50, 25);
    expect(screen.getByTestId('diagram-selected')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('diagram-delete'));
    expect(screen.getAllByTestId('diagram-player')).toHaveLength(1);
  });

  /** @critical round 4 (design A): the magnet sheet's two states; the tool in use stays on through both. */
  it('the magnet sheet: open (magnets, tiles, chips), down to its row at the first tap on the pitch, up again; the tool stays on', async () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={onChange} />);
    const sheet = () => screen.getByTestId('diagram-sheet');
    const ids = () => within(sheet()).getAllByRole('button').map((b) => b.getAttribute('data-testid'));
    const magnets = MAGNET_ORDER.map((k) => `diagram-tool-${k}`);
    // Drawing mode: the sheet starts down to its row; the arrow opens it.
    expect(sheet()).toHaveAttribute('data-state', 'collapsed');
    fireEvent.click(screen.getByTestId('diagram-sheet-expand'));
    expect(sheet()).toHaveAttribute('data-state', 'open');
    // Owner r6d: the edge (grip, hint + chevron), the magnets with Valitse first, the tiles, the chips.
    // (The grip is the chevron's twin for a finger: out of the accessibility tree.)
    expect(ids()).toEqual([
      'diagram-help',
      'diagram-sheet-collapse',
      'diagram-tool-select',
      ...magnets,
      ...TILE_ORDER.map((k) => `diagram-tool-${k}`),
      'diagram-size-open',
      'diagram-sheet-layouts',
      'diagram-sheet-actions',
    ]);
    expect(screen.getByTestId('diagram-tool-coach')).toHaveTextContent('Coach');
    expect(screen.getByTestId('diagram-tool-pass')).toHaveTextContent('Pass');

    // The cone: picking it puts the sheet down to its row; the first tap on the pitch places one.
    fireEvent.click(screen.getByTestId('diagram-tool-cone'));
    expect(sheet()).toHaveAttribute('data-state', 'collapsed');
    tapBoard(170, 200);
    expect(sheet()).toHaveAttribute('data-state', 'collapsed');
    const cones = () => lastDiagram(onChange).objects.filter((o) => o.type === 'cone').length;
    const before = (drill().diagram?.objects ?? []).filter((o) => o.type === 'cone').length;
    expect(cones()).toBe(before + 1);
    // Collapsed (unmeasured: the magnet row): the edge, then Valitse and every magnet - the same labelled row as open.
    expect(ids()).toEqual(['diagram-help', 'diagram-sheet-expand', 'diagram-tool-select', ...magnets]);
    expect(screen.getByTestId('diagram-tool-cone')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('diagram-tool-cone')).toHaveAccessibleName('Cone');
    // Sticky: the next tap places another cone.
    tapBoard(100, 200);
    expect(cones()).toBe(before + 2);

    // The sheet is ours to drag: a vertical finger move is never a page pan (Chrome would cancel the pointer).
    expect(sheet().style.touchAction).toBe('pan-x');
    // Dragged up from the row: the open sheet follows the finger, past half way it snaps open; the cone stays on.
    const drag = (ys: number[], end: 'up' | 'cancel' = 'up') => {
      fireEvent.pointerDown(sheet(), { clientY: ys[0], pointerId: 7 });
      for (const y of ys.slice(1)) fireEvent.pointerMove(sheet(), { clientY: y, pointerId: 7 });
      if (end === 'up') fireEvent.pointerUp(sheet(), { clientY: ys.at(-1), pointerId: 7 });
      else fireEvent.pointerCancel(sheet(), { pointerId: 7 });
    };
    fireEvent.pointerDown(sheet(), { clientY: 800, pointerId: 7 });
    fireEvent.pointerMove(sheet(), { clientY: 760, pointerId: 7 });
    expect(sheet()).toHaveAttribute('data-state', 'open');
    expect(sheet()).toHaveAttribute('data-dragging', 'true');
    expect(sheet().style.transform).toMatch(/^translateY\(\d+(\.\d+)?px\)$/);
    fireEvent.pointerMove(sheet(), { clientY: 640, pointerId: 7 });
    fireEvent.pointerUp(sheet(), { clientY: 640, pointerId: 7 });
    await waitFor(() => expect(sheet()).not.toHaveAttribute('data-dragging'));
    expect(sheet()).toHaveAttribute('data-state', 'open');
    expect(screen.getByTestId('diagram-tool-cone')).toHaveAttribute('aria-pressed', 'true');
    // A short move is a tap, not a drag.
    drag([700, 705]);
    expect(sheet()).not.toHaveAttribute('data-dragging');
    expect(sheet()).toHaveAttribute('data-state', 'open');
    // A drag that the browser cancels goes back where it started.
    drag([700, 740, 820], 'cancel');
    await waitFor(() => expect(sheet()).not.toHaveAttribute('data-dragging'));
    expect(sheet()).toHaveAttribute('data-state', 'open');
    // Dragged down past half way: to its row.
    drag([600, 640, 700, 790]);
    await waitFor(() => expect(sheet()).toHaveAttribute('data-state', 'collapsed'));
    // A drag that ends on a button is not a tap on it.
    const ball = screen.getByTestId('diagram-tool-ball');
    fireEvent.pointerDown(ball, { clientY: 800, pointerId: 8 });
    fireEvent.pointerMove(ball, { clientY: 790, pointerId: 8 });
    // The drag captured the pointer to the sheet (jsdom has no capture: sent there by hand).
    fireEvent.pointerUp(sheet(), { clientY: 790, pointerId: 8 });
    fireEvent.click(screen.getByTestId('diagram-tool-ball'));
    expect(screen.getByTestId('diagram-tool-cone')).toHaveAttribute('aria-pressed', 'true');
    // (Where it snaps depends on the finger's speed - a quick flick up opens it.) Back to the row for what follows.
    await waitFor(() => expect(sheet()).not.toHaveAttribute('data-dragging'));
    if (sheet().getAttribute('data-state') === 'open') fireEvent.click(screen.getByTestId('diagram-sheet-grip'));
    expect(sheet()).toHaveAttribute('data-state', 'collapsed');
    // The arrow and the grip open it too.
    fireEvent.click(screen.getByTestId('diagram-sheet-expand'));
    expect(sheet()).toHaveAttribute('data-state', 'open');
    fireEvent.click(screen.getByTestId('diagram-sheet-grip'));
    expect(sheet()).toHaveAttribute('data-state', 'collapsed');
    fireEvent.click(screen.getByTestId('diagram-sheet-grip'));

    // A run (picked on the open sheet, which then goes down): its name stays in the sheet's edge.
    fireEvent.click(screen.getByTestId('diagram-tool-run'));
    expect(sheet()).toHaveAttribute('data-state', 'collapsed');
    dragBoard([50, 50], [120, 150], [200, 200]);
    expect(lastDiagram(onChange).arrows.at(-1)).toMatchObject({ kind: 'run' });
    expect(screen.getByTestId('diagram-edge-tool')).toHaveTextContent('Run');
    fireEvent.click(screen.getByTestId('diagram-sheet-expand'));
    expect(screen.getByTestId('diagram-tool-run')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('diagram-sheet-collapse'));
    // The pen shows its colour and width on the open sheet: picking it keeps the sheet open.
    fireEvent.click(screen.getByTestId('diagram-sheet-expand'));
    fireEvent.click(screen.getByTestId('diagram-tool-pen'));
    expect(sheet()).toHaveAttribute('data-state', 'open');
    expect(within(sheet()).getByTestId('diagram-pen')).toBeInTheDocument();
  });

  /** @critical drawing mode (owner 2026-12-11): a pick in the open sheet takes the coach back to the large pitch. */
  it('the open sheet goes down after a magnet or tool is picked, but not for "...", the size chip or the pen', () => {
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
    const sheet = () => screen.getByTestId('diagram-sheet');
    const open = () => {
      if (sheet().getAttribute('data-state') !== 'open') fireEvent.click(screen.getByTestId('diagram-sheet-expand'));
      expect(sheet()).toHaveAttribute('data-state', 'open');
    };
    for (const k of ['playerB', 'cone', 'pass', 'zone_rect', 'text', 'select']) {
      open();
      fireEvent.click(screen.getByTestId(`diagram-tool-${k}`));
      expect(sheet()).toHaveAttribute('data-state', 'collapsed');
      open();
      expect(screen.getByTestId(`diagram-tool-${k}`)).toHaveAttribute('aria-pressed', 'true');
    }
    // The size chip and "..." open their menus over the open sheet.
    open();
    fireEvent.click(screen.getByTestId('diagram-size-open'));
    expect(screen.getByRole('menu', { name: 'Size and lines' })).toBeInTheDocument();
    expect(sheet()).toHaveAttribute('data-state', 'open');
    fireEvent.click(screen.getByTestId('diagram-size-open'));
    fireEvent.click(screen.getByTestId('diagram-sheet-actions'));
    expect(screen.getByTestId('diagram-actions-menu')).toBeInTheDocument();
    expect(sheet()).toHaveAttribute('data-state', 'open');
    fireEvent.click(screen.getByTestId('diagram-sheet-actions'));
    // Picking in the collapsed row leaves it as it is.
    fireEvent.click(screen.getByTestId('diagram-sheet-grip'));
    fireEvent.click(screen.getByTestId('diagram-tool-ball'));
    expect(sheet()).toHaveAttribute('data-state', 'collapsed');
  });

  /** owner 2026-12-11: a disabled glass button is neutral grey like the disabled undo (not a dim orange). */
  it('the disabled play is grey like the disabled undo (the match view\'s control style)', () => {
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
    const play = screen.getByTestId('diagram-frame-play');
    const undo = screen.getByTestId('diagram-undo');
    expect(play).toBeDisabled();
    expect(undo).toBeDisabled();
    // Undo is the match capsule's round button; play sits inside the phase capsule (owner r6d).
    expect(undo.className).toContain(matchCapsuleButtonStyle);
    expect(within(screen.getByTestId('diagram-frames')).getByTestId('diagram-frame-play')).toBe(play);
    for (const b of [play, undo]) {
      expect(b.className).toMatch(/disabled:text-ink\b/);
      expect(b.className).toMatch(/disabled:opacity-40\b/);
      // Grey, never orange: orange is only for actions.
      expect(b.className).not.toMatch(/\bbg-action\b|\btext-action\b/);
    }
    // The bar is the match header's solid surface: one row, no glass.
    const bar = screen.getByTestId('diagram-bar');
    expect(bar.className).toMatch(/\bbg-surface\b/);
    expect(bar.className).not.toMatch(/backdrop-blur/);
  });

  /** The status bar follows the editor (Chrome / the Play app read theme-color) and is restored on close. */
  it('theme-color takes the bar\'s navy while the editor is open and comes back on close', () => {
    const meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    meta.setAttribute('content', '#1e293b');
    document.head.appendChild(meta);
    try {
      renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
      expect(meta.getAttribute('content')).toBe(EDITOR_THEME_COLOR);
      expect(EDITOR_THEME_COLOR).toBe('#162036');
      fireEvent.click(screen.getByTestId('diagram-fullscreen-done'));
      expect(meta.getAttribute('content')).toBe('#1e293b');
    } finally {
      meta.remove();
    }
  });

  /** owner r3: the sheet's glide after a release never overrides a tap on the pitch made meanwhile. @edge-case */
  it('the magnet sheet: a tap on the pitch during the glide wins; a new press ends the glide at once', async () => {
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
    const sheet = () => screen.getByTestId('diagram-sheet');
    // A flick up from the row would open it...
    expect(sheet()).toHaveAttribute('data-state', 'collapsed');
    fireEvent.pointerDown(sheet(), { clientY: 800, pointerId: 7 });
    fireEvent.pointerMove(sheet(), { clientY: 600, pointerId: 7 });
    fireEvent.pointerUp(sheet(), { clientY: 600, pointerId: 7 });
    expect(sheet()).toHaveAttribute('data-dragging', 'true');
    // ...but the pitch is touched before it lands: the sheet goes down and stays down.
    tapBoard(170, 200);
    await waitFor(() => expect(sheet()).not.toHaveAttribute('data-dragging'));
    expect(sheet()).toHaveAttribute('data-state', 'collapsed');

    // A press during a glide ends it at once and is a new press.
    fireEvent.pointerDown(sheet(), { clientY: 800, pointerId: 7 });
    fireEvent.pointerMove(sheet(), { clientY: 600, pointerId: 7 });
    fireEvent.pointerUp(sheet(), { clientY: 600, pointerId: 7 });
    expect(sheet()).toHaveAttribute('data-dragging', 'true');
    fireEvent.pointerDown(sheet(), { clientY: 500, pointerId: 9 });
    expect(sheet()).not.toHaveAttribute('data-dragging');
    expect(sheet()).toHaveAttribute('data-state', 'open');
    fireEvent.pointerUp(sheet(), { clientY: 500, pointerId: 9 });
  });

  /** Reduced motion: no glide - the sheet switches on release. */
  it('the magnet sheet under reduced motion: no glide, the state switches on release', () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: jest.fn(), removeEventListener: jest.fn() }),
    });
    try {
      renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
      const sheet = () => screen.getByTestId('diagram-sheet');
      fireEvent.click(screen.getByTestId('diagram-sheet-expand'));
      expect(sheet()).toHaveAttribute('data-state', 'open');
      fireEvent.pointerDown(sheet(), { clientY: 600, pointerId: 7 });
      fireEvent.pointerMove(sheet(), { clientY: 700, pointerId: 7 });
      fireEvent.pointerMove(sheet(), { clientY: 800, pointerId: 7 });
      fireEvent.pointerUp(sheet(), { clientY: 800, pointerId: 7 });
      expect(sheet()).toHaveAttribute('data-state', 'collapsed');
      expect(sheet()).not.toHaveAttribute('data-dragging');
    } finally {
      delete (window as unknown as { matchMedia?: unknown }).matchMedia;
    }
  });

  /** @critical owner r5: no "Lisää…" - every tool it held is on the sheet's rows, sticky like the rest. */
  it('every tool is on the sheet: the magnet row in its order, the area shapes with the tiles, no "Lisää…"', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={null} onChange={onChange} />);
    fireEvent.click(screen.getByTestId('diagram-start-blank'));
    fireEvent.click(screen.getByTestId('diagram-sheet-expand'));
    const row = screen.getByTestId('diagram-magnet-row');
    const tiles = screen.getByTestId('diagram-tile-row');
    const idsIn = (el: HTMLElement) => within(el).getAllByRole('button').map((b) => b.getAttribute('data-testid'));
    // Owner r6d: Valitse is the row's first magnet.
    expect(idsIn(row)).toEqual(['diagram-tool-select', ...MAGNET_ORDER.map((k) => `diagram-tool-${k}`)]);
    expect(idsIn(tiles)).toEqual(TILE_ORDER.map((k) => `diagram-tool-${k}`));
    // Every tool "Lisää…" held (players, equipment, the area shapes) is now on a row.
    for (const k of ['playerN', 'gkA', 'gkB', 'cone_tall', 'pole', 'hurdle', 'ladder', 'goal_small', 'goal', 'mannequin', 'pin', 'ring', 'balls', 'zone_rect', 'zone_circle', 'zone_line']) {
      expect(within(row.contains(screen.getByTestId(`diagram-tool-${k}`)) ? row : tiles).getByTestId(`diagram-tool-${k}`)).toBeInTheDocument();
    }
    expect(screen.queryByTestId('diagram-more-open')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /More…|Lisää…/ })).not.toBeInTheDocument();
    // The full names under the magnets, never cut (no truncate class).
    expect(screen.getByTestId('diagram-tool-coach')).toHaveTextContent('Coach');
    expect(screen.getByTestId('diagram-tool-cone_tall')).toHaveTextContent('Tall cone');
    for (const label of within(row).getAllByTestId('magnet-label')) expect(label.className).not.toMatch(/\btruncate\b/);
    for (const label of within(tiles).getAllByTestId('tile-label')) expect(label.className).not.toMatch(/\btruncate\b/);
    // Every tile has its picture (the circle and the dividing line too).
    for (const b of within(tiles).getAllByRole('button')) expect(b.querySelector('svg')).not.toBeNull();
    expect(screen.getByTestId('diagram-tool-zone_circle')).toHaveTextContent('Circle');
    expect(screen.getByTestId('diagram-tool-zone_line')).toHaveTextContent('Line');

    // A pick from the row is sticky: the goal, then two poles.
    fireEvent.click(screen.getByTestId('diagram-tool-goal'));
    tapBoard(170, 20);
    // A new goal is the portable 8v8 goal (owner r17).
    expect(lastDiagram(onChange).objects).toEqual([{ type: 'goal', goalSize: '8v8', x: 34, y: 8 }]);
    // Down to its row: the goal is there and lit.
    expect(screen.getByTestId('diagram-sheet')).toHaveAttribute('data-state', 'collapsed');
    expect(screen.getByTestId('diagram-tool-goal')).toHaveAttribute('aria-pressed', 'true');
    pickTool('pole');
    tapBoard(100, 100);
    tapBoard(100, 150);
    expect(lastDiagram(onChange).objects.filter((o) => o.type === 'pole')).toHaveLength(2);
    // An area shape from the tiles: a circle drawn by a drag; the sheet's edge names it.
    pickTool('zone_circle');
    dragBoard([60, 60], [90, 90], [120, 120]);
    expect(lastDiagram(onChange).zones.at(-1)).toMatchObject({ kind: 'circle' });
    if (screen.queryByTestId('diagram-selection')) fireEvent.click(screen.getByTestId('diagram-done'));
    if (screen.getByTestId('diagram-sheet').getAttribute('data-state') === 'open') fireEvent.click(screen.getByTestId('diagram-sheet-grip'));
    expect(screen.getByTestId('diagram-edge-tool')).toHaveTextContent('Circle');

    // "Valitse useita" is still in the "..." menu (and a long press on Valitse): Valitse turns into "Several · 0".
    fromActions('diagram-multi');
    expect(screen.getByTestId('drill-diagram-hint')).toHaveTextContent('Tap items to add them to the selection.');
    fireEvent.click(screen.getByTestId('diagram-sheet-expand'));
    expect(screen.getByTestId('diagram-tool-select')).toHaveTextContent('Several · 0');
    fromActions('diagram-multi');
    expect(screen.getByTestId('diagram-tool-select')).toHaveTextContent('Select');
    // Select the goal: "90°" (owner r15: the one turn chip; no separate turn icon) and the rotate handle are offered.
    tapBoard(170, 20);
    expect(screen.getByTestId('diagram-handle-rotate')).toBeInTheDocument();
    expect(screen.queryByTestId('diagram-rotate')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('diagram-turn90'));
    expect(lastDiagram(onChange).objects[0].rot).toBe(90);
    expect(screen.getAllByTestId('diagram-object')[0]).toHaveAttribute('data-rot', '90');
  });

  /** owner r6d: the collapsed sheet's first row is the open sheet's labelled magnet row (Valitse first), scrolling sideways. */
  it('the collapsed sheet: the labelled magnet row (Valitse, the magnets in order) - one row that scrolls sideways', () => {
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
    expect(screen.getByTestId('diagram-sheet')).toHaveAttribute('data-state', 'collapsed');
    const row = screen.getByTestId('diagram-magnet-row');
    expect(within(row).getAllByRole('button').map((b) => b.getAttribute('data-testid'))).toEqual([
      'diagram-tool-select',
      ...MAGNET_ORDER.map((k) => `diagram-tool-${k}`),
    ]);
    // The same big labelled magnets as on the open sheet.
    expect(screen.getByTestId('diagram-tool-select')).toHaveTextContent('Select');
    expect(within(screen.getByTestId('diagram-tool-ball')).getByTestId('magnet-disc')).toHaveStyle({ width: '48px', height: '48px' });
    expect(row.className).toMatch(/\boverflow-x-auto\b/);
    expect(row.className).toMatch(/\bno-scrollbar\b/);
    expect(row.style.touchAction).toBe('pan-x');
    // Each row has its fixed height; the chevron stays outside the scrolling part, in the sheet's edge.
    expect(screen.getByTestId('diagram-sheet-row-magnets').style.height).toBe('80px');
    expect(row).not.toContainElement(screen.getByTestId('diagram-sheet-expand'));
    expect(screen.getByTestId('diagram-sheet-head')).toContainElement(screen.getByTestId('diagram-sheet-expand'));
    // r15: the grip zone (12 px) above the title row.
    expect(screen.getByTestId('diagram-sheet-head').style.paddingTop).toBe(`${SHEET_GRIP_PX}px`);
  });

  /** owner r5: a sideways swipe in a row scrolls it (the browser's pan-x) and never drags the sheet. @edge-case */
  it('a sideways swipe in the magnet row scrolls it and never drags the sheet; a vertical drag still does', async () => {
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
    const sheet = () => screen.getByTestId('diagram-sheet');
    fireEvent.click(screen.getByTestId('diagram-sheet-expand'));
    for (const id of ['diagram-magnet-row', 'diagram-tile-row']) {
      const row = screen.getByTestId(id);
      expect(row.className).toMatch(/\boverflow-x-auto\b/);
      expect(row.className).toMatch(/\bno-scrollbar\b/);
      // pan-x on the row itself: the row is a scroll container, so the sheet's own touch-action does not reach it.
      expect(row.style.touchAction).toBe('pan-x');
    }
    // A swipe that goes sideways first (with some vertical wobble) is not a drag, and a tap after it still works.
    const ball = screen.getByTestId('diagram-tool-ball');
    fireEvent.pointerDown(ball, { clientX: 300, clientY: 700, pointerId: 5 });
    fireEvent.pointerMove(ball, { clientX: 280, clientY: 703, pointerId: 5 });
    fireEvent.pointerMove(ball, { clientX: 200, clientY: 730, pointerId: 5 });
    fireEvent.pointerMove(ball, { clientX: 120, clientY: 760, pointerId: 5 });
    expect(sheet()).not.toHaveAttribute('data-dragging');
    fireEvent.pointerCancel(ball, { pointerId: 5 });
    // The swipe (a scroll) never puts the sheet down.
    expect(sheet()).toHaveAttribute('data-state', 'open');
    // A tap after it picks the ball - and the sheet goes down to its row (drawing mode).
    fireEvent.click(screen.getByTestId('diagram-tool-ball'));
    expect(screen.getByTestId('diagram-tool-ball')).toHaveAttribute('aria-pressed', 'true');
    expect(sheet()).toHaveAttribute('data-state', 'collapsed');
    fireEvent.click(screen.getByTestId('diagram-sheet-expand'));
    // Scrolling the row: the left fade comes in, the right one goes at the end.
    const row = screen.getByTestId('diagram-magnet-row');
    Object.defineProperty(row, 'scrollWidth', { configurable: true, value: 1300 });
    Object.defineProperty(row, 'clientWidth', { configurable: true, value: 396 });
    row.scrollLeft = 0;
    fireEvent.scroll(row);
    expect(row).toHaveAttribute('data-scroll-start', 'true');
    expect(row).toHaveAttribute('data-scroll-end', 'false');
    row.scrollLeft = 904;
    fireEvent.scroll(row);
    expect(row).toHaveAttribute('data-scroll-start', 'false');
    expect(row).toHaveAttribute('data-scroll-end', 'true');
    // A vertical drag from the same row still moves the sheet.
    const ballNow = screen.getByTestId('diagram-tool-ball');
    fireEvent.pointerDown(ballNow, { clientX: 300, clientY: 600, pointerId: 6 });
    fireEvent.pointerMove(ballNow, { clientX: 302, clientY: 640, pointerId: 6 });
    expect(sheet()).toHaveAttribute('data-dragging', 'true');
    fireEvent.pointerMove(sheet(), { clientX: 302, clientY: 790, pointerId: 6 });
    fireEvent.pointerUp(sheet(), { clientX: 302, clientY: 790, pointerId: 6 });
    await waitFor(() => expect(sheet()).toHaveAttribute('data-state', 'collapsed'));
  });

  /** owner r5: the item width - whole items at least minItem wide and a half one peeking; even when all fit. */
  it('peekItemWidth: a half item peeks at the edge; a row that fits shares its width', () => {
    // 412 px phone, the magnet row (396 px, 62 px least, 2 px gaps): 5 whole and a half.
    const w412 = peekItemWidth(396, 19, 62, 2);
    expect(w412).toBeGreaterThanOrEqual(62);
    expect(5 * (w412 + 2) + w412 / 2).toBeCloseTo(396);
    // 360 px phone (344 px): 4 whole and a half, each at least 62 px.
    const w360 = peekItemWidth(344, 19, 62, 2);
    expect(w360).toBeGreaterThanOrEqual(62);
    expect(4 * (w360 + 2) + w360 / 2).toBeCloseTo(344);
    // Three items that fit share the width.
    expect(peekItemWidth(300, 3, 60, 6)).toBeCloseTo(96);
  });

  /**
   * r28 O11 (owner): a futsal drawing's start card - the area icons and the ready layouts - is on the
   * futsal court's floor, not grass; so are the layouts in "All", and a layout lands on the court.
   * @critical
   */
  it('a futsal drawing: area icons, ready layouts and "All" are on the futsal court; a layout stays on it', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={null} gameType="futsal" onChange={onChange} />);
    const card = screen.getByTestId('diagram-start');
    // Futsal's areas (owner r18): full, half, grid - each icon on the court's floor colour.
    for (const a of ['full', 'half', 'grid']) {
      const rect = within(card).getByTestId(`diagram-start-area-${a}`).querySelector('svg rect');
      expect(rect).toHaveAttribute('fill', FUTSAL_FIELD_CONFIG.style.fieldColor);
    }
    const thumbs = within(screen.getByTestId('diagram-templates')).getAllByRole('button').map((b) => b.querySelector('[data-court]'));
    expect(thumbs).toHaveLength(4);
    for (const th of thumbs) expect(th).toHaveAttribute('data-court', 'futsal');
    fireEvent.click(within(card).getByTestId('diagram-templates-all'));
    const all = screen.getByTestId('diagram-formations').querySelectorAll('[data-court]');
    expect(all.length).toBeGreaterThan(4);
    all.forEach((el) => expect(el).toHaveAttribute('data-court', 'futsal'));
    // A layout picked: the players on the futsal court (no corner flag or goal comes with a layout).
    fireEvent.click(screen.getByTestId('diagram-formation-rondo4v1'));
    expect(screen.getByTestId('drill-diagram-board')).toHaveAttribute('data-area', 'half');
    const saved = onChange.mock.calls[onChange.mock.calls.length - 1][0] as DrillDiagram;
    expect(courtOf(saved)).toBe('futsal');
    expect(saved.players.length).toBeGreaterThan(0);
    expect(saved.objects.filter((o) => o.type === 'corner_flag' || o.type === 'goal')).toEqual([]);
  });

  it('a football drawing keeps the grass icons and layouts', () => {
    renderEditor(<DrillDiagramEditor value={null} onChange={jest.fn()} />);
    const rect = screen.getByTestId('diagram-start-area-half').querySelector('svg rect');
    expect(rect).toHaveAttribute('fill', '#2f7d3b');
    expect(screen.getByTestId('diagram-template-rondo4v1').querySelector('[data-court]')).toHaveAttribute('data-court', 'soccer');
  });

  /** #11 / round 4: an empty board opens with a one-time card - the field type, four layouts, "Empty field". */
  it('an empty board opens with "Where is the drill drawn?": the field types, layouts, "Start with an empty pitch"; gone after a choice', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={null} onChange={onChange} />);
    let card = screen.getByTestId('diagram-start');
    expect(within(card).getByRole('heading', { name: 'Where is the drill drawn?' })).toBeInTheDocument();
    expect(screen.getByTestId('drill-diagram-box')).not.toContainElement(card);
    // The sheet waits in its row behind the card.
    expect(screen.getByTestId('diagram-sheet')).toHaveAttribute('data-state', 'collapsed');
    expect(within(card).getByTestId('diagram-start-area-half')).toHaveAttribute('aria-pressed', 'true');
    expect(within(card).getAllByRole('button').map((b) => b.getAttribute('data-testid'))).toEqual([
      'diagram-start-area-full',
      'diagram-start-area-half',
      'diagram-start-area-quarter',
      'diagram-start-area-eighth',
      'diagram-start-area-grid',
      'diagram-templates-all',
      'diagram-template-rondo4v1',
      'diagram-template-teams3',
      'diagram-template-linesFacing',
      'diagram-template-slalom',
      'diagram-start-blank',
    ]);
    // Owner r11: the blank start reads "Start with an empty pitch"; no "pick once" hint under the title.
    expect(within(card).getByTestId('diagram-start-blank')).toHaveTextContent('Start with an empty pitch');
    expect(card).not.toHaveTextContent(/Pick once|the card goes away/);
    // A field type: the pitch changes, the card goes; the sheet stays in its row (drawing mode: a large pitch).
    fireEvent.click(within(card).getByTestId('diagram-start-area-full'));
    expect(screen.getByTestId('drill-diagram-board')).toHaveAttribute('data-area', 'full');
    expect(screen.queryByTestId('diagram-start')).not.toBeInTheDocument();
    expect(screen.getByTestId('diagram-sheet')).toHaveAttribute('data-state', 'collapsed');

    // Owner r19: the quarter or the eighth asks which piece on the card; the tapped piece closes it.
    cleanup();
    renderEditor(<DrillDiagramEditor value={null} onChange={onChange} />);
    fireEvent.click(within(screen.getByTestId('diagram-start')).getByTestId('diagram-start-area-eighth'));
    card = screen.getByTestId('diagram-start');
    expect(within(card).getAllByRole('button', { pressed: true }).map((b) => b.getAttribute('data-testid'))).toEqual(['diagram-start-area-eighth', 'diagram-start-piece-2']);
    fireEvent.click(within(card).getByTestId('diagram-start-piece-0'));
    expect(screen.queryByTestId('diagram-start')).not.toBeInTheDocument();
    expect(screen.getByTestId('drill-diagram-board')).toHaveAttribute('data-area', 'eighth');
    // (An empty drawing is not saved yet: the piece shows in "...".)
    fireEvent.click(screen.getByTestId('diagram-actions-open'));
    expect(screen.getByTestId('diagram-piece-0')).toHaveAttribute('aria-checked', 'true');

    // A layout: down in the middle, selected (the sheet is the selection editor); undo does not bring the card back.
    cleanup();
    renderEditor(<DrillDiagramEditor value={null} onChange={onChange} />);
    fireEvent.click(screen.getByTestId('diagram-template-rondo4v1'));
    expect(screen.queryByTestId('diagram-start')).not.toBeInTheDocument();
    expect(lastDiagram(onChange).players.map((p) => p.side).join('')).toBe('AAAAB');
    expect(screen.getByTestId('diagram-selection-count')).toHaveTextContent('8 selected');
    expect(screen.getByTestId('diagram-sheet')).toHaveAttribute('data-state', 'selection');
    fireEvent.click(screen.getByTestId('diagram-undo'));
    expect(screen.queryByTestId('diagram-start')).not.toBeInTheDocument();

    // "All" opens every layout; with something drawn, "..." opens them too.
    cleanup();
    renderEditor(<DrillDiagramEditor value={null} onChange={onChange} />);
    fireEvent.click(screen.getByTestId('diagram-templates-all'));
    fireEvent.click(within(screen.getByTestId('diagram-formations')).getByTestId('diagram-formation-slalom'));
    expect(screen.queryByTestId('diagram-formations')).not.toBeInTheDocument();
    expect(screen.queryByTestId('diagram-start')).not.toBeInTheDocument();
    expect(lastDiagram(onChange).objects.length).toBeGreaterThan(0);
    // r9: the layouts are the sheet's chip (no longer in "..."); the placed layout is selected first.
    fireEvent.keyDown(screen.getByTestId('drill-diagram-surface'), { key: 'Escape' });
    if (screen.queryByTestId('diagram-sheet-expand')) fireEvent.click(screen.getByTestId('diagram-sheet-expand'));
    fireEvent.click(screen.getByTestId('diagram-sheet-layouts'));
    fireEvent.click(within(screen.getByTestId('diagram-formations')).getByTestId('diagram-formation-ladder'));
    expect(lastDiagram(onChange).objects.map((o) => o.type)).toContain('ladder');

    // The scrim, Escape and a touch on the pitch put it away too (the editor stays open).
    cleanup();
    renderEditor(<DrillDiagramEditor value={null} onChange={onChange} />);
    fireEvent.click(screen.getByTestId('diagram-start-scrim'));
    expect(screen.queryByTestId('diagram-start')).not.toBeInTheDocument();
    cleanup();
    renderEditor(<DrillDiagramEditor value={null} onChange={onChange} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('diagram-start')).not.toBeInTheDocument();
    expect(screen.getByTestId('diagram-fullscreen')).toBeInTheDocument();
    // A drawn board never shows it.
    cleanup();
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={onChange} />);
    expect(screen.queryByTestId('diagram-start')).not.toBeInTheDocument();
    card = screen.getByTestId('diagram-sheet');
    expect(card).toHaveAttribute('data-state', 'collapsed');
  });

  it('player number and goalkeeper, an arrow number, a text label, a dark zone, team colours', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={onChange} />);
    fireEvent.click(screen.getByTestId('diagram-tool-select'));
    tapBoard(50, 25);
    fireEvent.change(screen.getByTestId('diagram-player-label-input'), { target: { value: '9' } });
    fireEvent.click(screen.getByTestId('diagram-player-gk'));
    expect(lastDiagram(onChange).players[0]).toMatchObject({ label: '9', gk: true });
    expect(screen.getAllByTestId('diagram-player')[0]).toHaveAttribute('data-gk', 'true');

    // The arrow from (10, 10) to (30, 10): tap its middle at (20, 10) = (100, 25) px.
    fireEvent.click(screen.getByTestId('diagram-done'));
    tapBoard(100, 26);
    fireEvent.click(screen.getByTestId('diagram-arrow-number-add'));
    expect(screen.getByTestId('diagram-arrow-number')).toHaveTextContent('1');
    expect(screen.getByTestId('diagram-handle-bend')).toBeInTheDocument();

    pickTool('text');
    tapBoard(170, 200);
    fireEvent.change(screen.getByTestId('diagram-text-input'), { target: { value: '20 m' } });
    expect(screen.getByTestId('diagram-text')).toHaveTextContent('20 m');

    pickTool('zone_rect');
    dragBoard([200, 120], [260, 160], [320, 220]);
    fireEvent.click(screen.getByTestId('diagram-zone-shade-dark'));
    expect(screen.getAllByTestId('diagram-zone')[1]).toHaveAttribute('data-shade', 'dark');

    fromActions('diagram-colors');
    fireEvent.click(within(screen.getByTestId('diagram-team-colors')).getByTestId('diagram-team-B-red'));
    expect(lastDiagram(onChange).teams).toEqual({ B: 'red' });
  });

  it('keyboard: Enter places at the centre; arrows move, R turns, Delete removes the selection', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={null} onChange={onChange} />);
    const board = screen.getByRole('application');
    fireEvent.keyDown(board, { key: 'Enter' });
    expect(screen.getAllByTestId('diagram-player')).toHaveLength(1);
    expect(board).toHaveAccessibleName('Drill diagram: 1 players, 0 cones, 0 goals, 0 balls, 0 arrows');
    fireEvent.click(screen.getByTestId('diagram-tool-select'));
    fireEvent.keyDown(board, { key: 'Enter' });
    expect(screen.getByTestId('diagram-selection')).toBeInTheDocument();
    fireEvent.keyDown(board, { key: 'ArrowRight', shiftKey: true });
    // The (turned) half pitch: Right on the screen is up the board, towards the goal.
    expect(lastDiagram(onChange).players[0]).toMatchObject({ x: 34, y: 40 });
    fireEvent.keyDown(board, { key: 'Delete' });
    expect(screen.queryAllByTestId('diagram-player')).toHaveLength(0);
  });

  it('area switch redraws the board; the grid toggle shows the snap grid', () => {
    renderEditor(<DrillDiagramEditor value={null} onChange={jest.fn()} />);
    expect(screen.getByTestId('drill-diagram-board')).toHaveAttribute('data-area', 'half');
    fireEvent.click(screen.getByTestId('diagram-start-blank'));
    // Round 4: the field type is in "..." (the start card offers it first).
    fromActions('diagram-area-full');
    expect(screen.getByTestId('drill-diagram-board')).toHaveAttribute('data-area', 'full');
    fireEvent.click(screen.getByTestId('diagram-actions-open'));
    expect(screen.getByRole('menuitemradio', { name: 'Full pitch' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByTestId('diagram-actions-menu-backdrop'));
    expect(screen.queryByTestId('diagram-grid')).not.toBeInTheDocument();
    fromActions('diagram-snap-grid');
    expect(screen.getByTestId('diagram-grid')).toBeInTheDocument();
  });

  it('the field type in "...": pictograms, checked current with the focus, keyboard and Escape back to the button', () => {
    const onEditorEscape = jest.fn();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onEditorEscape();
    };
    document.addEventListener('keydown', onKey);
    try {
      renderEditor(<DrillDiagramEditor value={{ ...drill().diagram!, area: 'half' }} onChange={jest.fn()} />);
      const open = screen.getByTestId('diagram-actions-open');
      expect(open).toHaveAttribute('aria-haspopup', 'menu');
      fireEvent.click(open);
      expect(open).toHaveAttribute('aria-expanded', 'true');
      const group = within(screen.getByRole('menu', { name: 'More actions' })).getByRole('group', { name: 'Pitch' });
      const items = within(group).getAllByRole('menuitemradio');
      // Owner r17: Koko kenttä · Puolikas · Neljännes · Kahdeksannes · Ruutu.
      expect(items.map((i) => i.getAttribute('data-testid'))).toEqual(['diagram-area-full', 'diagram-area-half', 'diagram-area-quarter', 'diagram-area-eighth', 'diagram-area-grid']);
      items.forEach((i) => expect(i.querySelector('[data-pictogram]')).not.toBeNull());
      // The current area is checked and has the focus.
      expect(screen.getByTestId('diagram-area-half')).toHaveAttribute('aria-checked', 'true');
      expect(document.activeElement).toBe(screen.getByTestId('diagram-area-half'));
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
      expect(document.activeElement).toBe(screen.getByTestId('diagram-area-quarter'));
      fireEvent.keyDown(document.activeElement!, { key: 'Home' });
      expect(document.activeElement).toBe(screen.getByTestId('diagram-area-full'));
      // Escape closes only the menu (never reaches the drill editor's own Escape).
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      expect(document.activeElement).toBe(open);
      expect(onEditorEscape).not.toHaveBeenCalled();
      // The same menu from the sheet's "..." opens upwards; a tap outside closes it.
      fireEvent.click(screen.getByTestId('diagram-sheet-expand'));
      fireEvent.click(screen.getByTestId('diagram-sheet-actions'));
      // r15: placed from the button (menuPlace) - its bottom set, never its top.
      expect(screen.getByTestId('diagram-actions-menu').style.bottom).not.toBe('');
      expect(screen.getByTestId('diagram-actions-menu').style.top).toBe('');
      fireEvent.click(screen.getByTestId('diagram-actions-menu-backdrop'));
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    } finally {
      document.removeEventListener('keydown', onKey);
    }
  });

  /** Owner 2026-12-12 (option A): the quarter is offered as "Neljännes"; a drill stored on it opens as it was. */
  it('a stored quarter area: the quarter, upright and taller than wide, its items where they were', () => {
    const onChange = jest.fn();
    const stored = { ...drill().diagram!, area: 'quarter' as const };
    renderEditor(<DrillDiagramEditor value={stored} onChange={onChange} />);
    expect(screen.getByTestId('drill-diagram-box')).not.toHaveAttribute('data-turned');
    expect(screen.getAllByTestId('diagram-player')).toHaveLength(2);
    fireEvent.click(screen.getByTestId('diagram-actions-open'));
    expect(screen.getByTestId('diagram-area-quarter')).toHaveAttribute('aria-checked', 'true');
    // Its name without "(small-sided)" / "(pienpeli)" (owner 2026-12-12).
    expect(screen.getByTestId('diagram-area-quarter')).toHaveAccessibleName('Quarter');
    expect(screen.getByTestId('diagram-area-quarter').querySelector('[data-pictogram="quarter"]')).not.toBeNull();
    // Opening it changes nothing stored.
    expect(onChange).not.toHaveBeenCalled();
    // Any drill can move to it from the menu.
    fireEvent.click(screen.getByTestId('diagram-area-grid'));
    fireEvent.click(screen.getByTestId('diagram-actions-open'));
    fireEvent.click(screen.getByTestId('diagram-area-quarter'));
    expect(lastDiagram(onChange).area).toBe('quarter');
  });

  /** @critical the "..." menu: snapping, select several, clear - and clear is undoable. */
  it('"..." menu: snap toggle, select several, team colours, clear and undo', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={onChange} />);
    const before = screen.getAllByTestId('diagram-player').length;

    fireEvent.click(screen.getByTestId('diagram-actions-open'));
    expect(screen.getByRole('menu', { name: 'More actions' })).toBeInTheDocument();
    // "Kiinnitys": guides by default; the grid shows its lines.
    expect(screen.getByTestId('diagram-snap-guides')).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByTestId('diagram-snap-grid'));
    expect(screen.getByTestId('diagram-grid')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('diagram-actions-open'));
    expect(screen.getByTestId('diagram-snap-grid')).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByTestId('diagram-snap-guides'));
    expect(screen.queryByTestId('diagram-grid')).not.toBeInTheDocument();

    fromActions('diagram-multi');
    expect(screen.getByTestId('diagram-tool-select')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('drill-diagram-hint')).toHaveTextContent('Tap items to add them to the selection.');
    fireEvent.click(screen.getByTestId('diagram-actions-open'));
    expect(screen.getByTestId('diagram-multi')).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByTestId('diagram-multi'));

    fromActions('diagram-clear');
    expect(screen.queryAllByTestId('diagram-player')).toHaveLength(0);
    expect(onChange).toHaveBeenLastCalledWith(null);
    // Clearing is one undo step.
    fireEvent.click(screen.getByTestId('diagram-undo'));
    expect(screen.getAllByTestId('diagram-player')).toHaveLength(before);
    expect(lastDiagram(onChange).players).toHaveLength(before);
    // An empty board has nothing to clear.
    fromActions('diagram-clear');
    fireEvent.click(screen.getByTestId('diagram-actions-open'));
    expect(screen.getByTestId('diagram-clear')).toBeDisabled();
  });

  /**
   * Owner r16: no hint line in the panels and no pill over the pitch - the tool panel's title row says the
   * tool; the full hint is read out from the live region (and "?" opens the guide).
   * @critical
   */
  it('the tool panel names the tool in its title row, no hint line, never a pill over the pitch; the live region keeps the words', () => {
    renderEditor(<DrillDiagramEditor value={null} onChange={jest.fn()} />);
    fireEvent.click(screen.getByTestId('diagram-start-blank'));
    expect(screen.queryByTestId('diagram-tip')).not.toBeInTheDocument();
    const sheet = screen.getByTestId('diagram-sheet');
    const head = screen.getByTestId('diagram-edge-hint');
    expect(sheet).toContainElement(head);
    expect(screen.queryByTestId('diagram-edge-text')).not.toBeInTheDocument();
    // The name is not read twice (the live region says it); "?" and the chevron are buttons.
    expect(screen.getByTestId('diagram-edge-tool').closest('[aria-hidden="true"]')).not.toBeNull();
    // A 32 px title row in the sheet's head, beside the grip; not over the pitch.
    expect(head).toHaveStyle({ height: '32px' });
    expect(screen.getByTestId('diagram-sheet-head')).toContainElement(head);
    expect(screen.getByTestId('diagram-sheet-head')).toContainElement(screen.getByTestId('diagram-sheet-grip'));
    expect(screen.getByTestId('drill-diagram-box')).not.toContainElement(head);
    expect(screen.getByTestId('diagram-edge-tool')).toHaveTextContent('Team A');
    expect(head).not.toHaveTextContent('tap the pitch');
    const live = screen.getByTestId('drill-diagram-hint');
    expect(live).toHaveAttribute('aria-live', 'polite');
    expect(live).toHaveTextContent('Tap the field to place: Team A');

    // An arrow: the title says the tool; the live region where it ends after its first tap.
    pickTool('pass');
    expect(screen.getByTestId('diagram-edge-tool')).toHaveTextContent('Pass');
    fireEvent.pointerDown(surface(), { ...onScreen(surface(), 50, 200), pointerId: 1 });
    fireEvent.pointerUp(surface(), { ...onScreen(surface(), 50, 200), pointerId: 1 });
    expect(live).toHaveTextContent('Tap where the arrow ends.');

    // The touch on the pitch put the sheet down to its row: the title row is still beside the grip.
    expect(screen.getByTestId('diagram-sheet')).toHaveAttribute('data-state', 'collapsed');
    expect(screen.getByTestId('diagram-sheet')).toContainElement(screen.getByTestId('diagram-edge-hint'));
    expect(screen.queryByTestId('diagram-tip')).not.toBeInTheDocument();
  });

  /**
   * Style A (owner 2026-12-11): the grass room fills the screen from its very top; the controls float
   * over it (glass, 16 px from the sides, under the system bar), over a soft scrim; the sheet at its bottom.
   * @critical
   */
  it('the full screen (match style): the solid navy bar on top, the grass band, the magnet sheet at its bottom', () => {
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
    const full = screen.getByTestId('diagram-fullscreen');
    const bar = within(full).getByTestId('diagram-bar');
    const slot = within(full).getByTestId('diagram-fullscreen-slot');
    expect(full.firstElementChild).toBe(slot);
    expect(full.lastElementChild).toBe(slot);
    // The room reaches up under the system bar; the bar's surface fills that too.
    expect(slot.style.marginTop).toBe('calc(-1 * env(safe-area-inset-top))');
    expect(slot).toContainElement(bar);
    expect(bar.className).toMatch(/\babsolute\b/);
    expect(bar.className).toMatch(/\binset-x-0\b/);
    expect(bar.className).toMatch(/\btop-0\b/);
    expect(bar.className).toMatch(/\bbg-surface\b/);
    expect(bar.style.height).toBe('calc(60px + env(safe-area-inset-top))');
    // No scrim and no glass: the bar is solid, its buttons the match view's flat capsules.
    expect(within(slot).queryByTestId('diagram-top-scrim')).not.toBeInTheDocument();
    for (const id of ['diagram-undo', 'diagram-actions-open']) {
      expect(screen.getByTestId(id).className).toContain(matchCapsuleButtonStyle);
      expect(screen.getByTestId(id).className).not.toMatch(/backdrop-blur/);
    }
    expect(screen.getByTestId('diagram-frames').className).not.toMatch(/backdrop-blur/);
    const sheet = screen.getByRole('toolbar', { name: 'Tools' });
    expect(sheet).toBe(screen.getByTestId('diagram-sheet'));
    expect(slot.lastElementChild).toBe(sheet);
    expect(within(slot).getByTestId('diagram-field')).toContainElement(screen.getByTestId('drill-diagram-box'));
    expect(sheet).not.toContainElement(screen.getByTestId('drill-diagram-box'));
    // The magnets are 48 px flat discs, the tiles 56 px, the chips 44 px (on the open sheet).
    fireEvent.click(screen.getByTestId('diagram-sheet-expand'));
    const ballDisc = within(screen.getByTestId('diagram-tool-ball')).getByTestId('magnet-disc');
    expect(ballDisc).toHaveStyle({ width: '48px', height: '48px' });
    expect(ballDisc).toHaveAttribute('data-flat', 'true');
    expect(screen.getByTestId('diagram-tool-pass').className).toMatch(/h-\[56px\]/);
    ['diagram-size-open', 'diagram-sheet-layouts', 'diagram-sheet-actions'].forEach((id) => expect(screen.getByTestId(id).className).toMatch(/\bh-\[44px\]/));
    expect(within(screen.getByTestId('diagram-tool-select')).getByTestId('magnet-disc')).toHaveStyle({ width: '48px', height: '48px' });
    expect(screen.getByTestId('diagram-sheet-row-tiles').style.height).toBe('66px');
    expect(screen.getByTestId('diagram-sheet-row-chips').style.height).toBe('56px');
    // The chosen tool wears the action ring; the others stay flat (orange only for actions).
    fireEvent.click(screen.getByTestId('diagram-tool-pass'));
    if (screen.getByTestId('diagram-sheet').getAttribute('data-state') !== 'open') fireEvent.click(screen.getByTestId('diagram-sheet-expand'));
    expect(screen.getByTestId('diagram-tool-pass').className).toMatch(/shadow-\[0_0_0_2px_var\(--color-action\)\]/);
    expect(screen.getByTestId('diagram-tool-run').className).not.toMatch(/--color-action/);
  });
});

/**
 * #33 phases in the editor: "1 2 3 +" in the top bar (round 3). "+" copies the
 * frame shown; the coach moves players / the ball in it; frames are chosen,
 * moved and deleted; play previews the movement on the board.
 * @critical
 */
describe('DrillDiagramEditor: phases (#33)', () => {
  it('the phases sit in the top bar ("1 +", play); play needs two phases', () => {
    renderEditor(<DrillDiagramEditor value={null} onChange={jest.fn()} />);
    const bar = screen.getByTestId('diagram-bar');
    expect(within(bar).getByTestId('diagram-frames')).toBeInTheDocument();
    expect(screen.getByTestId('diagram-frame-1')).toHaveAttribute('aria-pressed', 'true');
    // One frame: nothing to play yet.
    expect(within(bar).getByTestId('diagram-frame-play')).toBeDisabled();
    tapBoard(50, 50);
    fireEvent.click(screen.getByTestId('diagram-frame-add'));
    expect(screen.getByTestId('diagram-frame-play')).toBeEnabled();
  });

  it('"+" copies the frame; a drag in frame 2 moves it only there; frame 1 keeps its picture', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={onChange} />);
    const startSpot = screen.getAllByTestId('diagram-player')[0].getAttribute('transform');
    fireEvent.click(screen.getByTestId('diagram-frame-add'));
    expect(screen.getByTestId('diagram-frame-2')).toHaveAttribute('aria-pressed', 'true');
    let d = lastDiagram(onChange);
    expect(d.phases).toHaveLength(1);
    expect(d.phases![0].arrows).toEqual([]);
    // The tip says what to do in a later frame.
    expect(screen.getByTestId('drill-diagram-hint')).toHaveTextContent('Phase 2: move the players and the ball');
    // a1 at (10, 10) = (50, 25) px; drag it to the middle in frame 2.
    dragBoard([50, 25], [100, 100], [170, 125]);
    d = lastDiagram(onChange);
    expect(d.players[0]).toMatchObject({ id: 'a1', x: 10, y: 10 });
    expect(d.phases![0].at.a1).toEqual({ x: 34, y: 50 });
    // Frame 1 shows the player where it was, frame 2 where it moved.
    fireEvent.click(screen.getByTestId('diagram-frame-1'));
    expect(screen.getAllByTestId('diagram-player')[0].getAttribute('transform')).toBe(startSpot);
    fireEvent.click(screen.getByTestId('diagram-frame-2'));
    expect(screen.getAllByTestId('diagram-player')[0].getAttribute('transform')).not.toBe(startSpot);
  });

  /** Owner 2026-12-10: up to six phases (was four). */
  it('frames are moved and deleted from the phase menu (undoable); at most six', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={onChange} />);
    for (let i = 0; i < 5; i++) fireEvent.click(screen.getByTestId('diagram-frame-add'));
    expect(screen.getByTestId('diagram-frame-6')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('diagram-frame-add')).not.toBeInTheDocument();
    expect(lastDiagram(onChange).phases).toHaveLength(5);
    // r9: the "..." menu no longer holds the phase rows.
    fireEvent.click(screen.getByTestId('diagram-actions-open'));
    expect(within(screen.getByTestId('diagram-actions-menu')).queryByTestId('diagram-frame-earlier')).toBeNull();
    fireEvent.click(screen.getByTestId('diagram-actions-menu-backdrop'));
    fromPhaseMenu('diagram-frame-earlier');
    expect(screen.getByTestId('diagram-frame-5')).toHaveAttribute('aria-pressed', 'true');
    fromPhaseMenu('diagram-frame-delete');
    expect(screen.queryByTestId('diagram-frame-6')).not.toBeInTheDocument();
    expect(lastDiagram(onChange).phases).toHaveLength(4);
    fireEvent.click(screen.getByTestId('diagram-undo'));
    expect(screen.getByTestId('diagram-frame-6')).toBeInTheDocument();
    // Down to one frame: an ordinary picture again.
    for (let i = 0; i < 5; i++) fromPhaseMenu('diagram-frame-delete');
    expect(screen.queryByTestId('diagram-frame-2')).not.toBeInTheDocument();
    expect(lastDiagram(onChange).phases).toBeUndefined();
  });

  it('play previews the movement on the board; a touch stops it', () => {
    const queue: FrameRequestCallback[] = [];
    const raf = jest.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => queue.push(cb));
    const caf = jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    try {
      renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
      const spot = () => screen.getAllByTestId('diagram-player')[0].getAttribute('transform');
      const first = spot();
      fireEvent.click(screen.getByTestId('diagram-frame-add'));
      dragBoard([50, 25], [100, 100], [170, 125]);
      const second = spot();
      fireEvent.click(screen.getByTestId('diagram-frame-play'));
      expect(screen.getByTestId('diagram-frame-play')).toHaveAccessibleName('Pause');
      // Playback starts on frame 1.
      expect(screen.getByTestId('diagram-frame-1')).toHaveAttribute('aria-pressed', 'true');
      const run = (now: number) => act(() => queue.splice(0).forEach((cb) => cb(now)));
      run(0);
      run(1300); // past the hold, into the move
      const moving = spot();
      expect(moving).not.toBe(first);
      expect(moving).not.toBe(second);
      // A touch stops the preview and gives the board back for editing (frame 2 was being edited).
      tapBoard(5, 5);
      expect(screen.getByTestId('diagram-frame-play')).toHaveAccessibleName('Play');
      expect(screen.getByTestId('diagram-frame-2')).toHaveAttribute('aria-pressed', 'true');
      expect(spot()).toBe(second);
    } finally {
      raf.mockRestore();
      caf.mockRestore();
    }
  });

  it('opens a stored phased drill on frame 1 and keeps the phases when saving untouched', () => {
    const onChange = jest.fn();
    const value: DrillDiagram = {
      ...drill().diagram!,
      objects: [{ id: 'o1', type: 'ball', x: 12, y: 12 }],
      phases: [{ at: { a1: { x: 34, y: 50 } }, arrows: [] }],
    };
    renderEditor(<DrillDiagramEditor value={value} onChange={onChange} />);
    expect(screen.getByTestId('diagram-frame-1')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('diagram-frame-2')).toBeInTheDocument();
    // Area change in frame 2 holds for every frame.
    fireEvent.click(screen.getByTestId('diagram-frame-2'));
    fromActions('diagram-area-full');
    const d = lastDiagram(onChange);
    expect(d.area).toBe('full');
    expect(d.phases).toHaveLength(1);
    expect(diagramAtFrame(d, 1).players[0]).toMatchObject({ x: 34, y: 50 });
    expect(diagramAtFrame(d, 0).players[0]).toMatchObject({ x: 10, y: 10 });
  });
});

/**
 * Owner 2026-12-08: route arrows through waypoints (a slalom) and the free pen.
 * The board reports 340 x 250 px (a half pitch): x px = x * 5, y px = y * 2.5.
 * @critical
 */
describe('DrillDiagramEditor: r9 "..." menu, phase menu, hint line and guide (owner 2026-12-13)', () => {
  /** @critical the approved menu: the field row, two switches, the colours, the guide and Clear - nothing else. */
  it('"...": KENTTÄ as five pictograms, snap, colours, select several (with its subline), how to draw, a separate red Clear', () => {
    renderEditor(<DrillDiagramEditor value={{ ...drill().diagram!, area: 'quarter' }} onChange={jest.fn()} />);
    fireEvent.click(screen.getByTestId('diagram-actions-open'));
    const menu = screen.getByTestId('diagram-actions-menu');
    const rows = Array.from(menu.querySelectorAll('[role^="menuitem"]')).map((b) => b.getAttribute('data-testid'));
    expect(rows).toEqual([
      'diagram-area-full',
      'diagram-area-half',
      'diagram-area-quarter',
      'diagram-area-eighth',
      'diagram-area-grid',
      // Owner r19: on a quarter, which of the 4 quarters (a mini pitch).
      'diagram-piece-0',
      'diagram-piece-1',
      'diagram-piece-2',
      'diagram-piece-3',
      'diagram-snap-guides',
      'diagram-snap-grid',
      'diagram-snap-off',
      'diagram-colors',
      'diagram-multi',
      'diagram-guide-open',
      // r28 O2 (owner option C): the drawing video, right under the guide.
      'diagram-video-open',
      'diagram-clear',
    ]);
    // Gone from the menu: the size, the ready layouts and the three phase rows.
    for (const gone of ['diagram-actions-size', 'diagram-formations-open', 'diagram-frame-earlier', 'diagram-frame-later', 'diagram-frame-delete']) {
      expect(within(menu).queryByTestId(gone)).toBeNull();
    }
    // One row of four, the chosen ringed amber with its label.
    const areas = screen.getByTestId('diagram-area-choices');
    expect(areas.className).toContain('flex gap-1');
    expect(screen.getByTestId('diagram-area-quarter')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('diagram-area-quarter').className).toContain('ring-action');
    expect(screen.getByTestId('diagram-area-full')).toHaveTextContent('Full');
    expect(screen.getByTestId('diagram-area-full')).toHaveAccessibleName('Full pitch');
    expect(screen.getByTestId('diagram-multi')).toHaveTextContent('Select severalor long-press a mark');
    expect(screen.getByTestId('diagram-clear').className).toContain('text-loss');
    // Without a piece picker (every area but the quarter and the eighth) it fits a 360 x 780 phone without
    // scrolling: the rows' heights (the label, the pictogram row, five 48 px rows, the 56 px two-line row,
    // two separators, the padding) under the menu's cap (72 % of the height). With one it scrolls.
    // r28: + the video row (two lines, 56 px).
    const heights = 26 + 82 + 48 * 4 + 56 * 2 + 2 * 9 + 12;
    expect(heights).toBeLessThanOrEqual(0.72 * 780);
    expect(heights).toBeLessThanOrEqual(780 - 118 - 60);
    // A pictogram switches the field and closes the menu.
    fireEvent.click(screen.getByTestId('diagram-area-grid'));
    expect(screen.queryByTestId('diagram-actions-menu')).not.toBeInTheDocument();
    expect(screen.getByTestId('drill-diagram-board')).toHaveAttribute('data-area', 'grid');
  });

  /**
   * Owner r19: any of the 4 quarters or 8 eighths, tapped on a small full pitch in "..." (and on the start
   * card after the area); the board keeps its shape and every item its place; one undo step.
   * @critical
   */
  it('the piece of the pitch: a quarter\'s 4 and an eighth\'s 8 on a mini pitch; the items stay; undo', () => {
    const onChange = jest.fn();
    const value = { ...drill().diagram!, area: 'eighth' as const, areaPart: 2 };
    renderEditor(<DrillDiagramEditor value={value} onChange={onChange} />);
    fireEvent.click(screen.getByTestId('diagram-actions-open'));
    const picker = screen.getByTestId('diagram-piece');
    expect(within(picker).getAllByRole('menuitemradio')).toHaveLength(8);
    expect(screen.getByTestId('diagram-piece-2')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('diagram-piece-2')).toHaveAccessibleName('Top end, halfway side, left touchline');
    expect(screen.getByTestId('diagram-piece-name')).toHaveTextContent('Top end, halfway side, left touchline');
    fireEvent.click(screen.getByTestId('diagram-piece-7'));
    expect(screen.queryByTestId('diagram-actions-menu')).not.toBeInTheDocument();
    const saved = onChange.mock.calls[onChange.mock.calls.length - 1][0];
    expect(saved.areaPart).toBe(7);
    expect(saved.area).toBe('eighth');
    expect(saved.players).toEqual(value.players);
    expect(saved.objects).toEqual(value.objects);
    // One undo step back to the piece before.
    fireEvent.click(screen.getByTestId('diagram-undo'));
    expect(onChange.mock.calls[onChange.mock.calls.length - 1][0].areaPart).toBe(2);
    // The quarter: 4 pieces; switching from the eighth keeps the same corner (eighth 2 -> quarter 0).
    fireEvent.click(screen.getByTestId('diagram-actions-open'));
    fireEvent.click(screen.getByTestId('diagram-area-quarter'));
    fireEvent.click(screen.getByTestId('diagram-actions-open'));
    expect(within(screen.getByTestId('diagram-piece')).getAllByRole('menuitemradio')).toHaveLength(4);
    expect(screen.getByTestId('diagram-piece-0')).toHaveAttribute('aria-checked', 'true');
    expect(onChange.mock.calls[onChange.mock.calls.length - 1][0]).not.toHaveProperty('areaPart');
    // No pieces on the other areas.
    fireEvent.click(screen.getByTestId('diagram-area-full'));
    fireEvent.click(screen.getByTestId('diagram-actions-open'));
    expect(screen.queryByTestId('diagram-piece')).not.toBeInTheDocument();
  });

  /** @critical the phase menu under the active number: duplicate (with arrows), move, delete; one undo step each. */
  it('the active number opens "Phase n / N": duplicate copies the phase WITH its arrows; earlier / later; delete', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={onChange} />);
    const arrows = drill().diagram!.arrows;
    expect(arrows.length).toBeGreaterThan(0);
    // The active number carries the cue (a chevron inside the pill).
    const active = screen.getByTestId('diagram-frame-1');
    expect(active).toHaveAttribute('aria-haspopup', 'menu');
    expect(active.querySelector('svg')).not.toBeNull();
    fireEvent.click(active);
    expect(screen.getByTestId('diagram-phase-menu-title')).toHaveTextContent('Phase 1 / 1');
    // One phase: only Monista and the line on what two phases give.
    expect(screen.getByTestId('diagram-phase-menu-one')).toHaveTextContent('With two phases, ▶ plays the movement.');
    expect(screen.queryByTestId('diagram-frame-earlier')).toBeNull();
    expect(screen.queryByTestId('diagram-frame-delete')).toBeNull();
    fireEvent.click(screen.getByTestId('diagram-frame-duplicate'));
    expect(screen.queryByTestId('diagram-phase-menu')).toBeNull();
    let d = lastDiagram(onChange);
    expect(d.phases).toHaveLength(1);
    expect(d.phases![0].arrows).toEqual(arrows);
    expect(screen.getByTestId('diagram-frame-2')).toHaveAttribute('aria-pressed', 'true');
    // "+" keeps its own behaviour: a phase without arrows.
    fireEvent.click(screen.getByTestId('diagram-frame-add'));
    d = lastDiagram(onChange);
    expect(d.phases![1].arrows).toEqual([]);
    // Phase 3 of 3: earlier moves it to 2 (the menu stays open, following it), then delete.
    fromPhaseMenu('diagram-frame-earlier');
    expect(screen.getByTestId('diagram-phase-menu-title')).toHaveTextContent('Phase 2 / 3');
    expect(screen.getByTestId('diagram-frame-later')).not.toBeDisabled();
    fireEvent.click(screen.getByTestId('diagram-frame-delete'));
    expect(lastDiagram(onChange).phases).toHaveLength(1);
    // Each one undo step: the delete comes back.
    fireEvent.click(screen.getByTestId('diagram-undo'));
    expect(lastDiagram(onChange).phases).toHaveLength(2);
  });

  it('the phase menu at six phases: Monista is off with the reason; Escape, a tap outside and back close it', async () => {
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
    for (let i = 0; i < 5; i++) fireEvent.click(screen.getByTestId('diagram-frame-add'));
    fireEvent.click(screen.getByTestId('diagram-frame-6'));
    expect(screen.getByTestId('diagram-frame-duplicate')).toBeDisabled();
    expect(screen.getByTestId('diagram-frame-duplicate')).toHaveTextContent('At most 6 phases');
    // Escape closes the menu only (the editor stays).
    fireEvent.keyDown(screen.getByTestId('diagram-phase-menu'), { key: 'Escape' });
    expect(screen.queryByTestId('diagram-phase-menu')).toBeNull();
    expect(screen.getByTestId('diagram-fullscreen')).toBeInTheDocument();
    // A tap outside.
    fireEvent.click(screen.getByTestId('diagram-frame-6'));
    fireEvent.click(screen.getByTestId('diagram-phase-menu-backdrop'));
    expect(screen.queryByTestId('diagram-phase-menu')).toBeNull();
    // The phone's back.
    fireEvent.click(screen.getByTestId('diagram-frame-6'));
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.queryByTestId('diagram-phase-menu')).toBeNull();
    expect(screen.getByTestId('diagram-fullscreen')).toBeInTheDocument();
  });

  it('the compact capsule (dots): the active number still opens its menu', () => {
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByTestId('diagram-frame-add'));
    const active = document.querySelector('[data-testid="diagram-frame-cells"] [data-active="true"]') as HTMLElement;
    expect(active).toHaveTextContent('4');
    fireEvent.click(active);
    expect(screen.getByTestId('diagram-phase-menu-title')).toHaveTextContent('Phase 4 / 4');
  });

  /**
   * r28 O2: the drawing video - a quiet link under the form's picture (option A) and a row in "..." (option C).
   * r33 T10: both play in the app's own full-screen player (youtube-nocookie), not in YouTube.
   */
  it('the drawing video: under the empty card and the drawn picture, and in "..." under the guide; it plays in the app', () => {
    // This file's mocked i18n has no language: the app's default, Finnish (the texts are the English fallbacks).
    const video = FEATURE_VIDEOS.drawDrill.fi;
    const embed = featureVideoEmbedUrl(video);
    const { unmount } = render(<DrillDiagramEditor value={null} onChange={jest.fn()} />);
    const empty = screen.getByTestId('drill-form-video');
    expect(empty).toHaveAttribute('href', video.url);
    expect(empty).not.toHaveAttribute('target');
    expect(empty).toHaveTextContent(`Watch the video (${video.length})`);
    fireEvent.click(empty);
    expect(screen.getByTestId('video-player-frame')).toHaveAttribute('src', embed);
    fireEvent.click(screen.getByTestId('video-player-close'));
    expect(screen.queryByTestId('video-player-frame')).not.toBeInTheDocument();
    unmount();
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
    fireEvent.click(screen.getByTestId('diagram-actions-open'));
    const row = screen.getByTestId('diagram-video-open');
    expect(row).toHaveAttribute('href', video.url);
    expect(row).not.toHaveAttribute('target');
    expect(row).toHaveTextContent(`Watch the videoDraw a drill · ${video.length}`);
    // A tap closes the menu and plays the video over the editor.
    fireEvent.click(row);
    expect(screen.queryByTestId('diagram-actions-menu')).not.toBeInTheDocument();
    expect(screen.getByTestId('video-player-frame')).toHaveAttribute('src', embed);
    fireEvent.click(screen.getByTestId('video-player-close'));
    fireEvent.click(screen.getByTestId('diagram-fullscreen-done'));
    expect(screen.getByTestId('drill-form-video')).toHaveAttribute('href', video.url);
  });

  /**
   * r28 O3: the drawn picture is never smaller than the empty "Piirrä harjoite" card was - the full card
   * width where its shape allows, and a portrait picture (the half pitch, the default) as tall or taller.
   * @critical
   */
  it('the form picture: at least the empty card\'s size on a phone, the full width where the shape allows', () => {
    for (const [w, h] of [[380, 892], [328, 740], [412, 915]] as const) {
      for (const area of ['full', 'half', 'quarter', 'eighth', 'grid'] as const) {
        const spec = { ...drill().diagram!, area };
        const card = formCardFit(w, h, spec);
        const cardW = card.boxW + 2 * FORM_CARD_FRAME;
        const cardH = card.boxH + 2 * FORM_CARD_FRAME;
        const pic = formPictureFit(w, h, spec);
        expect(pic.boxW).toBeLessThanOrEqual(w);
        expect(pic.boxW).toBeGreaterThanOrEqual(cardW);
        expect(pic.boxW * pic.boxH).toBeGreaterThanOrEqual(cardW * cardH);
        // A wide picture fills the card's width (its height then follows its shape).
        if (displayAspect(spec) >= 1) expect(pic.boxW).toBe(w);
      }
      // The owner's case: the default half pitch was drawn much smaller (r28 O3) - now both sides are larger.
      const half = { ...drill().diagram!, area: 'half' as const };
      const card = formCardFit(w, h, half);
      const pic = formPictureFit(w, h, half);
      expect(pic.boxH).toBeGreaterThanOrEqual(card.boxH + 2 * FORM_CARD_FRAME);
      expect(pic.boxW).toBeGreaterThanOrEqual(card.boxW + 2 * FORM_CARD_FRAME);
    }
  });

  /** @critical the "?" opens the guide at "Draw a drill" over the editor; back returns to the editor, not out of it. */
  it('the panel title row has a "?" that opens the guide at its section; back and its close return to the editor', async () => {
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
    expect(screen.getByTestId('drill-diagram-hint')).toHaveTextContent('Tap an item to select it, or drag over several.');
    fireEvent.click(screen.getByTestId('diagram-help'));
    const section = await screen.findByTestId('guide-draw-drill');
    expect(section).toHaveAttribute('data-open', 'true');
    expect(section).toHaveTextContent('Draw a drill');
    expect(section).toHaveTextContent('New');
    // Owner r16: the pen got its own line (the panels no longer carry the hints); r19: the part of the pitch; r20: the futsal court's size.
    expect(within(section).getAllByRole('listitem')).toHaveLength(21);
    expect(section).toHaveTextContent('Pick the colour and the line width in the bottom panel.');
    expect(section).toHaveTextContent('it sits on the line, the net facing out');
    expect(section).toHaveTextContent("the opposite side stays put");
    expect(screen.getByTestId('instructions-modal').className).toContain('z-[95]');
    // The phone's back closes the guide; the editor stays open underneath.
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.queryByTestId('instructions-modal')).toBeNull();
    expect(screen.getByTestId('diagram-fullscreen')).toBeInTheDocument();
    // "Näin piirrät" in "..." opens it too; Escape closes only the guide.
    fromActions('diagram-guide-open');
    await screen.findByTestId('guide-draw-drill');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('instructions-modal')).toBeNull();
    expect(screen.getByTestId('diagram-fullscreen')).toBeInTheDocument();
  });

  // Owner r16: the panels have no hint line; the tool's words are read out, and the guide ("?") has the details.
  it('hints per tool are read out: an arrow from a player or the ball; a goal placed by a tap', () => {
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
    pickTool('pass');
    expect(screen.getByTestId('drill-diagram-hint')).toHaveTextContent('Drag from a player or the ball, or tap an empty spot where the arrow starts.');
    expect(screen.queryByTestId('diagram-edge-text')).not.toBeInTheDocument();
    pickTool('goal');
    expect(screen.getByTestId('drill-diagram-hint')).toHaveTextContent('Tap the field to place: Goal');
  });
});

describe('DrillDiagramEditor: route arrows and the pen', () => {
  const routeDiagram = (): DrillDiagram => ({
    v: 2,
    area: 'half',
    players: [{ id: 'p1', x: 60, y: 95, side: 'A' }],
    objects: [],
    arrows: [{ kind: 'drib', from: [34, 90], to: [34, 10] }],
    zones: [],
    texts: [],
  });
  const handle = (kind: string, i = 0) => screen.getAllByTestId(`diagram-handle-${kind}`)[i];
  const spot = (el: Element): [number, number] => {
    const m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(el.getAttribute('transform') ?? '')!;
    return [Number(m[1]), Number(m[2])];
  };

  it('select an arrow, tap its line to add a waypoint, drag it, double-tap to remove it', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={routeDiagram()} onChange={onChange} />);
    // The first tap selects the arrow; its bend handle shows (no waypoints yet).
    tapBoard(170, 125);
    expect(screen.getByTestId('diagram-handle-bend')).toBeInTheDocument();
    expect(screen.getByTestId('drill-diagram-hint')).toHaveTextContent('Drag the line to add a bend point.');
    // A tap on the selected arrow's line adds a waypoint there (the "x" shows by it).
    tapBoard(170, 175);
    expect(lastDiagram(onChange).arrows[0].via).toEqual([[34, 70]]);
    expect(screen.queryByTestId('diagram-handle-bend')).not.toBeInTheDocument();
    expect(screen.getByTestId('diagram-handle-viaRemove')).toBeInTheDocument();
    // Drag the waypoint sideways: the route bends round it.
    dragBoard([170, 175], [190, 175], [220, 175]);
    expect(lastDiagram(onChange).arrows[0].via).toEqual([[44, 70]]);
    expect(screen.getByTestId('diagram-arrow')).toHaveAttribute('data-via', '1');
    // A drag on the line elsewhere puts a second waypoint in and moves it with the finger.
    dragBoard([170, 50], [140, 50], [120, 50]);
    expect(lastDiagram(onChange).arrows[0].via).toEqual([
      [44, 70],
      [24, 20],
    ]);
    // Double-tap the first one: gone.
    const [x, y] = spot(handle('via', 0));
    tapBoard(x, y);
    tapBoard(x, y);
    expect(lastDiagram(onChange).arrows[0].via).toEqual([[24, 20]]);
    // One undo brings it back.
    fireEvent.click(screen.getByTestId('diagram-undo'));
    expect(lastDiagram(onChange).arrows[0].via).toHaveLength(2);
  });

  it('a tap on a waypoint shows its "x"; the "x" removes it; "Straighten" takes them all away', () => {
    const onChange = jest.fn();
    const value = routeDiagram();
    value.arrows[0] = { ...value.arrows[0], via: [[44, 70], [24, 40]] };
    renderEditor(<DrillDiagramEditor value={value} onChange={onChange} />);
    tapBoard(220, 175); // on the route: selects it
    expect(screen.getAllByTestId('diagram-handle-via')).toHaveLength(2);
    expect(screen.queryByTestId('diagram-handle-viaRemove')).not.toBeInTheDocument();
    tapBoard(...spot(handle('via', 1)));
    const x = screen.getByTestId('diagram-handle-viaRemove');
    tapBoard(...spot(x));
    expect(lastDiagram(onChange).arrows[0].via).toEqual([[44, 70]]);
    fireEvent.click(screen.getByTestId('diagram-arrow-straighten'));
    expect(lastDiagram(onChange).arrows[0]).toEqual({ kind: 'drib', from: [34, 90], to: [34, 10] });
  });

  it('the pen draws a stroke in the colour picked; the stroke is selected and deleted like any item', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={routeDiagram()} onChange={onChange} />);
    pickTool('pen');
    // The pen on the open sheet; its colours and widths there too.
    expect(screen.getByTestId('diagram-tool-pen')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('diagram-sheet')).toContainElement(screen.getByTestId('diagram-pen'));
    expect(screen.getByTestId('drill-diagram-hint')).toHaveTextContent('Draw with your finger.');
    fireEvent.click(screen.getByTestId('diagram-pen-color-red'));
    fireEvent.click(screen.getByTestId('diagram-pen-w-2'));
    expect(screen.getByTestId('diagram-pen-color-red')).toHaveAttribute('aria-pressed', 'true');
    // A tap leaves nothing; a stroke over a player draws (it does not drag the player).
    tapBoard(100, 100);
    expect(screen.queryByTestId('diagram-drawing')).not.toBeInTheDocument();
    dragBoard([250, 200], [270, 190], [290, 200], [300, 230], [280, 240], [255, 232]);
    expect(screen.getByTestId('diagram-drawing')).toHaveAttribute('data-color', 'red');
    const d = lastDiagram(onChange);
    expect(d.players[0]).toMatchObject({ x: 60, y: 95 });
    expect(d.drawings).toHaveLength(1);
    expect(d.drawings![0]).toMatchObject({ color: 'red', w: 2 });
    expect(d.drawings![0].points.length).toBeGreaterThanOrEqual(2);
    // Select it with a tap on its line, recolour it, then delete it.
    fireEvent.click(screen.getByTestId('diagram-tool-select'));
    const [px0, py0] = d.drawings![0].points[0];
    tapBoard(px0 * 5, py0 * 2.5);
    expect(screen.getByTestId('diagram-drawing-style')).toBeInTheDocument();
    // Owner r16: the pen's colours are white, yellow (gold) and red; the old yellow-white is offered as white.
    expect(screen.queryByTestId('diagram-drawing-style-color-yellow')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('diagram-drawing-style-color-gold'));
    expect(lastDiagram(onChange).drawings![0].color).toBe('gold');
    fireEvent.click(screen.getByTestId('diagram-delete'));
    expect(screen.queryByTestId('diagram-drawing')).not.toBeInTheDocument();
    expect(lastDiagram(onChange).drawings).toBeUndefined();
  });

  it('the pen is in the Draw group of the dock', () => {
    render(<DrillDiagramEditor value={routeDiagram()} onChange={jest.fn()} />);
    fireEvent.click(screen.getByTestId('diagram-fullscreen-open'));
    pickTool('pen');
    expect(screen.getByTestId('diagram-pen')).toBeInTheDocument();
  });
});

/** The own drills' grid (the starter drills sit under it with names of their own). */
const ownSection = () => screen.getByTestId('drill-own-section');
const openOwn = (name: string) => fireEvent.click(within(ownSection()).getByRole('button', { name: `Open: ${name}` }));
/** An own drill's read view, then "Edit". */
const editOwn = (name: string) => {
  openOwn(name);
  fireEvent.click(screen.getByTestId('drill-detail-edit'));
};
const openFilters = () => fireEvent.click(screen.getByTestId('drill-filter-open'));
/** The magnifier opens the search across the row (r13). */
const openSearch = () => fireEvent.click(screen.getByTestId('drill-search-open'));
const summary = () => screen.getByTestId('drill-filter-summary');
const closeFilters = () => fireEvent.click(screen.getByTestId('filter-done'));

describe('DrillLibrary', () => {
  /**
   * r33 T5: a grid/list toggle next to the filter button, remembered on this device. A list row:
   * a small 2:3 picture, the name, the details and the themes. T1: cards keep the 2:3 frame.
   */
  it('switches between cards and a list, and remembers the choice', () => {
    mockInitial = [drill({ id: 'own1', name: 'Kolmiot', durationMinutes: 12, playersMin: 4, playersMax: 8, focusTags: ['passing'] })];
    window.localStorage.removeItem('matchops.training.drillLayout');
    const { unmount } = render(<DrillLibrary />);
    const toggle = screen.getByTestId('drill-layout-toggle');
    expect(toggle).toHaveAttribute('data-layout', 'grid');
    expect(toggle).toHaveAccessibleName('Show as a list');
    expect(screen.getAllByTestId('drill-card')).toHaveLength(1);
    expect(within(screen.getAllByTestId('drill-card')[0]).getByTestId('drill-frame')).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.queryByTestId('drill-card')).not.toBeInTheDocument();
    const row = screen.getByTestId('drill-row');
    expect(within(row).getByTestId('drill-row-name')).toHaveTextContent('Kolmiot');
    expect(within(row).getByTestId('drill-row-themes')).toHaveTextContent('Passing');
    expect(within(row).getByTestId('drill-frame')).toBeInTheDocument();
    expect(screen.getAllByTestId('starter-row').length).toBeGreaterThan(0);
    expect(screen.getByTestId('drill-layout-toggle')).toHaveAccessibleName('Show as cards');
    expect(window.localStorage.getItem('matchops.training.drillLayout')).toBe('list');
    unmount();
    render(<DrillLibrary />);
    expect(screen.getByTestId('drill-layout-toggle')).toHaveAttribute('data-layout', 'list');
    expect(screen.getByTestId('drill-row')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('drill-layout-toggle'));
    expect(window.localStorage.getItem('matchops.training.drillLayout')).toBe('grid');
    window.localStorage.removeItem('matchops.training.drillLayout');
  });

  /**
   * T26 (owner 2026-12-18): no own drills yet = a compact card that speaks of OWN drills (the
   * starter drills are right below), no big icon, one button.
   */
  it('no own drills yet: the compact own-drills card, the starter drills under it; Save needs a name', async () => {
    render(<DrillLibrary />);
    const empty = screen.getByTestId('drill-empty');
    expect(within(empty).getByRole('heading', { name: 'No drills of your own yet' })).toBeInTheDocument();
    expect(empty).toHaveTextContent('Make your own or start from a ready drill below.');
    expect(within(empty).getAllByRole('button').map((b) => b.textContent)).toEqual(['Add your own drill']);
    // No big icon: the card holds no picture of its own.
    expect(empty.querySelectorAll('svg')).toHaveLength(0);
    expect(screen.getByTestId('starter-drills')).toBeInTheDocument();
    expect(screen.queryByTestId('drill-browse-starters')).not.toBeInTheDocument();
    expect(screen.queryByTestId('drill-no-results')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('drill-new-first'));
    expect(screen.getByRole('heading', { name: 'New drill' })).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Give the drill a name.');
    expect(mockSave).not.toHaveBeenCalled();
  });

  /** T26: the card shows only with 0 own drills in total, in "Kaikki" with no search and no filter. @edge-case */
  it('T26: a search, a filter or the Omat chip shows the usual no-results line, not the own-drills card', () => {
    render(<DrillLibrary />);
    expect(screen.getByTestId('drill-empty')).toBeInTheDocument();
    // A search that finds nothing: the usual line.
    openSearch();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzz' } });
    expect(screen.queryByTestId('drill-empty')).not.toBeInTheDocument();
    expect(screen.getByTestId('drill-no-results')).toBeInTheDocument();
    // A search that finds starter drills: no card either.
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'afraid' } });
    expect(screen.queryByTestId('drill-empty')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('drill-search-close'));
    expect(screen.getByTestId('drill-empty')).toBeInTheDocument();
    // A filter: no card.
    openFilters();
    fireEvent.click(screen.getByTestId('filter-age-6-9'));
    closeFilters();
    expect(screen.queryByTestId('drill-empty')).not.toBeInTheDocument();
  });

  it('T26: the Omat chip with no own drills shows the no-results line; one own drill hides the card', () => {
    const { unmount } = render(<DrillLibrary />);
    fireEvent.click(screen.getByTestId('drill-view-own'));
    expect(screen.queryByTestId('drill-empty')).not.toBeInTheDocument();
    expect(screen.getByTestId('drill-no-results')).toBeInTheDocument();
    unmount();
    mockInitial = [drill()];
    render(<DrillLibrary />);
    expect(screen.queryByTestId('drill-empty')).not.toBeInTheDocument();
  });

  /** T25 (owner 2026-12-18): two lines reserved for the details on every card; "…" only past two lines. */
  it('T25: every card reserves two lines for its details', () => {
    render(<DrillLibrary />);
    const metas = screen.getAllByTestId('drill-card-meta');
    expect(metas.length).toBeGreaterThan(1);
    for (const m of metas) {
      expect(m.className).toContain('line-clamp-2');
      expect(m.className).toContain('min-h-[2.6em]');
      expect(m.className).not.toMatch(/\btruncate\b/);
    }
  });

  /** @critical create a drill with a picture and see it in the library */
  /**
   * Owner r19: "Laji" for EVERY coach - a football-only coach too: in view on the library (Kaikki |
   * Jalkapallo | Futsal, the app's segments), in the filter sheet and on the drill form. Picking futsal
   * shows the futsal starter drills (the indoor ones); the new drill still starts on football.
   * @critical
   */
  it('a football-only coach sees the sport choice in view: the library, the filters and the drill form', () => {
    render(<DrillLibrary />);
    const sport = screen.getByTestId('drill-library-sport');
    expect(sport).toHaveAttribute('role', 'group');
    expect(screen.getByTestId('drill-library-sport-all')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Throw and control')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('drill-library-sport-futsal'));
    expect(screen.getByTestId('drill-library-sport-futsal')).toHaveAttribute('aria-pressed', 'true');
    // The futsal starter drills: only the indoor ones (no throw-ins); the sport is in view, so not on the Suodata count.
    expect(screen.queryByText('Throw and control')).not.toBeInTheDocument();
    expect(screen.queryByTestId('drill-filter-count')).not.toBeInTheDocument();
    openFilters();
    expect(screen.getByTestId('filter-card-sport')).toBeInTheDocument();
    expect(screen.getByTestId('filter-sport-futsal')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('library-filter-sheet').querySelector('button[aria-label="Close"]')!);
    fireEvent.click(screen.getByTestId('drill-library-sport-all'));
    fireEvent.click(screen.getByTestId('drill-new'));
    expect(screen.getByTestId('drill-sport-row')).toBeInTheDocument();
    expect(screen.getByTestId('drill-sport-soccer')).toHaveAttribute('aria-pressed', 'true');
  });

  /**
   * Owner r18: a futsal coach picks the sport on the drill; the drill and its drawing are saved on it,
   * and the library filters by it. A coach whose teams are all futsal starts new drills on futsal.
   * @critical
   */
  it('a futsal coach: "Laji" on the drill (saved with the drawing on the court) and in the filters', async () => {
    mockSports = { main: 'futsal' };
    mockInitial = [drill({ id: 'own_soccer', name: 'Pitch rondo', gameType: 'soccer' })];
    render(<DrillLibrary />);
    openFilters();
    expect(screen.getByTestId('filter-card-sport')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('filter-sport-futsal'));
    expect(screen.getByTestId('filter-sport-futsal')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('library-filter-sheet').querySelector('button[aria-label="Close"]')!);
    expect(screen.queryByText('Pitch rondo')).not.toBeInTheDocument();
    // The futsal starter drills: only the indoor ones (no throw-ins).
    expect(screen.queryByText('Throw and control')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('drill-new'));
    expect(screen.getByTestId('drill-sport-futsal')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(screen.getByTestId('drill-name'), { target: { value: 'Sali' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect((mockSave.mock.calls[0][0] as Drill).gameType).toBe('futsal');
  });

  it('a futsal drill switched to football is saved as football, its drawing off the futsal court', async () => {
    mockSports = { main: 'soccer' };
    const d = drill({ id: 'own_f', name: 'Sali', gameType: 'futsal' });
    mockInitial = [{ ...d, diagram: d.diagram ? { ...d.diagram, court: 'futsal' } : null }];
    render(<DrillLibrary />);
    fireEvent.click(screen.getByText('Sali'));
    fireEvent.click(screen.getByTestId('drill-detail-edit'));
    expect(screen.getByTestId('drill-sport-futsal')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('drill-sport-soccer'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    const saved = mockSave.mock.calls[0][0] as Drill;
    expect(saved.gameType).toBe('soccer');
    expect(saved.diagram).not.toHaveProperty('court');
  });

  it('creates a drill with details and a diagram', async () => {
    render(<DrillLibrary />);
    fireEvent.click(screen.getByTestId('drill-new'));
    // r5: the picture first, then the name, then the facts.
    const form = screen.getByTestId('drill-editor');
    const order = ['drill-editor-diagram', 'drill-name', 'drill-meta', 'drill-description', 'drill-points'].map((id) => within(form).getByTestId(id));
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    fireEvent.change(screen.getByTestId('drill-name'), { target: { value: '  Kolmiosyötöt ' } });
    fireEvent.change(screen.getByTestId('drill-category'), { target: { value: 'rondo' } });
    fireEvent.click(screen.getByRole('button', { name: 'More minutes' }));
    fireEvent.change(screen.getByTestId('drill-description'), { target: { value: 'Ensimmäinen kappale.\n\nToinen kappale.' } });
    fireEvent.change(screen.getByTestId('drill-points'), { target: { value: 'Katse ylös\n\nAvaa vartalo' } });
    // P: a fixed type from the list, then an own thing (free text).
    fireEvent.click(screen.getByTestId('drill-equipment-add'));
    fireEvent.click(screen.getByTestId('drill-equipment-add-cone'));
    fireEvent.change(screen.getAllByTestId('drill-equipment-quantity')[0], { target: { value: '6' } });
    fireEvent.click(screen.getByTestId('drill-equipment-add'));
    // A type already in the list is not offered twice.
    expect(screen.queryByTestId('drill-equipment-add-cone')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('drill-equipment-add-own'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Equipment 2' }), { target: { value: ' liivisarja ' } });
    // D1: the name takes the row and the count a fixed width.
    const nameField = screen.getByTestId('drill-equipment-name');
    const quantityField = screen.getAllByTestId('drill-equipment-quantity')[1];
    expect(nameField).toHaveValue(' liivisarja ');
    expect(nameField.className.split(' ')).toEqual(expect.arrayContaining(['min-w-0']));
    expect(nameField.parentElement!.className.split(' ')).toEqual(expect.arrayContaining(['flex-1', 'min-w-0']));
    expect(quantityField.className.split(' ')).toEqual(expect.arrayContaining(['w-7']));
    expect(quantityField.parentElement!.className.split(' ')).toEqual(expect.arrayContaining(['flex-none']));
    // The picture is drawn on the full screen (the form shows a preview).
    fireEvent.click(screen.getByTestId('diagram-fullscreen-open'));
    tapBoard(100, 100);
    fireEvent.click(screen.getByTestId('diagram-fullscreen-done'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });

    expect(mockSave).toHaveBeenCalledTimes(1);
    const saved = mockSave.mock.calls[0][0] as Drill;
    expect(saved).toMatchObject({
      name: 'Kolmiosyötöt',
      category: 'rondo',
      durationMinutes: 15,
      description: 'Ensimmäinen kappale.\n\nToinen kappale.',
      coachingPoints: ['Katse ylös', 'Avaa vartalo'],
      equipment: [
        { type: 'cones', kind: 'cone', quantity: 6 },
        { type: 'liivisarja', quantity: 1 },
      ],
      source: 'own',
    });
    expect(saved.diagram?.players).toHaveLength(1);
    expect(saved.diagram?.v).toBe(2);
    await waitFor(() => expect(screen.queryByTestId('drill-editor')).not.toBeInTheDocument());
    expect(screen.getAllByTestId('drill-card')).toHaveLength(1);
    expect(within(ownSection()).getByText('Kolmiosyötöt')).toBeInTheDocument();
  });

  /**
   * O10 (owner 2026-12-17): Painopisteet always; Tekninen / Taktinen sisältö are lists of their own
   * behind a quiet button each (no heading selector any more); an emptied list is not saved.
   */
  it('Painopisteet always; "+ Technical content" / "+ Tactical content" open their own lists', async () => {
    mockInitial = [drill()];
    render(<DrillLibrary />);
    editOwn('Rondo 4v1');
    expect(screen.queryByTestId('drill-points-heading')).not.toBeInTheDocument();
    expect(screen.queryByTestId('drill-technical-points')).not.toBeInTheDocument();
    expect(screen.getByTestId('drill-technical-add')).toHaveTextContent('Technical content');
    expect(screen.getByTestId('drill-tactical-add')).toHaveTextContent('Tactical content');
    fireEvent.click(screen.getByTestId('drill-technical-add'));
    expect(screen.queryByTestId('drill-technical-add')).not.toBeInTheDocument();
    fireEvent.change(screen.getByTestId('drill-technical-points'), { target: { value: 'Sisäsyrjä\n\n  Nilkka lukkoon ' } });
    fireEvent.click(screen.getByTestId('drill-tactical-add'));
    // Opened but left empty: not saved.
    fireEvent.change(screen.getByTestId('drill-tactical-points'), { target: { value: '   ' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    const saved = mockSave.mock.calls[0][0] as Drill;
    expect(saved.technicalPoints).toEqual(['Sisäsyrjä', 'Nilkka lukkoon']);
    expect(saved).not.toHaveProperty('tacticalPoints');
    expect(saved).not.toHaveProperty('pointsHeading');
  });

  it('a drill with a technical list opens with it showing; emptying it removes the list', async () => {
    mockInitial = [drill({ technicalPoints: ['Sisäsyrjä'] })];
    render(<DrillLibrary />);
    editOwn('Rondo 4v1');
    expect(screen.getByTestId('drill-technical-points')).toHaveValue('Sisäsyrjä');
    expect(screen.queryByTestId('drill-technical-add')).not.toBeInTheDocument();
    fireEvent.change(screen.getByTestId('drill-technical-points'), { target: { value: '' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    expect(mockSave.mock.calls[0][0]).not.toHaveProperty('technicalPoints');
  });

  /** Owner 2026-12-04: player count min-max and focus tags (fixed list + own). */
  it('sets a player count and focus tags; the filter sheet narrows by them', async () => {
    mockInitial = [drill({ id: 'other', name: 'Pujottelu', category: 'technical', playersMin: 1, playersMax: 2 })];
    render(<DrillLibrary />);
    fireEvent.click(screen.getByTestId('drill-new'));
    fireEvent.change(screen.getByTestId('drill-name'), { target: { value: 'Kolmiot' } });
    // Reversed ends are put in order on save.
    fireEvent.change(screen.getByTestId('drill-players-min'), { target: { value: '8' } });
    fireEvent.change(screen.getByTestId('drill-players-max'), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Passing' }));
    expect(screen.getByRole('button', { name: 'Passing' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(screen.getByTestId('drill-own-tag-input'), { target: { value: ' Kolmio ' } });
    fireEvent.click(screen.getByTestId('drill-own-tag-add'));
    fireEvent.change(screen.getByTestId('drill-own-tag-input'), { target: { value: 'kolmio' } });
    fireEvent.keyDown(screen.getByTestId('drill-own-tag-input'), { key: 'Enter' });
    expect(screen.getAllByTestId('drill-own-tag')).toHaveLength(1);
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    expect(mockSave.mock.calls[0][0]).toMatchObject({ playersMin: 4, playersMax: 8, focusTags: ['passing', 'Kolmio'] });
    await waitFor(() => expect(screen.queryByTestId('drill-editor')).not.toBeInTheDocument());
    expect(within(ownSection()).getByText(/4–8 pl\./)).toBeInTheDocument();

    // The own theme is a Teemat choice in the sheet; it narrows the own drills (and the starter drills: none has it).
    openFilters();
    fireEvent.click(within(screen.getByTestId('filter-tags')).getByRole('button', { name: 'Kolmio' }));
    expect(screen.getByTestId('filter-done')).toHaveTextContent('Show 1');
    closeFilters();
    expect(screen.getAllByTestId('drill-card')).toHaveLength(1);
    expect(screen.queryByTestId('starter-drills')).not.toBeInTheDocument();
    expect(screen.getByTestId('drill-filter-count')).toHaveTextContent('1');
    expect(screen.getByTestId('drill-filter-open')).toHaveAttribute('data-on', 'true');
    // The summary line names it; its x takes it away.
    expect(summary()).toHaveTextContent('Filters: Kolmio');
    fireEvent.click(screen.getByTestId('drill-filter-summary-clear'));
    expect(screen.queryByTestId('drill-filter-summary')).not.toBeInTheDocument();
    expect(screen.queryByTestId('drill-filter-count')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('drill-card')).toHaveLength(2);
    // r29 O13: a drill card has the shared 5 px corner (.drill-card), no rounded-* of its own.
    for (const card of screen.getAllByTestId('drill-card')) {
      expect(card).toHaveClass('drill-card');
      expect(card.className).not.toMatch(/\brounded-/);
    }

    // Players: the stepper starts at 10, goes down to 2.
    openFilters();
    fireEvent.click(screen.getByTestId('filter-players-more'));
    expect(screen.getByTestId('filter-players-value')).toHaveTextContent('10 players');
    for (let i = 0; i < 8; i++) fireEvent.click(screen.getByTestId('filter-players-less'));
    expect(screen.getByTestId('filter-players-value')).toHaveTextContent('2 players');
    closeFilters();
    expect(screen.getAllByTestId('drill-card')).toHaveLength(1);
    expect(within(ownSection()).getByText('Pujottelu')).toBeInTheDocument();
    expect(summary()).toHaveTextContent('Filters: 2 players');
  });

  it('the player steppers: an open end starts at 4 (the max at the min); below 1 it opens again', () => {
    render(<DrillEditor drill={drill()} isNew={false} onSave={jest.fn()} onClose={jest.fn()} />);
    expect(screen.getByTestId('drill-players-min-less')).toBeDisabled();
    fireEvent.click(screen.getByTestId('drill-players-min-more'));
    expect(screen.getByTestId('drill-players-min')).toHaveValue('4');
    fireEvent.click(screen.getByTestId('drill-players-min-more'));
    fireEvent.click(screen.getByTestId('drill-players-max-more'));
    expect(screen.getByTestId('drill-players-max')).toHaveValue('5');
    fireEvent.change(screen.getByTestId('drill-players-min'), { target: { value: '1' } });
    fireEvent.click(screen.getByTestId('drill-players-min-less'));
    expect(screen.getByTestId('drill-players-min')).toHaveValue('');
  });

  it('emptying the player count on edit removes it', async () => {
    mockInitial = [drill({ playersMin: 4, playersMax: 8, focusTags: ['passing'] })];
    render(<DrillLibrary />);
    editOwn('Rondo 4v1');
    fireEvent.change(screen.getByTestId('drill-players-max'), { target: { value: '' } });
    fireEvent.click(within(screen.getByTestId('drill-editor')).getByRole('button', { name: 'Passing' }));
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    const saved = mockSave.mock.calls[0][0] as Drill;
    expect(saved.playersMin).toBe(4);
    expect(saved).not.toHaveProperty('playersMax');
    expect(saved).not.toHaveProperty('focusTags');
  });

  /** #31: the age range (quick ranges + one of its own) and Helpota / Vaikeuta, collapsed until used. @critical */
  it('sets the ages and Helpota / Vaikeuta; the library filters by age', async () => {
    mockInitial = [drill({ id: 'big', name: 'Isot', category: 'technical', ageMin: 13, ageMax: 15 })];
    render(<DrillLibrary />);
    fireEvent.click(screen.getByTestId('drill-new'));
    fireEvent.change(screen.getByTestId('drill-name'), { target: { value: 'Pienet' } });
    expect(screen.getByTestId('drill-age-any')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('drill-age-range')).not.toBeInTheDocument();
    expect(screen.queryByTestId('drill-easier')).not.toBeInTheDocument();
    expect(screen.queryByTestId('drill-harder')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('drill-age-6-9'));
    expect(screen.getByTestId('drill-age-6-9')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('drill-age-6-9').textContent).toBe('6\u2060–\u20609\u00a0yrs');
    fireEvent.click(screen.getByTestId('drill-age-custom'));
    expect(screen.getByTestId('drill-age-custom')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(screen.getByTestId('drill-age-min'), { target: { value: '11' } });
    fireEvent.change(screen.getByTestId('drill-age-max'), { target: { value: '7' } });

    fireEvent.click(screen.getByTestId('drill-easier-add'));
    expect(screen.queryByTestId('drill-easier-add')).not.toBeInTheDocument();
    fireEvent.change(screen.getByTestId('drill-easier'), { target: { value: '  Isompi alue\nVapaat kosketukset ' } });
    fireEvent.click(screen.getByTestId('drill-harder-add'));
    fireEvent.change(screen.getByTestId('drill-harder'), { target: { value: '   ' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    const saved = mockSave.mock.calls[0][0] as Drill;
    expect(saved).toMatchObject({ ageMin: 7, ageMax: 11, easier: 'Isompi alue\nVapaat kosketukset' });
    expect(saved).not.toHaveProperty('harder');
    await waitFor(() => expect(screen.queryByTestId('drill-editor')).not.toBeInTheDocument());

    expect(screen.getAllByTestId('drill-card')).toHaveLength(2);
    openFilters();
    fireEvent.click(screen.getByTestId('filter-age-6-9'));
    closeFilters();
    expect(screen.getAllByTestId('drill-card')).toHaveLength(1);
    expect(within(ownSection()).getByText('Pienet')).toBeInTheDocument();
    expect(screen.queryByTestId('drill-age-note')).not.toBeInTheDocument();
  });

  it('editing: a stored range of its own opens on "Other"; a stored note opens its field; clearing removes them', async () => {
    mockInitial = [drill({ ageMin: 8, ageMax: 11, easier: 'Kävellen', harder: 'Yksi kosketus' })];
    render(<DrillLibrary />);
    editOwn('Rondo 4v1');
    expect(screen.getByTestId('drill-age-custom')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('drill-age-min')).toHaveValue('8');
    expect(screen.getByTestId('drill-easier')).toHaveValue('Kävellen');
    expect(screen.getByTestId('drill-harder')).toHaveValue('Yksi kosketus');
    fireEvent.click(screen.getByTestId('drill-age-any'));
    expect(screen.queryByTestId('drill-age-range')).not.toBeInTheDocument();
    fireEvent.change(screen.getByTestId('drill-easier'), { target: { value: '' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    const saved = mockSave.mock.calls[0][0] as Drill;
    expect(saved).not.toHaveProperty('ageMin');
    expect(saved).not.toHaveProperty('ageMax');
    expect(saved).not.toHaveProperty('easier');
    expect(saved.harder).toBe('Yksi kosketus');
  });

  /** owner r3 2026-12-11: a drill with no picture is a navy tile with its type, never an empty field. */
  it('a drill with no picture: the no-picture tile with its type on the card, a picture otherwise', () => {
    mockInitial = [drill({ id: 'plain', name: 'Ilman kuvaa', category: 'rondo', diagram: null }), drill({ id: 'drawn', name: 'Kuvan kanssa' })];
    render(<DrillLibrary />);
    const card = (name: string) => screen.getByRole('button', { name: `Open: ${name}` });
    const none = within(card('Ilman kuvaa')).getByTestId('drill-thumb-none');
    expect(none).toHaveAttribute('data-kind', 'rondo');
    expect(within(none).getByTestId('drill-thumb-none-glyph')).toBeInTheDocument();
    expect(within(card('Kuvan kanssa')).queryByTestId('drill-thumb-none')).not.toBeInTheDocument();
  });

  it('the age filter never empties the library: nothing for the age shows all with a note', () => {
    mockInitial = [drill({ id: 'big', name: 'Isot', ageMin: 13, ageMax: 15 })];
    render(<DrillLibrary />);
    fireEvent.click(screen.getByTestId('drill-view-own'));
    openFilters();
    fireEvent.click(screen.getByTestId('filter-age-6-9'));
    closeFilters();
    expect(screen.getAllByTestId('drill-card')).toHaveLength(1);
    expect(screen.getByTestId('drill-age-note').textContent).toContain('No drills for 6');
  });

  it('a failed save keeps the editor open and says so', async () => {
    mockSave.mockReturnValue(null);
    render(<DrillLibrary />);
    fireEvent.click(screen.getByTestId('drill-new-first'));
    fireEvent.change(screen.getByTestId('drill-name'), { target: { value: 'X' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    expect(screen.getByTestId('drill-editor')).toBeInTheDocument();
    expect(mockShowToast).toHaveBeenCalledWith('Could not save the drill. Try again.', 'error');
  });

  it('cancel with changes asks before discarding', async () => {
    mockInitial = [drill()];
    render(<DrillLibrary />);
    editOwn('Rondo 4v1');
    fireEvent.change(screen.getByTestId('drill-name'), { target: { value: 'Rondo 5v2' } });
    fireEvent.click(screen.getByTestId('drill-editor-cancel'));
    expect(screen.getByRole('heading', { name: 'Discard changes?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByTestId('drill-name')).toHaveValue('Rondo 5v2');
    fireEvent.click(screen.getByTestId('drill-editor-cancel'));
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.queryByTestId('drill-editor')).not.toBeInTheDocument();
    expect(mockSave).not.toHaveBeenCalled();
  });

  /** #14: the library browses by the same categories as "Lisää harjoite" (Pienpelit ja rondot holds a rondo). */
  it('search and the type filter (own and starter drills alike); "Show all" clears them', () => {
    mockInitial = [drill({ id: 'a', name: 'Oma rondo', category: 'rondo' }), drill({ id: 'b', name: 'Pujottelu', category: 'technical', description: 'Kuljetus kartioiden läpi' })];
    render(<DrillLibrary />);
    expect(screen.getAllByTestId('drill-card')).toHaveLength(2);
    openSearch();
    fireEvent.change(screen.getByTestId('drill-search'), { target: { value: 'kartioiden' } });
    expect(screen.getAllByTestId('drill-card')).toHaveLength(1);
    fireEvent.change(screen.getByTestId('drill-search'), { target: { value: 'zzz' } });
    expect(screen.getByTestId('drill-no-results')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    openFilters();
    fireEvent.click(screen.getByTestId('filter-shelf-smallGames'));
    closeFilters();
    expect(screen.getAllByTestId('drill-card')).toHaveLength(1);
    expect(within(ownSection()).getByText('Oma rondo')).toBeInTheDocument();
    // The starter drills follow the same filter: only small games and rondos.
    expect(within(screen.getByTestId('starter-drills')).getByText('Rondo 4v1')).toBeInTheDocument();
    expect(within(screen.getByTestId('starter-drills')).queryByText('Gate tag')).not.toBeInTheDocument();
    expect(summary()).toHaveTextContent('Filters: small-sided games & rondos');
  });

  it('the minutes filter: up to 10, 11-20, over 20', () => {
    mockInitial = [drill({ id: 'a', name: 'Lyhyt', durationMinutes: 8 }), drill({ id: 'b', name: 'Pitkä', durationMinutes: 25 })];
    render(<DrillLibrary />);
    openFilters();
    fireEvent.click(screen.getByTestId('filter-minutes-long'));
    closeFilters();
    expect(screen.getAllByTestId('drill-card')).toHaveLength(1);
    expect(within(ownSection()).getByText('Pitkä')).toBeInTheDocument();
    expect(summary()).toHaveTextContent('Filters: over 20 min');
  });

  /** r5: no actions on the cards; the read view has the star, Duplicate and Delete (asks first). */
  it('an own drill reads first: favourite, duplicate and delete live there, not on the card', async () => {
    mockInitial = [drill()];
    render(<DrillLibrary />);
    const card = screen.getByTestId('drill-card');
    expect(within(card).getAllByRole('button')).toHaveLength(1);
    openOwn('Rondo 4v1');
    const view = screen.getByTestId('drill-detail');
    expect(view).toHaveAttribute('data-kind', 'own');
    expect(within(view).getByTestId('drill-detail-eyebrow')).toHaveTextContent('Own drill · Rondo');

    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-detail-favorite'));
    });
    expect(mockSave).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'drill_1', isFavorite: true }));
    expect(screen.getByTestId('drill-detail-favorite')).toHaveAttribute('aria-pressed', 'true');

    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-detail-duplicate'));
    });
    expect(screen.getAllByTestId('drill-card')).toHaveLength(2);
    expect(mockShowToast).toHaveBeenCalledWith('Copy made.', 'success');

    fireEvent.click(screen.getByTestId('drill-detail-delete'));
    expect(screen.getByRole('heading', { name: 'Delete drill?' })).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    });
    expect(mockRemove).toHaveBeenCalledWith('drill_1');
    expect(screen.queryByTestId('drill-detail')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('drill-card')).toHaveLength(1);
  });

  it('"Edit" from the read view; the view shows the saved drill afterwards', async () => {
    mockInitial = [drill()];
    render(<DrillLibrary />);
    editOwn('Rondo 4v1');
    fireEvent.change(screen.getByTestId('drill-name'), { target: { value: 'Rondo 3v1' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    await waitFor(() => expect(screen.queryByTestId('drill-editor')).not.toBeInTheDocument());
    expect(within(screen.getByTestId('drill-detail')).getByRole('heading', { level: 2 })).toHaveTextContent('Rondo 3v1');
  });
});

describe('DrillLibrary: MatchOps starter drills (part 5, A6c)', () => {
  it('the Valmiit chip shows only the starter drills; the age and the search narrow them', () => {
    render(<DrillLibrary />);
    fireEvent.click(screen.getByTestId('drill-view-starter'));
    expect(screen.getByTestId('drill-view-starter')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('drill-empty')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Starter drills/ })).toBeInTheDocument();
    const all = screen.getAllByTestId('starter-card').length;
    expect(all).toBeGreaterThanOrEqual(15);
    // Cards hold no actions: a tap opens the drill.
    screen.getAllByTestId('starter-card').forEach((c) => expect(within(c).getAllByRole('button')).toHaveLength(1));

    openFilters();
    fireEvent.click(screen.getByTestId('filter-age-6-9'));
    closeFilters();
    const young = screen.getAllByTestId('starter-card');
    expect(young.length).toBeLessThan(all);
    // The label never breaks (L2): word joiners round the dash, a no-break space before "yrs".
    young.forEach((card) => expect(card.textContent).toMatch(/\d⁠–⁠\d+ yrs/));
    expect(screen.queryByText('Rondo 5v2')).not.toBeInTheDocument();
    expect(screen.getByText('Gate tag')).toBeInTheDocument();

    openSearch();
    fireEvent.change(screen.getByTestId('drill-search'), { target: { value: 'afraid' } });
    expect(screen.getAllByTestId('starter-card')).toHaveLength(1);
    fireEvent.change(screen.getByTestId('drill-search'), { target: { value: 'zzz' } });
    expect(screen.getByTestId('drill-no-results')).toBeInTheDocument();
  });

  /** @critical owner r11 bug: a saved drill showed in the library only after the filters were touched. */
  it('a new drill shows at once, even when the library was on the starter drills or a search hid it', async () => {
    const onSectionChange = jest.fn();
    render(<DrillLibrary section="starter" onSectionChange={onSectionChange} />);
    expect(screen.queryByTestId('drill-own-section')).not.toBeInTheDocument();
    openSearch();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'rondo' } });
    fireEvent.click(screen.getByTestId('drill-new'));
    fireEvent.change(screen.getByTestId('drill-name'), { target: { value: 'Pujottelu' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    expect(within(screen.getByTestId('drill-own-section')).getByRole('button', { name: 'Open: Pujottelu' })).toBeInTheDocument();
    // Everything that hid it is let go: the search (closed, the chips back), the Valmiit chip.
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(screen.getByTestId('drill-view-starter')).toHaveAttribute('aria-pressed', 'false');
    expect(onSectionChange).toHaveBeenCalledWith('own');
  });

  it('a star tapped on an own drill under Suosikit leaves the view as it is', async () => {
    mockInitial = [drill({ isFavorite: true })];
    render(<DrillLibrary />);
    fireEvent.click(screen.getByTestId('drill-view-favorites'));
    fireEvent.click(screen.getByRole('button', { name: `Open: ${drill().name}` }));
    await act(async () => {
      fireEvent.click(within(screen.getByTestId('drill-detail')).getByTestId('drill-detail-favorite'));
    });
    expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({ isFavorite: false }));
    // Suosikit stays on (and stays on the row while it is on, though nothing is starred now).
    expect(screen.getByTestId('drill-view-favorites')).toHaveAttribute('aria-pressed', 'true');
  });

  /** Fix C (mockup 5c): the star on a starter drill; it shows on the card and under Suosikit; a failed save says so. */
  it('stars a starter drill: the card shows the star and Favourites lists it; a failed save says so', async () => {
    render(<DrillLibrary initialSection="starter" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open: Rondo 4v1' }));
    const star = within(screen.getByTestId('drill-detail')).getByTestId('drill-detail-favorite');
    await act(async () => {
      fireEvent.click(star);
    });
    expect(mockToggleFavoriteStarter).toHaveBeenCalledWith('starter_rondo_4v1');
    expect(star).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('drill-detail-back'));
    const card = screen.getByRole('button', { name: 'Open: Rondo 4v1' }).closest('li') as HTMLElement;
    expect(within(card).getByTestId('drill-card-star')).toBeInTheDocument();
    // A failed save: the star stays as it was and the coach is told.
    mockToggleFavoriteStarter.mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: 'Open: Rondo 4v1' }));
    await act(async () => {
      fireEvent.click(within(screen.getByTestId('drill-detail')).getByTestId('drill-detail-favorite'));
    });
    expect(within(screen.getByTestId('drill-detail')).getByTestId('drill-detail-favorite')).toHaveAttribute('aria-pressed', 'true');
    expect(mockShowToast).toHaveBeenCalledWith('Could not save the drill. Try again.', 'error');
  });

  /** r5 design 5c: the picture first, then the facts, Painopisteet numbered; "Kopioi omaksi" saves an own copy. @critical */
  it('opens a starter drill read first and copies it to the own drills', async () => {
    render(<DrillLibrary initialSection="starter" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open: Rondo 4v1' }));
    const view = screen.getByTestId('drill-detail');
    expect(view).toHaveAttribute('data-kind', 'starter');
    // The picture comes before the title.
    const hero = within(view).getByTestId('drill-detail-hero');
    const title = within(view).getByRole('heading', { level: 2, name: 'Rondo 4v1' });
    expect(hero.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(view).getByTestId('drill-detail-eyebrow')).toHaveTextContent('Starter drill · Rondo');
    expect(within(view).getByTestId('drill-detail-facts').textContent?.replace(/⁠/g, '')).toContain('10 min5–15 pl.9–14 yrs');
    const points = within(within(view).getByTestId('drill-detail-points')).getAllByRole('listitem');
    expect(points[0]).toHaveTextContent(/^1/);
    expect(within(view).getByText("Pass to your team-mate's far foot")).toBeInTheDocument();
    const adapt = within(view).getByTestId('drill-detail-adaptations');
    expect(within(adapt).getByRole('heading', { name: 'Easier' })).toBeInTheDocument();
    expect(within(adapt).getByText('A bigger box (10 x 10 m) or 5v1. Three touches.')).toBeInTheDocument();
    // #33: Rondo 4v1 has phases: the pill says where it is.
    expect(within(view).getByTestId('drill-detail-phase')).toHaveTextContent('Phase 1/3');
    // Fix C: a starter drill has the star too (kept in the training settings); "Full screen" opens the large view.
    expect(within(view).getByTestId('drill-detail-favorite')).toHaveAttribute('aria-pressed', 'false');
    // r22: the button is icon only; its accessible name (and tooltip) still says "Full screen".
    const fullBtn = within(view).getByRole('button', { name: 'Full screen' });
    expect(fullBtn).toHaveAttribute('title', 'Full screen');
    expect(fullBtn).not.toHaveTextContent('Full screen');
    fireEvent.click(fullBtn);
    expect(screen.getByTestId('diagram-fullscreen-view')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('diagram-fullscreen-close'));

    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-detail-copy'));
    });
    expect(mockSave).toHaveBeenCalledTimes(1);
    const copy = mockSave.mock.calls[0][0] as Drill;
    expect(copy).toMatchObject({ name: 'Rondo 4v1', source: 'own', category: 'rondo', playersMin: 5, playersMax: 15 });
    expect(copy.id).not.toBe('starter_rondo_4v1');
    expect(copy.diagram?.phases).toHaveLength(2);
    expect(mockShowToast).toHaveBeenCalledWith('Copied to your drills.', 'success');
    // The copy opens in the editor, its own read view under it.
    expect(await screen.findByTestId('drill-editor')).toBeInTheDocument();
    expect(screen.getByTestId('drill-detail')).toHaveAttribute('data-kind', 'own');
  });

  it('a failed copy keeps the starter drill open', async () => {
    mockSave.mockReturnValueOnce(null);
    render(<DrillLibrary initialSection="starter" />);
    fireEvent.click(screen.getAllByTestId('starter-card')[0].querySelector('button')!);
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-detail-copy'));
    });
    expect(mockShowToast).toHaveBeenCalledWith('Could not save the drill. Try again.', 'error');
    expect(screen.getByTestId('drill-detail')).toHaveAttribute('data-kind', 'starter');
    expect(screen.queryByTestId('drill-editor')).not.toBeInTheDocument();
  });

  it('the first-open card asks for the starter drills: the Valmiit chip follows, and is reported back when let go', () => {
    const onSectionChange = jest.fn();
    const { rerender } = render(<DrillLibrary section="own" onSectionChange={onSectionChange} />);
    expect(screen.getByTestId('drill-view-starter')).toHaveAttribute('aria-pressed', 'false');
    rerender(<DrillLibrary section="starter" onSectionChange={onSectionChange} />);
    expect(screen.getByTestId('drill-view-starter')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('drill-view-starter'));
    expect(onSectionChange).toHaveBeenCalledWith('own');
  });
});

/** Owner r13: library option A2 (the row) and filter sheet option B. */
describe('DrillLibrary: the row (A2) and "Suodattimet" (B)', () => {
  it('one row: the magnifier, Omat · Valmiit as toggles (Suosikit only with a favourite) and Suodata', () => {
    render(<DrillLibrary />);
    const row = screen.getByTestId('drill-library-row');
    expect(within(row).getByTestId('drill-search-open')).toHaveAccessibleName('Search drills');
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    // A new coach has no favourites: no Suosikit chip.
    const chips = within(screen.getByRole('group', { name: 'Show' })).getAllByRole('button');
    expect(chips.map((c) => c.textContent)).toEqual(['Own', 'Starter']);
    chips.forEach((c) => expect(c).toHaveAttribute('aria-pressed', 'false'));
    expect(within(row).getByTestId('drill-filter-open')).toHaveAccessibleName('Filter');
    // Nothing on = everything; a second tap lets go.
    fireEvent.click(screen.getByTestId('drill-view-starter'));
    expect(screen.queryByTestId('drill-empty')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('drill-view-starter'));
    expect(screen.getByTestId('drill-empty')).toBeInTheDocument();
    expect(screen.getByTestId('starter-drills')).toBeInTheDocument();
  });

  it('Suosikit shows once there is a favourite; its name stays its accessible name (a star alone on 360 px)', () => {
    mockInitial = [drill({ isFavorite: true }), drill({ id: 'b', name: 'Toinen' })];
    render(<DrillLibrary />);
    const fav = screen.getByTestId('drill-view-favorites');
    expect(fav).toHaveAccessibleName('Favourites');
    expect(fav.className).toContain('max-[379px]:w-10');
    fireEvent.click(fav);
    expect(screen.getAllByTestId('drill-card')).toHaveLength(1);
    // Omat + Suosikit add up: every own drill.
    fireEvent.click(screen.getByTestId('drill-view-own'));
    expect(screen.getAllByTestId('drill-card')).toHaveLength(2);
    expect(screen.getByTestId('drill-own-section')).toHaveTextContent('Your drills');
  });

  it('the magnifier opens the search across the row (focus in it); its x clears and closes it, focus back', () => {
    render(<DrillLibrary />);
    openSearch();
    const box = screen.getByRole('searchbox');
    expect(box).toHaveFocus();
    expect(screen.queryByTestId('drill-views')).not.toBeInTheDocument();
    fireEvent.change(box, { target: { value: 'zzz' } });
    expect(screen.getByTestId('drill-no-results')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('drill-search-close'));
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(screen.getByTestId('drill-views')).toBeInTheDocument();
    expect(screen.getByTestId('drill-search-open')).toHaveFocus();
    expect(screen.queryByTestId('drill-no-results')).not.toBeInTheDocument();
    // Escape closes it too.
    openSearch();
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' });
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  });

  it('the summary line: "Filters: 10–12 yrs, up to 10 min"; its x clears the filters, the chips stay', () => {
    render(<DrillLibrary />);
    fireEvent.click(screen.getByTestId('drill-view-starter'));
    openFilters();
    fireEvent.click(screen.getByTestId('filter-age-10-12'));
    fireEvent.click(screen.getByTestId('filter-minutes-short'));
    closeFilters();
    expect(summary().textContent?.replace(/[\u2060\u00a0]/g, (c) => (c === '\u00a0' ? ' ' : ''))).toBe('Filters: 10–12 yrs, up to 10 min');
    expect(screen.getByTestId('drill-filter-count')).toHaveTextContent('2');
    expect(screen.getByTestId('drill-filter-open')).toHaveAccessibleName('Filter (2 on)');
    fireEvent.click(within(summary()).getByRole('button', { name: 'Clear the filters' }));
    expect(screen.queryByTestId('drill-filter-summary')).not.toBeInTheDocument();
    expect(screen.getByTestId('drill-view-starter')).toHaveAttribute('aria-pressed', 'true');
  });

  it('"Filters": grouped cards, no "Show" section; Age and Minutes as segments; Type names only', () => {
    render(<DrillLibrary />);
    openFilters();
    const sheet = screen.getByRole('dialog', { name: 'Filters' });
    expect(within(sheet).queryByText('Show')).not.toBeInTheDocument();
    expect(within(screen.getByTestId('filter-age')).getAllByRole('button').map((b) => b.textContent)).toEqual(['All', '6–9', '10–12', '13–15', '16+']);
    expect(within(screen.getByTestId('filter-minutes')).getAllByRole('button').map((b) => b.textContent)).toEqual(['All', '1–10', '11–20', 'Over 20']);
    expect(within(sheet).getByText('years')).toBeInTheDocument();
    // "All" is on by default; a segment toggles, "All" lets go.
    expect(screen.getByTestId('filter-age-all')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('filter-age-13-15'));
    expect(screen.getByTestId('filter-age-all')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByTestId('filter-age-all'));
    expect(screen.getByTestId('filter-age-13-15')).toHaveAttribute('aria-pressed', 'false');
    // Type: a two-column grid of names, no pictures.
    const tiles = within(screen.getByTestId('filter-shelf')).getAllByRole('button');
    expect(screen.getByTestId('filter-shelf').className).toContain('grid-cols-2');
    tiles.forEach((b) => expect(b.querySelector('svg')).toBeNull());
    // The players: "Any" until stepped; the reset shows then.
    expect(screen.getByTestId('filter-players-value')).toHaveTextContent('Any');
    expect(screen.queryByTestId('filter-players-any')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('filter-players-more'));
    expect(screen.getByTestId('filter-players-value')).toHaveTextContent('10 players');
    fireEvent.click(screen.getByTestId('filter-players-any'));
    expect(screen.getByTestId('filter-players-value')).toHaveTextContent('Any');
  });
});

/** r5 design 5: "+ Lisää harjoitustapahtumaan" - an upcoming planned session, or a new one. @critical */
describe('DrillLibrary: add a drill to a practice session', () => {
  /**
   * The sheet is its own chunk and loads on the tap. Drawn inside act() the test waits
   * for the sheet, not for a clock: findBy's one second was too short on a busy
   * machine (0.7 s on a quiet one, 2-6 s with the whole suite running).
   */
  const tapAdd = async () => {
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-detail-add'));
      await import('../AddToSessionSheet');
    });
  };

  const upcoming = (o: Partial<TrainingSession>) => session({ blocks: [], date: '2099-01-12', status: 'planned', ...o });

  it('lists the upcoming planned sessions; one that has the drill says so; a tap adds a copy', async () => {
    mockSessions = [
      upcoming({ id: 'a', date: '2099-01-12', theme: 'Syöttäminen', blocks: [] }),
      upcoming({ id: 'b', date: '2099-01-10', theme: 'Rondot', blocks: [{ id: 'x', type: 'activity', phase: 'main', minutes: 10, drillId: 'drill_1', title: 'Rondo 4v1' }] }),
      upcoming({ id: 'held', date: '2099-01-11', status: 'done' }),
      upcoming({ id: 'old', date: '2000-01-01' }),
    ];
    const onAddToNewSession = jest.fn();
    mockInitial = [drill()];
    render(<DrillLibrary onAddToNewSession={onAddToNewSession} locale="en" />);
    openOwn('Rondo 4v1');
    await tapAdd();
    const rows = screen.getAllByTestId('add-to-session-row');
    expect(rows).toHaveLength(2);
    // Soonest first; "b" already has the drill.
    expect(rows[0]).toHaveTextContent('Rondot');
    expect(rows[0]).toBeDisabled();
    expect(within(rows[0]).getByTestId('add-to-session-has')).toHaveTextContent('Already in');
    await act(async () => {
      fireEvent.click(rows[1]);
    });
    expect(mockSessionSave).toHaveBeenCalledTimes(1);
    const saved = mockSessionSave.mock.calls[0][0] as TrainingSession;
    expect(saved.id).toBe('a');
    expect(saved.blocks).toHaveLength(1);
    expect(saved.blocks[0]).toMatchObject({ type: 'activity', drillId: 'drill_1', title: 'Rondo 4v1', minutes: 12 });
    expect(mockShowToast).toHaveBeenCalledWith(expect.stringMatching(/^Added to .*12\.1\. · Syöttäminen\.$/), 'success');
    expect(screen.queryByTestId('add-to-session')).not.toBeInTheDocument();
    expect(screen.getByTestId('drill-detail')).toBeInTheDocument();
  });

  it('"New practice session" hands the drill to the caller and closes the read view', async () => {
    mockSessions = [];
    const onAddToNewSession = jest.fn();
    render(<DrillLibrary onAddToNewSession={onAddToNewSession} initialSection="starter" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open: Rondo 4v1' }));
    await tapAdd();
    expect(screen.getByTestId('add-to-session-none')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('add-to-session-new'));
    expect(onAddToNewSession).toHaveBeenCalledWith(expect.objectContaining({ id: 'starter_rondo_4v1' }));
    expect(screen.queryByTestId('drill-detail')).not.toBeInTheDocument();
  });

  it('a failed save says so and keeps the sheet open', async () => {
    mockSessions = [upcoming({ id: 'a' })];
    mockSessionSave.mockResolvedValueOnce(null);
    mockInitial = [drill()];
    render(<DrillLibrary />);
    openOwn('Rondo 4v1');
    await tapAdd();
    expect(screen.getByTestId('add-to-session-row')).toBeInTheDocument();
    // Without a caller for new sessions there is no "new" row.
    expect(screen.queryByTestId('add-to-session-new')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('add-to-session-row'));
    });
    expect(mockShowToast).toHaveBeenCalledWith('Could not save the practice session. Try again.', 'error');
    expect(screen.getByTestId('add-to-session')).toBeInTheDocument();
  });
});

describe('Treenit release: the switch and the monitoring tag', () => {
  it('Treenit is on for everyone; the switch alone decides, the flag only matters with it off', () => {
    expect(TRAINING_FOR_EVERYONE).toBe(true);
    expect(isTrainingVisible(false)).toBe(true);
    expect(isTrainingVisible(true)).toBe(true);
  });

  it('a Treenit surface tags Sentry events "area: training" while open, nested ones counted', () => {
    mockSetTag.mockClear();
    const modal = (id: string) => (
      <TrainingModal title={id} onClose={jest.fn()} closeLabel="Close" zClass="z-[60]" testId={id}>
        <p>{id}</p>
      </TrainingModal>
    );
    const outer = render(modal('outer'));
    expect(mockSetTag).toHaveBeenLastCalledWith('area', 'training');
    const inner = render(modal('inner'));
    inner.unmount();
    // The outer surface is still open: the tag stays.
    expect(mockSetTag).not.toHaveBeenCalledWith('area', undefined);
    outer.unmount();
    expect(mockSetTag).toHaveBeenLastCalledWith('area', undefined);
  });
});

/**
 * Release review T11: lists hold many thumbnails; each grass canvas is painted at
 * no more than 1.5x and only while the thumb is on or near the screen.
 */
describe('DrillDiagramThumb: thumbnail memory', () => {
  // One player: a diagram with nothing drawn shows the no-picture tile, not a board.
  const diagram = normalizeDrillDiagram({ v: 2, area: 'full', players: [{ id: 'p1', x: 10, y: 10, side: 'A' }], objects: [], arrows: [], zones: [] })!;
  const realIO = (window as unknown as { IntersectionObserver?: unknown }).IntersectionObserver;
  const realDpr = window.devicePixelRatio;
  afterEach(() => {
    (window as unknown as { IntersectionObserver?: unknown }).IntersectionObserver = realIO;
    Object.defineProperty(window, 'devicePixelRatio', { value: realDpr, configurable: true });
  });

  it('caps the grass at 1.5x the CSS size on a 3x phone', () => {
    delete (window as unknown as { IntersectionObserver?: unknown }).IntersectionObserver;
    Object.defineProperty(window, 'devicePixelRatio', { value: 3, configurable: true });
    const { container } = render(<DrillDiagramThumb diagram={diagram} fallbackWidth={120} />);
    const canvas = container.querySelector('canvas')!;
    expect(canvas.width).toBe(180);
  });

  it('paints the grass only while near the screen', () => {
    let callback: ((entries: Array<{ isIntersecting: boolean }>) => void) | null = null;
    class FakeIO {
      constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
        callback = cb;
      }
      observe() {}
      disconnect() {}
    }
    (window as unknown as { IntersectionObserver: unknown }).IntersectionObserver = FakeIO;
    const { container } = render(<DrillDiagramThumb diagram={diagram} />);
    expect(container.querySelector('canvas')).toBeNull();
    expect(screen.getByTestId('drill-diagram-grass-placeholder')).toBeInTheDocument();
    act(() => callback!([{ isIntersecting: true }]));
    expect(container.querySelector('canvas')).not.toBeNull();
    act(() => callback!([{ isIntersecting: false }]));
    expect(container.querySelector('canvas')).toBeNull();
  });
});

describe('DrillDiagramBoard: every kind draws', () => {
  /** v2: each object type, a goalkeeper, labels, curved numbered arrows, every zone, a text. */
  it('renders every version 2 item', () => {
    const v2: DrillDiagram = {
      v: 2,
      area: 'full',
      players: [
        { id: 'p1', x: 10, y: 10, side: 'A', label: '7' },
        { id: 'p2', x: 20, y: 10, side: 'B', gk: true },
        { id: 'p3', x: 30, y: 10, side: 'N' },
      ],
      objects: DRILL_OBJECT_TYPES.map((type, i) => ({ type, x: 4 + i * 4, y: 50, ...(type === 'goal' ? { rot: 90 } : {}), ...(type === 'coach' ? { label: 'Anna' } : {}) })),
      arrows: [
        { kind: 'pass', from: [10, 20], to: [40, 30], bend: 0.3, n: 1 },
        { kind: 'run', from: [10, 30], to: [40, 40], n: 2 },
        { kind: 'drib', from: [10, 40], to: [40, 60], bend: -0.4 },
      ],
      zones: [
        { kind: 'rect', x: 5, y: 70, w: 20, h: 20, shade: 'dark', color: 'red', rot: 15 },
        { kind: 'circle', x: 40, y: 70, w: 20, h: 20, shade: 'light' },
        { kind: 'line', x: 0, y: 65, x2: 68, y2: 65, color: 'white' },
      ],
      texts: [{ x: 34, y: 95, text: '20 m' }],
      teams: { A: 'red' },
    };
    render(<DrillDiagramBoard diagram={v2} width={340} />);
    expect(screen.getAllByTestId('diagram-object').map((o) => o.getAttribute('data-object'))).toEqual([...DRILL_OBJECT_TYPES]);
    expect(screen.getAllByTestId('diagram-object')[DRILL_OBJECT_TYPES.indexOf('goal')]).toHaveAttribute('data-rot', '90');
    expect(screen.getByTestId('diagram-coach-tag')).toHaveTextContent('Anna');
    expect(screen.getAllByTestId('diagram-player').map((p) => p.getAttribute('data-gk'))).toEqual([null, 'true', null]);
    expect(screen.getByTestId('diagram-player-label')).toHaveTextContent('7');
    expect(screen.getAllByTestId('diagram-arrow').map((a) => [a.getAttribute('data-arrow-kind'), a.getAttribute('data-bent')])).toEqual([
      ['pass', 'true'],
      ['run', null],
      ['drib', 'true'],
    ]);
    expect(screen.getAllByTestId('diagram-arrow-number').map((n) => n.textContent)).toEqual(['1', '2']);
    expect(screen.getAllByTestId('diagram-zone').map((z) => [z.getAttribute('data-zone-kind'), z.getAttribute('data-shade')])).toEqual([
      ['rect', 'dark'],
      ['circle', 'light'],
      ['line', null],
    ]);
    expect(screen.getByTestId('diagram-text')).toHaveTextContent('20 m');
  });

  /** Owner 2026-12-06: a text label on an arrow's middle must not cover its order number. */
  it('draws the arrow order badges above text labels, players and things', () => {
    const d: DrillDiagram = {
      v: 2,
      area: 'full',
      players: [{ id: 'p1', x: 34, y: 50, side: 'A' }],
      objects: [{ type: 'cone', x: 34, y: 50 }],
      arrows: [{ kind: 'pass', from: [14, 50], to: [54, 50], n: 2 }],
      zones: [],
      texts: [{ x: 34, y: 50, text: '15 m' }],
    };
    render(<DrillDiagramBoard diagram={d} width={340} />);
    const badge = screen.getByTestId('diagram-arrow-number');
    expect(badge).toHaveTextContent('2');
    // Later in the SVG = painted on top.
    for (const below of [screen.getByTestId('diagram-text'), screen.getByTestId('diagram-player'), screen.getByTestId('diagram-object'), screen.getByTestId('diagram-arrow')]) {
      expect(below.compareDocumentPosition(badge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  /** @critical a stored version 1 diagram draws exactly as it did read through the version 2 normalizer. */
  it('a version 1 diagram draws the same before and after the conversion', () => {
    const v1 = {
      v: 1,
      area: 'half',
      players: [{ id: 'a', x: 10, y: 10, side: 'A' }, { id: 'b', x: 20, y: 30, side: 'B', label: '4' }],
      objects: [{ type: 'cone', x: 5, y: 5 }, { type: 'goal_small', x: 34, y: 2 }, { type: 'ball', x: 12, y: 12 }],
      arrows: [{ kind: 'pass', from: [10, 10], to: [30, 10] }, { kind: 'run', from: [20, 30], to: [20, 60] }, { kind: 'drib', from: [30, 30], to: [40, 50] }],
      zones: [{ kind: 'rect', x: 0, y: 0, w: 40, h: 40 }],
    };
    const converted = normalizeDrillDiagram(v1)!;
    const { container: a } = render(<DrillDiagramBoard diagram={{ ...(v1 as unknown as DrillDiagram), texts: [] }} width={340} still />);
    const { container: b } = render(<DrillDiagramBoard diagram={converted} width={340} still />);
    const svg = (c: HTMLElement) => c.querySelector('svg')!.innerHTML.replace(/dg-net-[^"')]+/g, 'net');
    expect(svg(b)).toBe(svg(a));
  });
});

/**
 * #21 (owner 2026-12-06): the diagram editor on the full screen, following the
 * phone's orientation (never locked). The same editor state: rotating, closing
 * with "Done", Escape or the phone's back keeps the drawing, and back closes
 * only the full screen (the drill editor stays open).
 */
describe('DrillDiagramEditor: full screen', () => {
  let landscape = false;
  let pushSpy: jest.SpyInstance;
  let backSpy: jest.SpyInstance;
  let goSpy: jest.SpyInstance;
  const rotate = (to: boolean) => {
    landscape = to;
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
  };
  const players = () => screen.queryAllByTestId('diagram-player').length;

  beforeEach(() => {
    landscape = false;
    __resetModalHardwareBackForTests();
    pushSpy = jest.spyOn(window.history, 'pushState').mockImplementation(() => {});
    backSpy = jest.spyOn(window.history, 'back').mockImplementation(() => {});
    goSpy = jest.spyOn(window.history, 'go').mockImplementation(() => {});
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
  });
  afterEach(() => {
    pushSpy.mockRestore();
    backSpy.mockRestore();
    goSpy.mockRestore();
    delete (window as unknown as { matchMedia?: unknown }).matchMedia;
    __resetModalHardwareBackForTests();
  });

  /**
   * r24 data loss (owner: "an accidental swipe made the new drill vanish"): the editor's menus are
   * portalled to <body> with a full-screen backdrop and no dialog around them, and React bubbled a
   * swipe there through Home's tab content - the tab switched and the editor, with the unsaved
   * drawing, was unmounted without a question. A swipe over the menu now changes nothing.
   * @critical
   */
  it('a sideways swipe over the open "..." menu never reaches Home\'s tab swipe (the drill is not lost)', () => {
    const onSwipe = jest.fn();
    const onClose = jest.fn();
    function HomeTabContent() {
      const swipe = useHorizontalSwipe({ onSwipeLeft: onSwipe, onSwipeRight: onSwipe });
      return (
        <main data-testid="home-tab-content" {...swipe}>
          <DrillEditor drill={drill({ diagram: null })} isNew onSave={jest.fn()} onClose={onClose} />
        </main>
      );
    }
    render(<HomeTabContent />);
    fireEvent.click(screen.getByTestId('diagram-fullscreen-open'));
    if (screen.queryByTestId('diagram-start-blank')) fireEvent.click(screen.getByTestId('diagram-start-blank'));
    tapBoard(120, 120);
    fireEvent.click(screen.getByTestId('diagram-actions-open'));
    const backdrop = screen.getByTestId('diagram-actions-menu-backdrop');
    for (const [x0, x1] of [[300, 100], [100, 300]]) {
      fireEvent.touchStart(backdrop, { touches: [{ clientX: x0, clientY: 300 }] });
      fireEvent.touchMove(backdrop, { touches: [{ clientX: (x0 + x1) / 2, clientY: 302 }] });
      fireEvent.touchEnd(backdrop, { changedTouches: [{ clientX: x1, clientY: 304 }] });
    }
    expect(onSwipe).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('diagram-fullscreen')).toBeInTheDocument();
    expect(screen.getByTestId('drill-editor')).toBeInTheDocument();
  });

  /** @critical open, draw, rotate, back: the drawing is kept and the drill editor stays open. */
  it('opens over the whole screen, keeps the drawing through rotation and the phone back, and saves it', async () => {
    const onSave = jest.fn().mockResolvedValue(true);
    const onClose = jest.fn();
    render(<DrillEditor drill={drill()} isNew={false} onSave={onSave} onClose={onClose} />);
    const before = players();
    fireEvent.click(screen.getByTestId('diagram-fullscreen-open'));
    const full = screen.getByTestId('diagram-fullscreen');
    // Round 2: one orientation (portrait) - the phone's turn changes nothing.
    expect(full).not.toHaveAttribute('data-orientation');
    const turnedBefore = screen.getByTestId('drill-diagram-box').getAttribute('data-turned');
    // Round 4: the top bar and the open magnet sheet in view (drawing mode: opened from its row).
    fireEvent.click(within(full).getByTestId('diagram-sheet-expand'));
    for (const id of [
      'diagram-undo',
      'diagram-actions-open',
      'diagram-fullscreen-done',
      'diagram-tool-select',
      'diagram-tool-playerA',
      'diagram-tool-cone',
      'diagram-tool-pass',
      'diagram-tool-run',
      'diagram-size-open',
      'diagram-sheet-actions',
    ]) {
      expect(within(full).getByTestId(id)).toBeInTheDocument();
    }
    // Only one board: the inline one gives way to the full screen one.
    expect(screen.getAllByTestId('drill-diagram-surface')).toHaveLength(1);

    pickTool('playerB');
    tapBoard(170, 125);
    expect(players()).toBe(before + 1);

    // Turning the phone: the pitch keeps its one orientation and the drawing stays.
    rotate(true);
    expect(screen.getByTestId('diagram-fullscreen')).not.toHaveAttribute('data-orientation');
    expect(screen.getByTestId('drill-diagram-box').getAttribute('data-turned')).toBe(turnedBefore);
    expect(players()).toBe(before + 1);
    rotate(false);

    // The sheet (down to its row after the tap) opens again with every arrow; the actions stay in "...".
    fireEvent.click(screen.getByTestId('diagram-sheet-expand'));
    expect(within(screen.getByTestId('diagram-sheet')).getByTestId('diagram-tool-run')).toBeInTheDocument();
    expect(within(screen.getByTestId('diagram-sheet')).queryByTestId('diagram-clear')).not.toBeInTheDocument();

    // The phone's back closes the full screen only.
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.queryByTestId('diagram-fullscreen')).not.toBeInTheDocument();
    expect(screen.getByTestId('drill-editor')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(players()).toBe(before + 1);

    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    const saved = onSave.mock.calls[0][0] as Drill;
    expect(saved.diagram?.players).toHaveLength(before + 1);
  });

  it('"Done" and Escape close the full screen and keep the drill editor open', () => {
    const onClose = jest.fn();
    render(<DrillEditor drill={drill()} isNew={false} onSave={jest.fn()} onClose={onClose} />);
    fireEvent.click(screen.getByTestId('diagram-fullscreen-open'));
    tapBoard(170, 125);
    const count = players();
    fireEvent.click(screen.getByTestId('diagram-fullscreen-done'));
    expect(screen.queryByTestId('diagram-fullscreen')).not.toBeInTheDocument();
    expect(players()).toBe(count);

    fireEvent.click(screen.getByTestId('diagram-fullscreen-open'));
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(screen.queryByTestId('diagram-fullscreen')).not.toBeInTheDocument();
    expect(screen.getByTestId('drill-editor')).toBeInTheDocument();
    expect(screen.queryByText('Discard changes?')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  /** Round 2 (owner 2026-12-10): portrait only - a phone held sideways shows the same layout, nothing moves. */
  it('a landscape phone shows the portrait layout: the bar with the phases, the pitch, the magnet sheet', () => {
    landscape = true;
    render(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
    fireEvent.click(screen.getByTestId('diagram-fullscreen-open'));
    const full = screen.getByTestId('diagram-fullscreen');
    expect(full).not.toHaveAttribute('data-orientation');
    expect(full.className).toContain('flex-col');
    const bar = within(full).getByTestId('diagram-bar');
    expect(bar).toContainElement(within(full).getByTestId('diagram-frames'));
    const slot = within(full).getByTestId('diagram-fullscreen-slot');
    expect(full.firstElementChild).toBe(slot);
    expect(slot).toContainElement(bar);
    expect(slot.lastElementChild).toBe(within(full).getByTestId('diagram-sheet'));
    expect(within(full).getAllByTestId('diagram-fullscreen-done')).toHaveLength(1);
  });

  /** Round 4 (design A): the slim top bar is [Undo] [1 2 3 +] [play] ... ["..."] [Done]; the pitch right under it. */
  it('full screen top: undo, the phases, play, "...", done; the field type in "..."; Escape closes only the menu', () => {
    const onChange = jest.fn();
    render(<DrillDiagramEditor value={{ ...drill().diagram!, area: 'half' }} onChange={onChange} />);
    fireEvent.click(screen.getByTestId('diagram-fullscreen-open'));
    const full = screen.getByTestId('diagram-fullscreen');
    const bar = within(full).getByTestId('diagram-bar');
    expect(within(bar).getAllByRole('button').map((b) => b.getAttribute('data-testid'))).toEqual([
      'diagram-undo',
      'diagram-frame-1',
      'diagram-frame-add',
      // (Play sits here too; this suite's phone asks for reduced motion, which leaves it out.)
      'diagram-actions-open',
      'diagram-fullscreen-done',
    ]);
    // 44px round buttons (the shared capsule style is sized in px since review C2).
    for (const id of ['diagram-undo', 'diagram-actions-open']) expect(within(bar).getByTestId(id).className).toMatch(/\bh-\[44px\]/);
    // The room: the field (grass band and pitch) first, the bar over it, the sheet last.
    const slot = within(full).getByTestId('diagram-fullscreen-slot');
    expect(full.firstElementChild).toBe(slot);
    expect(slot.firstElementChild).toBe(within(full).getByTestId('diagram-field'));
    expect(within(full).getByTestId('diagram-field')).toContainElement(within(full).getByTestId('drill-diagram-box'));
    expect(within(full).queryByTestId('diagram-top-scrim')).not.toBeInTheDocument();
    expect(within(full).queryByTestId('diagram-tip')).not.toBeInTheDocument();

    fromActions('diagram-area-full');
    expect(within(full).getByTestId('drill-diagram-board')).toHaveAttribute('data-area', 'full');
    expect(lastDiagram(onChange).area).toBe('full');
    expect(screen.getByTestId('diagram-fullscreen')).toBeInTheDocument();
    fireEvent.click(within(bar).getByTestId('diagram-undo'));
    expect(within(full).getByTestId('drill-diagram-board')).toHaveAttribute('data-area', 'half');

    // Escape in a menu closes the menu, not the full screen.
    fireEvent.click(within(bar).getByTestId('diagram-actions-open'));
    act(() => {
      fireEvent.keyDown(screen.getByTestId('diagram-snap-guides'), { key: 'Escape' });
    });
    expect(screen.queryByTestId('diagram-actions-menu')).not.toBeInTheDocument();
    expect(screen.getByTestId('diagram-fullscreen')).toBeInTheDocument();

    // The phone's back closes the menu only.
    fireEvent.click(within(bar).getByTestId('diagram-actions-open'));
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.queryByTestId('diagram-actions-menu')).not.toBeInTheDocument();
    expect(screen.getByTestId('diagram-fullscreen')).toBeInTheDocument();

    // Clear and undo from the full screen.
    const count = screen.getAllByTestId('diagram-player').length;
    fromActions('diagram-clear');
    expect(screen.queryAllByTestId('diagram-player')).toHaveLength(0);
    fireEvent.click(within(bar).getByTestId('diagram-undo'));
    expect(screen.getAllByTestId('diagram-player')).toHaveLength(count);
  });

  /**
   * #23: a half pitch (wider than long) turns its display
   * 90 degrees to fill the screen. Taps, drags and the keyboard map back onto
   * the stored coordinates, which never change.
   */
  describe('turned display', () => {
    // The screen (match style: the lines a narrow margin in from the sides, in the band between the bar and the collapsed sheet).
    // Owner r6d: tall enough that every row of the sheet fits under the width-fitted pitch (no px given up;
    // 820 since the fixed goal run-off of 2026-12-13; 854 since the r15 panel title, 34 px taller).
    const sizes = { w: 375, h: 854 };
    let widthSpy: jest.SpyInstance;
    let heightSpy: jest.SpyInstance;
    beforeEach(() => {
      widthSpy = jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => sizes.w);
      heightSpy = jest.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => sizes.h);
    });
    afterEach(() => {
      widthSpy.mockRestore();
      heightSpy.mockRestore();
    });
    /** The board's screen box: turned, 353 wide and 480 tall (the board itself is 480 x 353). */
    const turnedBox = () => {
      const el = screen.getByTestId('drill-diagram-surface');
      el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 353, height: 480, right: 353, bottom: 480, x: 0, y: 0, toJSON: () => ({}) });
      return el;
    };

    it('turns a half pitch in portrait and maps taps, drags and arrow keys onto the stored drawing', () => {
      const onChange = jest.fn();
      const value: DrillDiagram = { ...drill().diagram!, area: 'half', players: [], arrows: [], objects: [], zones: [], texts: [] };
      render(<DrillDiagramEditor value={value} onChange={onChange} />);
      fireEvent.click(screen.getByTestId('diagram-fullscreen-open'));
      const box = screen.getByTestId('drill-diagram-box');
      expect(box).toHaveAttribute('data-turned', 'true');
      const at = planEditorLayout(sizes, 'half', 60, 340);
      expect([at.rows, at.borrowed]).toEqual([3, 0]);
      expect(box).toHaveStyle({ width: '353px', height: '480px' });
      const surfaceEl = turnedBox();
      expect(surfaceEl.style.transform).toBe('translate(353px, 0) rotate(90deg)');

      // Screen (100, 225): board x = 225 of 480, y = 353 - 100 = 253 of 353.
      fireEvent.pointerDown(surfaceEl, { clientX: 100, clientY: 225, pointerId: 1 });
      fireEvent.pointerUp(surfaceEl, { clientX: 100, clientY: 225, pointerId: 1 });
      const placed = lastDiagram(onChange).players[0];
      expect(placed.x).toBeCloseTo((225 / 480) * 68, 1);
      expect(placed.y).toBeCloseTo((253 / 353) * 100, 1);

      // A drag to the right on screen moves the player up the board (towards the goal).
      fireEvent.pointerDown(surfaceEl, { clientX: 100, clientY: 225, pointerId: 1 });
      fireEvent.pointerMove(surfaceEl, { clientX: 150, clientY: 225, pointerId: 1 });
      fireEvent.pointerMove(surfaceEl, { clientX: 200, clientY: 225, pointerId: 1 });
      fireEvent.pointerUp(surfaceEl, { clientX: 200, clientY: 225, pointerId: 1 });
      const moved = lastDiagram(onChange).players[0];
      expect(moved.x).toBeCloseTo(placed.x, 1);
      expect(moved.y).toBeCloseTo(placed.y - (100 / 353) * 100, 0);

      // r38 A24: a drag leaves nothing selected (the tool row comes back); a tap selects.
      expect(screen.queryByTestId('diagram-selection-count')).not.toBeInTheDocument();
      fireEvent.pointerDown(surfaceEl, { clientX: 200, clientY: 225, pointerId: 1 });
      fireEvent.pointerUp(surfaceEl, { clientX: 200, clientY: 225, pointerId: 1 });
      // The keyboard follows the screen too: Right = up the board, Down = right on the board.
      expect(screen.getByTestId('diagram-selection-count')).toHaveTextContent('1 selected');
      fireEvent.keyDown(surfaceEl, { key: 'ArrowRight', shiftKey: true });
      const up = lastDiagram(onChange).players[0];
      expect(up.x).toBeCloseTo(moved.x, 1);
      expect(up.y).toBeLessThan(moved.y);
      fireEvent.keyDown(surfaceEl, { key: 'ArrowDown', shiftKey: true });
      expect(lastDiagram(onChange).players[0].x).toBeCloseTo(up.x + 5, 1);

      // Player numbers stay upright on the turned display.
      fireEvent.change(screen.getByTestId('diagram-player-label-input'), { target: { value: '7' } });
      expect(screen.getByTestId('diagram-player-label')).toHaveAttribute('transform', 'rotate(-90)');
    });

    /**
     * Owner 2026-12-10 (the bug: a coach added on a turned half pitch showed sideways):
     * what is read stays upright on the screen, goals keep to the pitch's lines, and the
     * stored drawing has its one orientation (no turn written for the coach or a text).
     * @critical
     */
    it('a coach, a cone and a text added on the turned half pitch stand upright; a goal keeps to the pitch', () => {
      const onChange = jest.fn();
      const value: DrillDiagram = { ...drill().diagram!, area: 'half', players: [], arrows: [], objects: [], zones: [], texts: [] };
      render(<DrillDiagramEditor value={value} onChange={onChange} />);
      fireEvent.click(screen.getByTestId('diagram-fullscreen-open'));
      expect(screen.getByTestId('drill-diagram-box')).toHaveAttribute('data-turned', 'true');
      const place = (tool: string, x: number, y: number) => {
        pickTool(tool);
        const el = turnedBox();
        fireEvent.pointerDown(el, { clientX: x, clientY: y, pointerId: 1 });
        fireEvent.pointerUp(el, { clientX: x, clientY: y, pointerId: 1 });
      };
      place('coach', 100, 100);
      place('cone', 200, 100);
      place('goal', 300, 100);
      place('text', 150, 300);
      const groups = screen.getAllByTestId('diagram-object');
      const byType = (type: string) => groups.find((g) => g.getAttribute('data-object') === type)!;
      // The board turns +90 on the screen: a thing the coach cannot turn turns back -90.
      expect(byType('coach').getAttribute('transform')).toMatch(/rotate\(-90\)$/);
      expect(byType('cone').getAttribute('transform')).toMatch(/rotate\(-90\)$/);
      expect(byType('goal').getAttribute('transform')).not.toMatch(/rotate/);
      expect(screen.getByTestId('diagram-text').getAttribute('transform')).toMatch(/rotate\(-90\)$/);
      // Stored: the one orientation, nothing turned.
      const d = lastDiagram(onChange);
      expect(d.objects.map((o) => [o.type, o.rot])).toEqual([
        ['coach', undefined],
        ['cone', undefined],
        ['goal', undefined],
      ]);
      expect(d.texts[0].rot).toBeUndefined();
      // The text's turn handle sits above it on the screen (left of it on the board).
      const handle = screen.getByTestId('diagram-handle-rotate').getAttribute('transform')!;
      const text = screen.getByTestId('diagram-text').getAttribute('transform')!;
      const xy = (tr: string) => tr.match(/translate\(([\d.]+) ([\d.]+)\)/)!.slice(1).map(Number);
      expect(xy(handle)[0]).toBeLessThan(xy(text)[0] - 10);
      expect(xy(handle)[1]).toBeCloseTo(xy(text)[1], 0);
    });

    /** Round 3: the selection sheet lives in the tray, so the pitch never moves or shrinks when an item is selected. */
    it('selecting on the turned board keeps the pitch its size: the selection editor is the sheet', () => {
      const value: DrillDiagram = {
        ...drill().diagram!,
        area: 'half',
        arrows: [],
        objects: [],
        zones: [],
        texts: [],
        players: [{ id: 'top', x: 10, y: 50, side: 'A' }],
      };
      render(<DrillDiagramEditor value={value} onChange={jest.fn()} />);
      fireEvent.click(screen.getByTestId('diagram-fullscreen-open'));
      const box = screen.getByTestId('drill-diagram-box');
      const size = { width: box.style.width, height: box.style.height };
      const el = turnedBox();
      // Board (x, y) px = ((x / 68) * 473, (y / 100) * 348); the screen = (348 - by, bx).
      const bx = (10 / 68) * 473;
      const by = (50 / 100) * 348;
      fireEvent.pointerDown(el, { clientX: 348 - by, clientY: bx, pointerId: 1 });
      fireEvent.pointerUp(el, { clientX: 348 - by, clientY: bx, pointerId: 1 });
      expect(screen.getByTestId('diagram-sheet')).toContainElement(screen.getByTestId('diagram-selection'));
      expect(screen.getByTestId('drill-diagram-box')).not.toContainElement(screen.getByTestId('diagram-selection'));
      expect({ width: screen.getByTestId('drill-diagram-box').style.width, height: screen.getByTestId('drill-diagram-box').style.height }).toEqual(size);
    });

    it('a full pitch stays upright, also with the phone held sideways; the drawing never changes', () => {
      const onChange = jest.fn();
      render(<DrillDiagramEditor value={{ ...drill().diagram!, area: 'full' }} onChange={onChange} />);
      fireEvent.click(screen.getByTestId('diagram-fullscreen-open'));
      expect(screen.getByTestId('drill-diagram-box')).not.toHaveAttribute('data-turned');
      sizes.w = 524;
      sizes.h = 348;
      rotate(true);
      expect(screen.getByTestId('drill-diagram-box')).not.toHaveAttribute('data-turned');
      rotate(false);
      sizes.w = 348;
      sizes.h = 660;
      expect(onChange).not.toHaveBeenCalled();
    });
  });

  /**
   * Round 3 (owner 2026-12-10): selecting opens design C's sheet, slimmed into design B's tray
   * under the pitch (never over it): a header with what is selected and close, the team as big
   * buttons, the number, the own size as a slider with - / +, and labelled Kopioi / Käännä /
   * Poista. The full screen never closes for it. Escape lets go first.
   * @critical
   */
  it('a selection turns the sheet into the selection editor: team swatches, number, size, copy / turn / delete, close; Escape lets go, then closes', () => {
    const onChange = jest.fn();
    const value: DrillDiagram = {
      ...drill().diagram!,
      area: 'full',
      objects: [],
      zones: [],
      texts: [],
      players: [
        { id: 'top', x: 34, y: 10, side: 'A', label: '10' },
        { id: 'low', x: 34, y: 90, side: 'B' },
      ],
      arrows: [{ kind: 'pass', from: [10, 50], to: [60, 50] }],
    };
    render(<DrillDiagramEditor value={value} onChange={onChange} />);
    fireEvent.click(screen.getByTestId('diagram-fullscreen-open'));
    const full = screen.getByTestId('diagram-fullscreen');
    const tools = within(full).getByTestId('diagram-sheet');
    expect(screen.queryByTestId('diagram-selection')).not.toBeInTheDocument();
    // (The surface reports 340 x 250: x px = x * 5, y px = y * 2.5.)
    tapBoard(170, 25);
    expect(tools).toHaveAttribute('data-state', 'selection');
    const sheet = within(tools).getByTestId('diagram-selection');
    expect(sheet).toHaveAccessibleName('Player 10');
    expect(screen.getByTestId('drill-diagram-hint')).toHaveTextContent('Player 10 · drag to move');
    // Row 1: the team swatches (A, B, Neutraali, Maalivahti), the number, close.
    expect(within(within(sheet).getByTestId('diagram-player-team')).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Team A', 'Team B', 'Neutral', 'Goalkeeper']);
    expect(within(sheet).getByTestId('diagram-player-label-input')).toHaveValue('10');
    expect(within(sheet).getByTestId('diagram-player-side-A')).toHaveAttribute('aria-pressed', 'true');
    // The action row (owner r15): the size - 100 % + on its left (a player cannot be turned), then copy,
    // "…" and delete; the lock and × in the title row (round buttons with their names).
    expect(within(sheet).getByTestId('diagram-item-size-value')).toHaveTextContent('100%');
    const actions = within(sheet).getByTestId('diagram-selection-actions');
    expect(actions).toContainElement(within(sheet).getByTestId('diagram-item-size'));
    expect(within(sheet).queryByTestId('diagram-turn90')).not.toBeInTheDocument();
    expect(['diagram-duplicate', 'diagram-item-more', 'diagram-delete'].map((id) => within(actions).getByTestId(id).getAttribute('aria-label'))).toEqual([
      'Duplicate',
      'More for the selection',
      'Delete',
    ]);
    const head = within(sheet).getByTestId('diagram-selection-head');
    expect(['diagram-lock', 'diagram-done'].map((id) => within(head).getByTestId(id).getAttribute('aria-label'))).toEqual(['Lock', 'Close the selection']);
    within(sheet)
      .getAllByRole('button')
      .forEach((b) => expect(b.className).toMatch(/\bh-(11\b|\[44px\])/));
    fireEvent.click(within(sheet).getByTestId('diagram-player-side-B'));
    expect(lastDiagram(onChange).players[0].side).toBe('B');
    fireEvent.click(within(sheet).getByTestId('diagram-player-gk'));
    expect(lastDiagram(onChange).players[0].gk).toBe(true);
    // Kopioi: a copy, selected.
    fireEvent.click(within(sheet).getByTestId('diagram-duplicate'));
    expect(lastDiagram(onChange).players).toHaveLength(3);
    fireEvent.click(within(screen.getByTestId('diagram-selection')).getByTestId('diagram-delete'));
    expect(lastDiagram(onChange).players).toHaveLength(2);
    // An arrow: its type in the sheet.
    tapBoard(150, 125);
    expect(screen.getByTestId('diagram-selection')).toHaveAccessibleName('Pass');
    fireEvent.click(within(screen.getByTestId('diagram-selection')).getByTestId('diagram-arrow-kind-run'));
    expect(lastDiagram(onChange).arrows[0].kind).toBe('run');
    // Delete from the sheet; the full screen stays and the sheet is the tools again (its row: the tap put it down).
    fireEvent.click(within(screen.getByTestId('diagram-selection')).getByTestId('diagram-delete'));
    expect(lastDiagram(onChange).arrows).toHaveLength(0);
    expect(screen.queryByTestId('diagram-selection')).not.toBeInTheDocument();
    expect(screen.getByTestId('diagram-sheet')).toHaveAttribute('data-state', 'collapsed');
    expect(screen.getByTestId('diagram-fullscreen')).toBeInTheDocument();
    // Close (x) lets go.
    tapBoard(170, 225);
    fireEvent.click(within(screen.getByTestId('diagram-selection')).getByRole('button', { name: 'Close the selection' }));
    expect(screen.queryByTestId('diagram-selection')).not.toBeInTheDocument();
    // Escape: first the selection, then the full screen.
    tapBoard(170, 225);
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(screen.queryByTestId('diagram-selection')).not.toBeInTheDocument();
    expect(screen.getByTestId('diagram-fullscreen')).toBeInTheDocument();
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(screen.queryByTestId('diagram-fullscreen')).not.toBeInTheDocument();
  });

  /**
   * Owner 2026-12-10: the full screen is THE editing mode; in the form the picture is a
   * preview only - no tools, no board to draw on - and a tap opens the full screen.
   * @critical
   */
  it('the form shows a preview only: a tap opens the full screen, "Done" returns to it', () => {
    const onChange = jest.fn();
    const { unmount } = render(<DrillDiagramEditor value={null} onChange={onChange} />);
    const open = screen.getByTestId('diagram-fullscreen-open');
    expect(open.tagName).toBe('BUTTON');
    // Owner r27: nothing drawn - one button, "Draw the drill", described by "Opens on the full screen".
    expect(open).toHaveAccessibleName('Draw the drill');
    expect(open).toHaveAccessibleDescription('Opens on the full screen');
    expect(screen.getByTestId('diagram-preview-empty')).toHaveTextContent('Draw the drillOpens on the full screen');
    // Nothing to edit in the form.
    for (const id of ['drill-diagram-surface', 'diagram-tool-select', 'diagram-undo', 'diagram-bar']) expect(screen.queryByTestId(id)).not.toBeInTheDocument();
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument();
    // The preview is a still picture: a tap on it opens the editor, it never places anything.
    expect(within(open).getByTestId('drill-diagram-thumb')).toBeInTheDocument();
    fireEvent.click(open);
    expect(screen.getByTestId('diagram-fullscreen')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    tapBoard(100, 100);
    fireEvent.click(screen.getByTestId('diagram-fullscreen-done'));
    expect(screen.queryByTestId('diagram-fullscreen')).not.toBeInTheDocument();
    expect(lastDiagram(onChange).players).toHaveLength(1);
    expect(screen.getByTestId('diagram-fullscreen-open')).toHaveAccessibleName(/^Edit the picture on the full screen: 1 players/);
    expect(screen.queryByTestId('diagram-preview-empty')).not.toBeInTheDocument();
    unmount();

    // A phased drill says so on its preview.
    render(<DrillDiagramEditor value={{ ...drill().diagram!, objects: [{ id: 'o1', type: 'ball', x: 12, y: 12 }], phases: [{ at: { a1: { x: 34, y: 50 } }, arrows: [] }] }} onChange={jest.fn()} />);
    expect(screen.getByTestId('diagram-preview-phases')).toHaveTextContent('2');
  });

  /**
   * Owner r27 (mock V3, no area chip): nothing drawn yet - the empty pitch (the real board, no darkening) in a
   * dashed orange frame, the big pencil and "Draw the drill"; a tap opens the editor with "Where is the drill drawn?".
   * @critical
   */
  it('r27: the empty card is the real pitch in a dashed frame; a tap opens the editor with the area question', () => {
    const onChange = jest.fn();
    render(<DrillDiagramEditor value={null} onChange={onChange} />);
    const open = screen.getByRole('button', { name: 'Draw the drill' });
    expect(open).toBe(screen.getByTestId('diagram-fullscreen-open'));
    expect(open.className.split(' ')).toEqual(expect.arrayContaining(['border-dashed', 'border-action/90']));
    // The real board, the drawing's own (default) area, bright: no dark layer over it, no area chip.
    const thumb = within(open).getByTestId('drill-diagram-thumb');
    expect(thumb).toBeInTheDocument();
    expect(open.querySelector('[class*="bg-black/"]')).toBeNull();
    expect(within(open).queryByText(/Area|Alue/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('diagram-preview-edit')).not.toBeInTheDocument();

    fireEvent.click(open);
    expect(screen.getByTestId('diagram-fullscreen')).toBeInTheDocument();
    expect(screen.getByTestId('drill-diagram-board')).toHaveAttribute('data-area', 'half');
    expect(within(screen.getByTestId('diagram-start')).getByRole('heading', { name: 'Where is the drill drawn?' })).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  /** Owner r27: a futsal drill's empty card shows the futsal court; the question offers the futsal areas. */
  it('r27: a futsal drill shows the empty futsal court and asks the futsal areas', () => {
    render(<DrillDiagramEditor value={null} gameType="futsal" onChange={jest.fn()} />);
    const open = screen.getByRole('button', { name: 'Draw the drill' });
    expect(within(open).getByTestId('drill-diagram-thumb')).toBeInTheDocument();
    fireEvent.click(open);
    const card = screen.getByTestId('diagram-start');
    expect(within(card).getAllByTestId(/^diagram-start-area-/).map((b) => b.getAttribute('data-testid'))).toEqual(
      ['full', 'half', 'grid'].map((a) => `diagram-start-area-${a}`),
    );
    expect(within(card).getByTestId('diagram-start-area-full').querySelector('svg')).toHaveAttribute('data-court', 'futsal');
  });

  /** Owner r24/r27: a drill with a picture shows the picture with the small pencil, never the empty card. */
  it('r27: an existing picture shows the picture with its pencil; a phased drill too, even with a bare first frame', () => {
    render(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
    expect(screen.queryByTestId('diagram-preview-empty')).not.toBeInTheDocument();
    expect(screen.getByTestId('diagram-preview-edit')).toBeInTheDocument();
    expect(screen.getByTestId('diagram-fullscreen-open')).toHaveAccessibleName(/^Edit the picture on the full screen:/);
    cleanup();
    const bare = { ...drill().diagram!, players: [], objects: [], arrows: [], zones: [], texts: [], phases: [{ at: {}, arrows: [] }] };
    render(<DrillDiagramEditor value={bare} onChange={jest.fn()} />);
    expect(screen.queryByTestId('diagram-preview-empty')).not.toBeInTheDocument();
    expect(screen.getByTestId('diagram-preview-edit')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('diagram-fullscreen-open'));
    expect(screen.getByTestId('diagram-fullscreen')).toBeInTheDocument();
    expect(screen.queryByTestId('diagram-start')).not.toBeInTheDocument();
  });

  /** Owner 2026-12-10: the pitch has straight corners (the editor, the preview and the still pictures). */
  it('the pitch has straight corners', () => {
    render(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
    expect(screen.getByTestId('drill-diagram-thumb').style.borderRadius).toBe('');
    expect(screen.getByTestId('diagram-fullscreen-open').className).not.toMatch(/rounded/);
    fireEvent.click(screen.getByTestId('diagram-fullscreen-open'));
    expect(screen.getByTestId('drill-diagram-board').style.borderRadius).toBe('');
    expect(screen.getByTestId('drill-diagram-surface').className).not.toMatch(/rounded/);
  });

  /**
   * Owner decision 2026-12-06: Android Chrome shows its own "swipe to exit" toast over the
   * tool row whenever the page asks for the browser's full screen, so the overlay never does.
   * @critical
   */
  it('never asks for the browser full screen (only the app overlay)', () => {
    const request = jest.fn().mockResolvedValue(undefined);
    const exit = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(document.documentElement, 'requestFullscreen', { configurable: true, value: request });
    Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exit });
    try {
      render(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
      fireEvent.click(screen.getByTestId('diagram-fullscreen-open'));
      expect(screen.getByTestId('diagram-fullscreen')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('diagram-fullscreen-done'));
      expect(screen.queryByTestId('diagram-fullscreen')).not.toBeInTheDocument();
      expect(request).not.toHaveBeenCalled();
      expect(exit).not.toHaveBeenCalled();
    } finally {
      delete (document.documentElement as unknown as { requestFullscreen?: unknown }).requestFullscreen;
      delete (document as unknown as { exitFullscreen?: unknown }).exitFullscreen;
    }
  });
});

/**
 * Round 4 (design A): two fingers zoom (100-400 %) and move the picture; one
 * finger keeps placing, dragging and drawing - mapped through the zoom.
 */
describe('DrillDiagramEditor: zoom', () => {
  const box = { w: 250, h: 340 };

  it('the zoom math: clamped to 100-400 %, the picture kept inside the box, the spot under the fingers kept', () => {
    expect(clampView({ s: 9, x: 0, y: 0 }, box).s).toBe(4);
    expect(clampView({ s: 0.4, x: -50, y: -50 }, box)).toEqual(ZOOM_FIT);
    // Never a gap at an edge: x in [w - w*s, 0].
    expect(clampView({ s: 2, x: 40, y: -900 }, box)).toEqual({ s: 2, x: 0, y: -340 });
    // Fingers 100 px apart at (150, 100) spread to 200 px around (200, 100): 200 %, (150, 100) of the picture under them.
    const v = pinchView(ZOOM_FIT, { x: 150, y: 100 }, 100, { x: 200, y: 100 }, 200, box);
    expect(v).toEqual({ s: 2, x: -100, y: -100 });
    expect(v.x + 150 * v.s).toBe(200);
    // From there a further spread stops at 400 %; pinching in goes back to the whole picture.
    expect(pinchView(v, { x: 200, y: 100 }, 100, { x: 200, y: 100 }, 500, box).s).toBe(4);
    expect(pinchView(v, { x: 200, y: 100 }, 200, { x: 200, y: 100 }, 50, box)).toEqual(ZOOM_FIT);
    // The mini-map's window: the part in view as fractions of the picture.
    expect(viewWindow(v, box, { x: 0, y: 0, w: 250, h: 340 })).toEqual({ u0: 0.2, v0: 100 / 680, u1: 0.7, v1: 440 / 680 });
  });

  /** @critical an item placed while zoomed lands at the right spot of the drawing. */
  it('a pinch zooms the pitch (mini-map, "200 % · Fit"); a tap while zoomed places at the right spot; double-tap and "Fit" fit it', () => {
    const onChange = jest.fn();
    // A half pitch: shown turned, its box 250 x 340 (the board 340 x 250).
    renderEditor(<DrillDiagramEditor value={{ ...drill().diagram!, area: 'half' }} onChange={onChange} />);
    expect(screen.getByTestId('drill-diagram-box')).toHaveAttribute('data-turned', 'true');
    const layer = () => screen.getByTestId('diagram-zoom-layer');
    expect(layer()).toHaveAttribute('data-zoom', '1.00');
    expect(screen.queryByTestId('diagram-minimap')).not.toBeInTheDocument();
    const el = surface();
    // (jsdom: the box's own rect is at 0, 0.)
    fireEvent.pointerDown(el, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerDown(el, { clientX: 200, clientY: 100, pointerId: 2, isPrimary: false });
    fireEvent.pointerMove(el, { clientX: 300, clientY: 100, pointerId: 2, isPrimary: false });
    fireEvent.pointerUp(el, { clientX: 300, clientY: 100, pointerId: 2, isPrimary: false });
    fireEvent.pointerUp(el, { clientX: 100, clientY: 100, pointerId: 1 });
    expect(layer()).toHaveAttribute('data-zoom', '2.00');
    expect(layer().style.transform).toBe('translate(-100px, -100px) scale(2)');
    expect(screen.getByTestId('diagram-zoom-value')).toHaveTextContent('200%');
    expect(screen.getByTestId('diagram-minimap')).toBeInTheDocument();
    expect(screen.getByTestId('drill-diagram-hint')).toHaveTextContent('Two fingers: zoom and move · double-tap fits');
    // The pinch changed nothing in the drawing.
    expect(onChange).not.toHaveBeenCalled();

    // A cone while zoomed: the board's screen rect is scaled and moved with the layer.
    pickTool('cone');
    const zoomedRect = () => {
      const s = surface();
      s.getBoundingClientRect = () => ({ left: -100, top: -100, width: 500, height: 680, right: 400, bottom: 580, x: -100, y: -100, toJSON: () => ({}) });
      return s;
    };
    // Screen (0, 100) = the box's (50, 100) = the board's (100, 200) px of 340 x 250 = (20, 80).
    fireEvent.pointerDown(zoomedRect(), { clientX: 0, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(zoomedRect(), { clientX: 0, clientY: 100, pointerId: 1 });
    expect(lastDiagram(onChange).objects.at(-1)).toEqual({ type: 'cone', x: 20, y: 80 });
    expect(layer()).toHaveAttribute('data-zoom', '2.00');

    // Two quick taps on one spot (Select): the whole picture again.
    pickTool('select');
    for (let i = 0; i < 2; i++) {
      fireEvent.pointerDown(zoomedRect(), { clientX: 300, clientY: 500, pointerId: 1 });
      fireEvent.pointerUp(zoomedRect(), { clientX: 300, clientY: 500, pointerId: 1 });
    }
    expect(layer()).toHaveAttribute('data-zoom', '1.00');
    expect(screen.queryByTestId('diagram-minimap')).not.toBeInTheDocument();

    // "Fit" does the same.
    const again = surface();
    fireEvent.pointerDown(again, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerDown(again, { clientX: 140, clientY: 100, pointerId: 2, isPrimary: false });
    fireEvent.pointerMove(again, { clientX: 200, clientY: 100, pointerId: 2, isPrimary: false });
    fireEvent.pointerUp(again, { clientX: 200, clientY: 100, pointerId: 2, isPrimary: false });
    fireEvent.pointerUp(again, { clientX: 100, clientY: 100, pointerId: 1 });
    expect(layer()).toHaveAttribute('data-zoom', '2.50');
    fireEvent.click(screen.getByTestId('diagram-zoom-fit'));
    expect(layer()).toHaveAttribute('data-zoom', '1.00');
  });

  it('a second finger lets go of what the first began (no arrow); the last finger does nothing until it lifts', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={onChange} />);
    const arrows = drill().diagram!.arrows.length;
    pickTool('pass');
    const el = surface();
    fireEvent.pointerDown(el, { clientX: 20, clientY: 40, pointerId: 1 });
    fireEvent.pointerMove(el, { clientX: 60, clientY: 120, pointerId: 1 });
    fireEvent.pointerDown(el, { clientX: 200, clientY: 200, pointerId: 2, isPrimary: false });
    fireEvent.pointerMove(el, { clientX: 230, clientY: 260, pointerId: 2, isPrimary: false });
    fireEvent.pointerUp(el, { clientX: 230, clientY: 260, pointerId: 2, isPrimary: false });
    fireEvent.pointerMove(el, { clientX: 120, clientY: 200, pointerId: 1 });
    fireEvent.pointerUp(el, { clientX: 120, clientY: 200, pointerId: 1 });
    expect(within(screen.getByTestId('drill-diagram-surface')).getAllByTestId('diagram-arrow')).toHaveLength(arrows);
    expect(onChange.mock.calls.every(([d]) => (d as DrillDiagram | null)?.arrows.length === arrows)).toBe(true);
    // The next one-finger line draws as before.
    dragBoard([50, 50], [120, 150], [200, 200]);
    expect(lastDiagram(onChange).arrows).toHaveLength(arrows + 1);
  });
});

/**
 * Round 5 (owner 2026-12-11): the tool stays on, but a press on an existing
 * item is the item's - a tap selects it (the sheet turns into its editor), a
 * drag moves it - whatever tool is on. Only a press on the grass uses the
 * tool: a tap places, a drag from the grass draws. The board here is a grid
 * of 340 x 250 px (68 x 100 units: x * 5, y * 2.5); the disc is 12 px, so a
 * tool reaches 16 px from a player's middle and 10 px from a line.
 */
describe('DrillDiagramEditor: a tap on an item selects it under any tool', () => {
  const board = (): DrillDiagram => ({
    v: 2,
    area: 'grid',
    // The player at (100, 100) px, the cone at (250, 100) px, the arrow along y = 200 px.
    players: [{ id: 'p1', x: 20, y: 40, side: 'A' }],
    objects: [{ type: 'cone', x: 50, y: 40 }],
    arrows: [{ kind: 'pass', from: [10, 80], to: [60, 80] }],
    zones: [],
    texts: [],
  });
  const count = (testId: string) => within(screen.getByTestId('drill-diagram-surface')).queryAllByTestId(testId).length;
  const toolPressed = (tool: string) => {
    if (screen.queryByTestId('diagram-selection')) fireEvent.click(screen.getByTestId('diagram-done'));
    if (screen.queryByTestId('diagram-sheet-expand')) fireEvent.click(screen.getByTestId('diagram-sheet-expand'));
    const onSheet = screen.queryByTestId(`diagram-tool-${tool}`);
    return onSheet ? onSheet.getAttribute('aria-pressed') : 'more';
  };

  /** @critical a tap on an item never places a second one on top of it. */
  it.each(['playerA', 'playerB', 'coach', 'ball', 'marker', 'cone', 'text', 'zone_rect', 'goal', 'gkA'])(
    'with %s on: a tap on a player or a cone selects it (its editor in the sheet), nothing is placed, the tool stays',
    (tool) => {
      const onChange = jest.fn();
      renderEditor(<DrillDiagramEditor value={board()} onChange={onChange} />);
      pickTool(tool);
      tapBoard(102, 101);
      expect(screen.getByTestId('diagram-selection')).toBeInTheDocument();
      expect(screen.getByTestId('diagram-selected')).toBeInTheDocument();
      expect(screen.queryByTestId('diagram-arrow-start')).not.toBeInTheDocument();
      // The cone the same way (the selection moves to it).
      tapBoard(250, 100);
      expect(screen.getByTestId('diagram-selection')).toBeInTheDocument();
      expect(count('diagram-player')).toBe(1);
      expect(count('diagram-arrow')).toBe(1);
      expect(onChange).not.toHaveBeenCalled();
      // The tool is still on once the selection is closed.
      const pressed = toolPressed(tool);
      if (pressed !== 'more') expect(pressed).toBe('true');
    },
  );

  /**
   * Owner 2026-12-11: with something selected, a tap on the empty grass only lets
   * go - nothing placed, nothing moved; the next tap places with the sticky tool.
   * @critical
   */
  it('a tap on an arrow selects it with a drawing tool on; the grass first lets go, then places with the tool', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={board()} onChange={onChange} />);
    pickTool('cone');
    tapBoard(170, 203);
    expect(screen.getByTestId('diagram-selection')).toBeInTheDocument();
    const calls = onChange.mock.calls.length;
    // The grass with a selection: it only closes; no cone, nothing moved.
    tapBoard(150, 150);
    expect(screen.queryByTestId('diagram-selection')).not.toBeInTheDocument();
    expect(onChange.mock.calls.length).toBe(calls);
    // Nothing selected now: the cone goes there.
    tapBoard(150, 150);
    expect(lastDiagram(onChange).objects).toEqual([{ type: 'cone', x: 50, y: 40 }, { type: 'cone', x: 30, y: 60 }]);
    // Right beside the player (20 px from its middle, past the tool's 16 px): a new player goes there.
    pickTool('playerB');
    tapBoard(120, 100);
    expect(lastDiagram(onChange).players).toHaveLength(2);
    // With Valitse the same spot reaches the player (22 px): it is selected, nothing moves.
    pickTool('select');
    tapBoard(120, 100);
    expect(screen.getByTestId('diagram-selection')).toBeInTheDocument();
  });

  /**
   * @critical owner 2026-12-11: a drag that starts on an item moves it, whatever tool is on - except
   * (owner r11, 2026-12-30) an arrow tool or the pen on a player or the ball, which draws (see "an arrow from a player").
   */
  it.each(['zone_rect', 'cone'])('with %s on: a drag from the player moves it (no line, no area)', (tool) => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={board()} onChange={onChange} />);
    pickTool(tool);
    dragBoard([100, 100], [120, 110], [150, 125]);
    const d = lastDiagram(onChange);
    expect(d.players[0]).toMatchObject({ x: 30, y: 50 });
    expect(d.arrows).toHaveLength(1);
    expect(d.zones).toHaveLength(0);
    expect(d.drawings ?? []).toHaveLength(0);
    expect(d.objects).toHaveLength(1);
  });

  it('a drag that starts on the grass draws: the pen, a pass (beside the arrow), an area', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={board()} onChange={onChange} />);
    pickTool('pen');
    dragBoard([150, 150], [170, 160], [190, 150], [210, 170]);
    expect(lastDiagram(onChange).drawings).toHaveLength(1);
    // 12 px from the arrow's line: past the tool's 10 px, so a new pass starts there.
    pickTool('pass');
    dragBoard([170, 212], [220, 230], [300, 240]);
    expect(lastDiagram(onChange).arrows).toHaveLength(2);
    expect(lastDiagram(onChange).arrows[0]).toEqual({ kind: 'pass', from: [10, 80], to: [60, 80] });
    pickTool('zone_rect');
    dragBoard([20, 20], [40, 40], [60, 60]);
    expect(lastDiagram(onChange).zones).toHaveLength(1);
    expect(lastDiagram(onChange).players[0]).toMatchObject({ x: 20, y: 40 });
  });

  /** @critical the same rules on a zoomed pitch: the finger maps through the zoom, the reach is a finger's width on the screen. */
  it('zoomed: a tap on the player selects it, a drag moves it, a tap beside it places at the right spot', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={board()} onChange={onChange} />);
    const el = surface();
    // Two fingers on the grass spread 100 -> 200 px: 200 %.
    fireEvent.pointerDown(el, { clientX: 20, clientY: 230, pointerId: 1 });
    fireEvent.pointerDown(el, { clientX: 120, clientY: 230, pointerId: 2, isPrimary: false });
    fireEvent.pointerMove(el, { clientX: 220, clientY: 230, pointerId: 2, isPrimary: false });
    fireEvent.pointerUp(el, { clientX: 220, clientY: 230, pointerId: 2, isPrimary: false });
    fireEvent.pointerUp(el, { clientX: 20, clientY: 230, pointerId: 1 });
    expect(screen.getByTestId('diagram-zoom-layer')).toHaveAttribute('data-zoom', '2.00');
    expect(onChange).not.toHaveBeenCalled();
    pickTool('cone');
    // The board drawn at 200 %, its corner 100 px up-left of the box: board px (x, y) is on the screen at (2x - 100, 2y - 100).
    const zoomed = () => {
      const s = screen.getByTestId('drill-diagram-surface');
      s.getBoundingClientRect = () => ({ left: -100, top: -100, width: 680, height: 500, right: 580, bottom: 400, x: -100, y: -100, toJSON: () => ({}) });
      return s;
    };
    const tapZoomed = (x: number, y: number) => {
      fireEvent.pointerDown(zoomed(), { clientX: x, clientY: y, pointerId: 1 });
      fireEvent.pointerUp(zoomed(), { clientX: x, clientY: y, pointerId: 1 });
    };
    // The player's middle is at (100, 100) on the screen, its disc drawn 24 px round: 34 px out is the
    // grass - a cone at board (117, 100) px = (23.4, 40).
    tapZoomed(134, 100);
    expect(lastDiagram(onChange).objects.at(-1)).toEqual({ type: 'cone', x: 23.4, y: 40 });
    // 26 px out still reaches the player (a quick second tap 30 px or nearer would fit the zoom instead).
    const calls = onChange.mock.calls.length;
    tapZoomed(100, 74);
    expect(screen.getByTestId('diagram-selection')).toBeInTheDocument();
    expect(onChange).toHaveBeenCalledTimes(calls);
    fireEvent.click(screen.getByTestId('diagram-done'));
    // A drag from the player moves it by the board's half of the finger's way: 100 px -> 50 px = 10 units.
    fireEvent.pointerDown(zoomed(), { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(zoomed(), { clientX: 150, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(zoomed(), { clientX: 200, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(zoomed(), { clientX: 200, clientY: 100, pointerId: 1 });
    expect(lastDiagram(onChange).players[0]).toMatchObject({ x: 30, y: 40 });
    expect(lastDiagram(onChange).objects).toHaveLength(2);
  });
});

/**
 * Round 4: the selection editor never covers what is selected - on a short
 * phone the pitch slides up just enough, and back when the selection ends.
 */
describe('DrillDiagramEditor: the selection keeps clear of the item', () => {
  let widthSpy: jest.SpyInstance;
  let heightSpy: jest.SpyInstance;
  beforeEach(() => {
    // A short 360 x 592 room; a tall selection editor (300) - taller than the open sheet the pitch is fitted above.
    const isSheet = (el: HTMLElement) => el.getAttribute('data-testid') === 'diagram-sheet';
    widthSpy = jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => 360);
    heightSpy = jest.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return isSheet(this) ? 300 : 592;
    });
  });
  afterEach(() => {
    widthSpy.mockRestore();
    heightSpy.mockRestore();
  });

  /**
   * Layout r6d (owner-approved 2026-12-12): the pitch never moves when the sheet opens - the open
   * sheet's rows slide OVER it (the r6c slide-up is gone).
   * @critical
   */
  /**
   * Owner 2026-12-13: a goal snapping onto a line never moves or resizes the pitch (the run-off is fixed,
   * room for a goal's net at 100 %, at both ends).
   * @critical
   */
  it('the board is the same with goals on every line as without (each area, 412 x 798 and 360 x 780)', () => {
    const goals = [
      { type: 'goal' as const, x: 34, y: 0 },
      { type: 'goal' as const, x: 34, y: 100, rot: 180 },
      { type: 'goal' as const, x: 0, y: 40, rot: 270 },
      { type: 'goal' as const, x: 68, y: 60, rot: 90 },
    ];
    for (const [w, h] of [[412, 798], [360, 780]]) {
      widthSpy.mockImplementation(() => w);
      heightSpy.mockImplementation(function (this: HTMLElement) {
        return this.getAttribute('data-testid') === 'diagram-sheet' ? 300 : h;
      });
      for (const area of ['quarter', 'half', 'full', 'grid'] as const) {
        const board = (objects: typeof goals) => {
          const view = render(<DrillDiagramEditor value={{ ...drill().diagram!, area, players: [], arrows: [], zones: [], texts: [], objects }} onChange={jest.fn()} />);
          fireEvent.click(screen.getByTestId('diagram-fullscreen-open'));
          const f = screen.getByTestId('diagram-field');
          const b = screen.getByTestId('drill-diagram-box');
          const out = [f.style.left, f.style.top, b.style.width, b.style.height, screen.getByTestId('diagram-sheet').getAttribute('data-rows')].join(' ');
          view.unmount();
          return out;
        };
        const empty = board([]);
        expect([w, area, board(goals)]).toEqual([w, area, empty]);
        for (const g of goals) expect([w, area, g.rot, board([g])]).toEqual([w, area, g.rot, empty]);
      }
    }
  });

  it('the pitch never moves or resizes when the sheet opens over it and collapses again', () => {
    // 412 x 798: a turned half pitch, the collapsed sheet with two rows (the magnets and the tiles).
    widthSpy.mockImplementation(() => 412);
    heightSpy.mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('data-testid') === 'diagram-sheet' ? 300 : 798;
    });
    render(<DrillDiagramEditor value={{ ...drill().diagram!, area: 'half' }} onChange={jest.fn()} />);
    fireEvent.click(screen.getByTestId('diagram-fullscreen-open'));
    const at = planEditorLayout({ w: 412, h: 798 }, 'half', 60, 340);
    expect(at.rows).toBe(2);
    const field = () => screen.getByTestId('diagram-field');
    const place = () => {
      const b = screen.getByTestId('drill-diagram-box');
      return [field().style.left, field().style.top, field().style.transform, b.style.width, b.style.height].join(' ');
    };
    const expected = `${at.left}px ${at.top}px  ${at.fit.boxW}px ${at.fit.boxH}px`;
    const sheet = () => screen.getByTestId('diagram-sheet');
    expect(place()).toBe(expected);
    expect(sheet()).toHaveAttribute('data-state', 'collapsed');
    expect(sheet()).toHaveAttribute('data-rows', '2');
    expect(sheet().style.height).toBe(`${sheetHeightFor(2)}px`);
    expect(screen.getByTestId('diagram-sheet-row-magnets')).toBeInTheDocument();
    expect(screen.getByTestId('diagram-sheet-row-tiles')).toBeInTheDocument();
    expect(screen.queryByTestId('diagram-sheet-row-chips')).not.toBeInTheDocument();
    // Open: every row, over the pitch; the pitch stays put.
    fireEvent.click(screen.getByTestId('diagram-sheet-expand'));
    expect(sheet()).toHaveAttribute('data-state', 'open');
    expect(sheet()).toHaveAttribute('data-rows', '3');
    expect(screen.getByTestId('diagram-sheet-row-chips')).toBeInTheDocument();
    expect(place()).toBe(expected);
    // Collapsed again (the chevron, now "Fewer tools").
    fireEvent.click(screen.getByTestId('diagram-sheet-collapse'));
    expect(sheet()).toHaveAttribute('data-state', 'collapsed');
    expect(place()).toBe(expected);
    // The grass band (one canvas: grass, lines and nets) is in the field's layer.
    expect(screen.getByTestId('diagram-grass-band').querySelector('canvas')).not.toBeNull();
    expect(field()).toContainElement(screen.getByTestId('diagram-grass-band'));
  });

  /** @critical every row fits under the pitch: no open state, no grip, no chevron (the pen still opens it for its colours). */
  it('every row fits collapsed (360 x 780, half): no grip and no open state; the pen opens it for its colours', () => {
    widthSpy.mockImplementation(() => 360);
    heightSpy.mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('data-testid') === 'diagram-sheet' ? 300 : 780;
    });
    render(<DrillDiagramEditor value={{ ...drill().diagram!, area: 'half' }} onChange={jest.fn()} />);
    fireEvent.click(screen.getByTestId('diagram-fullscreen-open'));
    const sheet = () => screen.getByTestId('diagram-sheet');
    expect(sheet()).toHaveAttribute('data-rows', '3');
    expect(sheet()).toHaveAttribute('data-can-open', 'false');
    expect(screen.queryByTestId('diagram-sheet-grip')).not.toBeInTheDocument();
    expect(screen.queryByTestId('diagram-sheet-expand')).not.toBeInTheDocument();
    // The title row still sits in the sheet's edge.
    expect(screen.getByTestId('diagram-edge-hint')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('diagram-tool-pen'));
    expect(sheet()).toHaveAttribute('data-state', 'open');
    expect(screen.getByTestId('diagram-pen')).toBeInTheDocument();
    // Any other tool: back down; nothing more to open.
    fireEvent.click(screen.getByTestId('diagram-tool-pass'));
    expect(sheet()).toHaveAttribute('data-state', 'collapsed');
    expect(screen.queryByTestId('diagram-sheet-expand')).not.toBeInTheDocument();
  });

  /** @critical the rows per available height (owner r6d): whole rows, at least the magnets, the 4 % rule. */
  it('planEditorLayout: whole rows by the height; at least the magnets (the pitch shrinks); one more row within 4 %', () => {
    // r16: the grip zone + the 32 px title row (no hint line) + 4, the rows, 12 px under them.
    expect([sheetHeightFor(1), sheetHeightFor(2), sheetHeightFor(3)]).toEqual([140, 206, 262]);
    // The approved mockups (412 x 798 and 360 x 780).
    const half412 = planEditorLayout({ w: 412, h: 798 }, 'half', 60, 340);
    // The rows of the approved mockups; the pitch at most 4 % smaller for the goal's run-off (owner 2026-12-13).
    expect([half412.rows, half412.sheetH]).toEqual([2, 206]);
    expect(half412.borrowed).toBeLessThanOrEqual(PITCH_BORROW * fitEditorPitch({ w: 412, h: 1e6 }, 'half', 60, 340, 0).lines.h);
    // Owner r15: the taller title keeps the rows; the pitch gives it up (about 6-7 % smaller, as the mockup).
    const natural412 = fitEditorPitch({ w: 412, h: 1e6 }, 'half', 60, 340, 0).lines.h;
    expect(half412.lines.h / natural412).toBeGreaterThan(0.9);
    expect(half412.lines.h / natural412).toBeLessThan(0.96);
    const full412 = planEditorLayout({ w: 412, h: 798 }, 'full', 60, 340);
    expect([full412.rows, full412.sheetH]).toEqual([1, 140]);
    const half360 = planEditorLayout({ w: 360, h: 780 }, 'half', 60, 340);
    expect(half360.rows).toBe(3);
    // The quarter (owner 2026-12-12, option A): portrait like the full pitch, a little wider for its length,
    // the same grass at both ends (top bar to goal line == halfway line to sheet; its net inside it).
    const gaps = (p: ReturnType<typeof planEditorLayout>, h: number) => [p.lines.top - 60, h - p.sheetH - (p.lines.top + p.lines.h)];
    const quarter412 = planEditorLayout({ w: 412, h: 798 }, 'quarter', 60, 340);
    expect([quarter412.rows, quarter412.sheetH]).toEqual([1, 140]);
    const [top412, bottom412] = gaps(quarter412, 798);
    expect(Math.abs(top412 - bottom412)).toBeLessThanOrEqual(1);
    // Owner 2026-12-13: a FIXED run-off at both ends that holds a goal's whole net at 100 %
    // (so a goal snapping onto a line never moves the pitch), and nothing more.
    const r412 = boardDiscRadius(quarter412.fit.width, false, 'quarter');
    const goalEnds = (r: number) => Math.ceil(1.15 * r + 2);
    expect(top412).toBeGreaterThanOrEqual(goalEnds(r412) - 1);
    // r16: the 32 px title row leaves the quarter (width-bound at 412) a pixel more at each end.
    expect(top412).toBeLessThanOrEqual(goalEnds(r412) + 2);
    const quarter360 = planEditorLayout({ w: 360, h: 780 }, 'quarter', 60, 340);
    const [top360, bottom360] = gaps(quarter360, 780);
    expect(Math.abs(top360 - bottom360)).toBeLessThanOrEqual(1);
    expect(top360).toBeGreaterThanOrEqual(goalEnds(boardDiscRadius(quarter360.fit.width, false, 'quarter')) - 1);
    expect(quarter360.borrowed).toBeLessThanOrEqual(PITCH_BORROW * fitEditorPitch({ w: 360, h: 1e6 }, 'quarter', 60, 340, 0).lines.h);
    expect(quarter360.lines.h / quarter360.lines.w).toBeCloseTo(52.5 / 34, 1);
    const full360 = planEditorLayout({ w: 360, h: 780 }, 'full', 60, 340);
    // The magnets and the tiles (as the mockup), the pitch at most 4 % smaller for them.
    expect(full360.rows).toBe(2);
    expect(full360.borrowed).toBeLessThanOrEqual(PITCH_BORROW * fitEditorPitch({ w: 360, h: 1e6 }, 'full', 60, 340, 0).lines.h);
    // A room too short even for the magnets: still the magnets; the pitch shrinks to the rest.
    const short = planEditorLayout({ w: 412, h: 560 }, 'full', 60, 340);
    expect(short.rows).toBe(1);
    expect(short.lines.h).toBeLessThan(fitEditorPitch({ w: 412, h: 1e6 }, 'full', 60, 340, 0).lines.h);
    expect(short.top - short.grass.top).toBeGreaterThanOrEqual(0);

    // The 4 % rule at its edge: a room `short` px short of the chips row.
    const L = fitEditorPitch({ w: 412, h: 1e6 }, 'half', 60, 340, 0).lines.h;
    const run = editorMargins({ w: 412, h: 2000 }, 'half', 340).run;
    // (The rows are chosen on the r6d edge budget, SHEET_EDGE_BUDGET_PX; r15's taller title comes off the pitch.)
    const planned3 = sheetHeightFor(3) - (sheetHeightFor(1) - SHEET_ROW_PX.magnets - SHEET_EDGE_BUDGET_PX);
    const roomFor = (short: number) => ({ w: 412, h: 60 + L + 2 * run + planned3 - short });
    const within = planEditorLayout(roomFor(Math.floor(PITCH_BORROW * L)), 'half', 60, 340);
    expect(within.rows).toBe(3);
    expect(within.borrowed).toBe(Math.floor(PITCH_BORROW * L));
    expect(within.lines.h).toBeLessThan(L);
    const over = planEditorLayout(roomFor(Math.ceil(PITCH_BORROW * L) + 2), 'half', 60, 340);
    expect(over.rows).toBe(2);
    expect(over.borrowed).toBe(0);
    // Unmeasured (the first paint): the magnet row.
    expect(planEditorLayout({ w: 0, h: 0 }, 'half', 60, 340).rows).toBe(1);
  });

  /**
   * @critical no navy gaps (owner r6d): the grass starts right under the bar and runs on under the
   * sheet; what is left over (less than the next row) goes to the grass, the lines centred in it.
   */
  it('no gap invariant: the grass from the bar to under the sheet, the lines inside it, the leftover under one row', () => {
    const rowPx = [SHEET_ROW_PX.magnets, SHEET_ROW_PX.tiles, SHEET_ROW_PX.chips];
    for (const w of [360, 390, 412]) {
      for (let h = 560; h <= 920; h += 9) {
        for (const area of ['half', 'full', 'quarter', 'eighth', 'grid'] as const) {
          const p = planEditorLayout({ w, h }, area, 60, 340);
          const tag = `${w}x${h} ${area}`;
          expect([tag, p.grass.top]).toEqual([tag, 60]);
          // The grass reaches the sheet (and under its round corners).
          expect([tag, p.grass.top + p.grass.h >= h - p.sheetH]).toEqual([tag, true]);
          expect([tag, p.rows >= 1 && p.rows <= 3]).toEqual([tag, true]);
          expect([tag, p.sheetH]).toEqual([tag, sheetHeightFor(p.rows)]);
          // The lines lie inside the grass above the sheet.
          const band = h - p.sheetH - 60;
          expect([tag, p.lines.h <= band]).toEqual([tag, true]);
          // Whatever is left over is less than the next row (or every row shows).
          // The grass above and below the lines, the same at both ends (a full pitch and the quarter: their nets inside it).
          // Fixed per area and screen: a goal's net at 100 % fits (owner 2026-12-13).
          const { run } = editorMargins({ w, h }, area, 340);
          const leftover = band - (p.lines.h + 2 * run);
          if (p.rows < 3 && p.borrowed === 0) expect([tag, leftover < rowPx[p.rows]]).toEqual([tag, true]);
          // The lines are centred in the band (to a pixel), at least the run-off below the bar.
          expect([tag, p.lines.top - 60 >= run]).toEqual([tag, true]);
          expect([tag, Math.abs(p.lines.top - 60 - (band - p.lines.h) / 2) <= 1]).toEqual([tag, true]);
        }
      }
    }
  });

  /** @critical the match view's narrow, even side margin (~12 px) round the lines. */
  it('fitEditorPitch: lines 12 px from the sides; the half pitch 10 / 17 px (its net on the right)', () => {
    const LM = 5; // the board's lines are 5 px in from its edges
    // A room tall enough that the width decides (as on a phone).
    for (const room of [{ w: 412, h: 1e6 }, { w: 360, h: 1e6 }, { w: 390, h: 1e6 }]) {
      const p = fitEditorPitch(room, 'full', 60, 340, sheetHeightFor(1));
      expect(p.left + LM).toBeGreaterThanOrEqual(12);
      expect(p.left + p.fit.boxW - LM).toBeLessThanOrEqual(room.w - 12);
      expect(p.grass.top).toBe(60);
      expect(p.top + LM - p.grass.top).toBeGreaterThanOrEqual(16);
      const h = fitEditorPitch(room, 'half', 60, 340, sheetHeightFor(2));
      expect(h.left).toBe(10);
      expect(Math.abs(room.w - 17 - (h.left + h.fit.boxW - LM))).toBeLessThanOrEqual(1);
    }
    // The eighth, turned (owner r21): the goal-end one keeps 17 px on the right for its half goal's net, a halfway one 12.
    expect(editorMargins({ w: 412, h: 900 }, { area: 'eighth', areaPart: 0 }, 340).sides).toEqual({ l: 12, r: 17 });
    expect(editorMargins({ w: 412, h: 900 }, { area: 'eighth', areaPart: 2 }, 340).sides).toEqual({ l: 12, r: 12 });
    const e = fitEditorPitch({ w: 412, h: 1e6 }, { area: 'eighth', areaPart: 2 }, 60, 340, sheetHeightFor(2));
    expect(e.fit.turned).toBe(true);
    expect(e.left + LM).toBeGreaterThanOrEqual(12);
    expect(Math.abs(412 - 12 - (e.left + e.fit.boxW - LM))).toBeLessThanOrEqual(1);
    const tall = fitEditorPitch({ w: 360, h: 1e6 }, 'full', 60, 340, 0);
    expect(tall.left + LM).toBe(12);
    expect(tall.fit.boxW - 2 * LM).toBe(336);
  });

  /**
   * T40 (owner 2026-12-20): an own drill drawn on the default half pitch sat off-centre in its library
   * card (the halfway line on the board's edge, a 5 px line margin only at the goal end - a lot on a
   * 56 px card). The framed thumbnail centres the pitch's LINES, like the ready drills and the editor.
   * @edge-case
   */
  it('T40: a framed card thumbnail puts the pitch lines in the middle for every area', () => {
    const on = (spec: Partial<DrillDiagram>): DrillDiagram => ({ v: 2, sizes: 2, area: 'half', players: [{ id: 'p1', x: 34, y: 40, side: 'A' }], objects: [], arrows: [], zones: [], texts: [], ...spec }) as DrillDiagram;
    const areas: DrillDiagram[] = [
      on({ area: 'half' }),
      on({ area: 'full' }),
      on({ area: 'quarter' }),
      on({ area: 'grid', gridSize: { w: 30, h: 20 } }),
      on({ area: 'half', court: 'futsal' }),
    ];
    for (const d of areas) {
      for (const w of [56, 64, 184]) {
        const h = Math.round(w / (2 / 3));
        const f = framedBoardBox(d, w, h);
        const ins = displayLinesInset(d);
        const s = linesCentreShift(d);
        // The lines' rectangle in the frame, as drawn (the board moved by the shift).
        const l = f.left + s.x + ins.l;
        const r = w - (f.left + s.x + f.dw - ins.r);
        const t = f.top + s.y + ins.t;
        const b = h - (f.top + s.y + f.dw / displayAspect(d) - ins.b);
        expect(Math.abs(l - r)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(t - b)).toBeLessThanOrEqual(0.5);
        // The board stays inside the frame.
        expect(f.left + s.x).toBeGreaterThanOrEqual(0);
        expect(f.left + s.x + f.dw).toBeLessThanOrEqual(w);
      }
    }
    // Only the half pitch moves: half a margin towards its goal (turned: the goal is on the right).
    expect(linesCentreShift(on({ area: 'half' }))).toEqual({ x: 2.5, y: 0 });
    for (const d of areas.slice(1, 4)) expect(linesCentreShift(d)).toEqual({ x: 0, y: 0 });
    // Rendered: the half pitch's board carries the shift; a full pitch has none.
    const { unmount } = render(<FramedDrillThumb diagram={on({ area: 'half' })} fallbackWidth={56} />);
    expect(screen.getByTestId('display-board-centred')).toHaveAttribute('data-shift', '2.5,0');
    unmount();
    render(<FramedDrillThumb diagram={on({ area: 'full' })} fallbackWidth={56} />);
    expect(screen.queryByTestId('display-board-centred')).not.toBeInTheDocument();
  });

  it('a player low on the pitch: the pitch slides up while it is selected; one high up: nothing moves', () => {
    const value: DrillDiagram = {
      ...drill().diagram!,
      area: 'half',
      arrows: [],
      objects: [],
      zones: [],
      texts: [],
      players: [
        { id: 'low', x: 64, y: 50, side: 'A' },
        { id: 'high', x: 4, y: 50, side: 'B' },
      ],
    };
    render(<DrillDiagramEditor value={value} onChange={jest.fn()} />);
    fireEvent.click(screen.getByTestId('diagram-fullscreen-open'));
    const boxEl = screen.getByTestId('drill-diagram-box');
    const w = parseFloat(boxEl.style.width);
    const h = parseFloat(boxEl.style.height);
    const top = parseFloat(screen.getByTestId('diagram-field').style.top);
    const at = planEditorLayout({ w: 360, h: 592 }, 'half', 60, 340);
    expect([w, h, top]).toEqual([at.fit.boxW, at.fit.boxH, at.top]);
    const tapModel = (x: number, y: number) => {
      const el = screen.getByTestId('drill-diagram-surface');
      el.getBoundingClientRect = () => ({ left: 0, top: 0, width: w, height: h, right: w, bottom: h, x: 0, y: 0, toJSON: () => ({}) });
      // Turned: the screen's x runs down the board's length (y), its y along the width (x).
      const at = { clientX: w - (y / 100) * w, clientY: (x / 68) * h, pointerId: 1 };
      fireEvent.pointerDown(el, at);
      fireEvent.pointerUp(el, at);
    };
    const field = () => screen.getByTestId('diagram-field');
    expect(field()).not.toHaveAttribute('data-lift');
    tapModel(64, 50);
    expect(screen.getByTestId('diagram-sheet')).toHaveAttribute('data-state', 'selection');
    const lift = Number(field().getAttribute('data-lift'));
    expect(lift).toBeGreaterThan(0);
    expect(field().style.transform).toBe(`translateY(${-lift}px)`);
    // The item's bottom stays above the sheet (592 - 300).
    expect(top + (64 / 68) * h - lift).toBeLessThan(592 - 300);
    fireEvent.click(screen.getByTestId('diagram-done'));
    expect(field()).not.toHaveAttribute('data-lift');
    tapModel(4, 50);
    expect(screen.getByTestId('diagram-sheet')).toHaveAttribute('data-state', 'selection');
    expect(field()).not.toHaveAttribute('data-lift');
  });

  /**
   * Owner r15 decision 7: once the coach pinches or pans with the board slid up, the slide is theirs - it
   * is held (no glide under their fingers), and kept after × while they are still zoomed in; back to
   * the whole picture ("Fit"), it glides back down. Without a pinch, × takes it straight back (above).
   * @critical
   */
  it('the slide is held once the coach zooms; kept after × while zoomed; "Fit" takes it back', () => {
    const value: DrillDiagram = {
      ...drill().diagram!,
      area: 'half',
      arrows: [],
      objects: [],
      zones: [],
      texts: [],
      players: [{ id: 'low', x: 64, y: 50, side: 'A' }],
    };
    render(<DrillDiagramEditor value={value} onChange={jest.fn()} />);
    fireEvent.click(screen.getByTestId('diagram-fullscreen-open'));
    const boxEl = screen.getByTestId('drill-diagram-box');
    const w = parseFloat(boxEl.style.width);
    const h = parseFloat(boxEl.style.height);
    const el = screen.getByTestId('drill-diagram-surface');
    el.getBoundingClientRect = () => ({ left: 0, top: 0, width: w, height: h, right: w, bottom: h, x: 0, y: 0, toJSON: () => ({}) });
    const at = { clientX: w - 0.5 * w, clientY: (64 / 68) * h, pointerId: 1 };
    fireEvent.pointerDown(el, at);
    fireEvent.pointerUp(el, at);
    const field = () => screen.getByTestId('diagram-field');
    const lift = Number(field().getAttribute('data-lift'));
    expect(lift).toBeGreaterThan(0);
    expect(field()).not.toHaveAttribute('data-lift-held');
    // The glide runs only when the phone allows motion (motion-safe), 180 ms.
    expect(field().className).toContain('motion-safe:transition-transform');
    expect(field().style.transitionDuration).toBe('180ms');
    // A pinch with the board slid up: held where it is.
    fireEvent.pointerDown(el, { clientX: 20, clientY: 40, pointerId: 1 });
    fireEvent.pointerDown(el, { clientX: 60, clientY: 40, pointerId: 2, isPrimary: false });
    fireEvent.pointerMove(el, { clientX: 140, clientY: 40, pointerId: 2, isPrimary: false });
    fireEvent.pointerUp(el, { clientX: 140, clientY: 40, pointerId: 2, isPrimary: false });
    fireEvent.pointerUp(el, { clientX: 20, clientY: 40, pointerId: 1 });
    expect(screen.getByTestId('diagram-zoom-layer').getAttribute('data-zoom')).not.toBe('1.00');
    expect(screen.getByTestId('diagram-sheet')).toHaveAttribute('data-state', 'selection');
    expect(field()).toHaveAttribute('data-lift-held', 'true');
    expect(Number(field().getAttribute('data-lift'))).toBe(lift);
    // × closes the selection; still zoomed, nothing moves.
    fireEvent.click(screen.getByTestId('diagram-done'));
    expect(screen.queryByTestId('diagram-selection')).not.toBeInTheDocument();
    expect(Number(field().getAttribute('data-lift'))).toBe(lift);
    // Back to the whole picture: the board comes back down.
    fireEvent.click(screen.getByTestId('diagram-zoom-fit'));
    expect(field()).not.toHaveAttribute('data-lift');
    expect(field()).not.toHaveAttribute('data-lift-held');
  });
});

describe('sizes ("Merkkien koko" and an item\'s own size)', () => {
  /** Owner 2026-12-10: "Koko" is in view at the top (round 3: in the chip row; under "..." only on an empty board). */
  it('"Size" at the top sets the drawing\'s size: a smaller size shrinks every mark, positions stay', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={onChange} />);
    const before = Number(screen.getAllByTestId('diagram-player')[0].getAttribute('data-r'));
    // Round 4: a chip on the open sheet ("Normaali"), and a row of "...".
    fireEvent.click(screen.getByTestId('diagram-sheet-expand'));
    const chip = within(screen.getByTestId('diagram-sheet')).getByTestId('diagram-size-open');
    // r10: one chip "Koko ja viivat" for the marks' size and the pitch's lines.
    expect(chip).toHaveTextContent('Size and lines');
    fireEvent.click(chip);
    const menu = screen.getByRole('menu', { name: 'Size and lines' });
    expect(within(within(menu).getByRole('group', { name: 'Size of marks' })).getAllByRole('menuitemradio').map((i) => i.textContent)).toEqual(['Very small', 'Small', 'Normal', 'Large']);
    expect(within(menu).getByTestId('diagram-size-1')).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(within(menu).getByTestId('diagram-size-0.5'));
    // The popover stays open (both settings in one place); the choice shows at once.
    expect(within(screen.getByTestId('diagram-size')).getByTestId('diagram-size-0.5')).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByTestId('diagram-size-backdrop'));
    expect(screen.queryByTestId('diagram-size')).not.toBeInTheDocument();
    const d = lastDiagram(onChange);
    expect(d.itemScale).toBe(0.5);
    expect(d.players[0]).toMatchObject({ x: 10, y: 10 });
    expect(Number(screen.getAllByTestId('diagram-player')[0].getAttribute('data-r'))).toBeCloseTo(before / 2, 0);
    fireEvent.click(chip);
    fireEvent.click(screen.getByTestId('diagram-size-1'));
    expect('itemScale' in lastDiagram(onChange)).toBe(false);
    fireEvent.click(screen.getByTestId('diagram-size-backdrop'));
    // r9: "..." no longer has it - the sheet's chip is the one place; it works for an empty board as well.
    fireEvent.click(screen.getByTestId('diagram-actions-open'));
    expect(within(screen.getByTestId('diagram-actions-menu')).queryByTestId('diagram-actions-size')).toBeNull();
    fireEvent.click(within(screen.getByTestId('diagram-actions-menu')).getByTestId('diagram-clear'));
    if (screen.queryByTestId('diagram-sheet-expand')) fireEvent.click(screen.getByTestId('diagram-sheet-expand'));
    fireEvent.click(screen.getByTestId('diagram-size-open'));
    fireEvent.click(within(screen.getByRole('menu', { name: 'Size and lines' })).getByTestId('diagram-size-1.25'));
    expect(lastDiagram(onChange)).toBeNull();
    pickTool('playerA');
    tapBoard(50, 50);
    expect(lastDiagram(onChange).itemScale).toBe(1.25);
  });

  it('a selected player gets its own size with - / +, shown as a percentage; a tap on it puts it back', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={onChange} />);
    // Player a1 at (10, 10) of 68 x 100: (50, 25) px; the select tool is on for a drawing with content.
    tapBoard(50, 25);
    expect(screen.getByTestId('diagram-selection-count')).toHaveTextContent('1 selected');
    expect(screen.getByTestId('diagram-item-size-value')).toHaveTextContent('100%');
    expect(screen.getByTestId('diagram-item-size-reset')).toBeDisabled();
    fireEvent.click(screen.getByTestId('diagram-item-size-more'));
    fireEvent.click(screen.getByTestId('diagram-item-size-more'));
    expect(screen.getByTestId('diagram-item-size-value')).toHaveTextContent('150%');
    expect(lastDiagram(onChange).players[0]).toMatchObject({ id: 'a1', x: 10, y: 10, scale: 1.5 });
    expect(lastDiagram(onChange).players[1].scale).toBeUndefined();
    const [a1, b1] = screen.getAllByTestId('diagram-player').map((p) => Number(p.getAttribute('data-r')));
    expect(a1).toBeCloseTo(b1 * 1.5, 0);
    expect(screen.getByTestId('diagram-item-size-reset')).toHaveAccessibleName('Size 150%: back to 100%');
    fireEvent.click(screen.getByTestId('diagram-item-size-reset'));
    expect('scale' in lastDiagram(onChange).players[0]).toBe(false);
    // "+" steps up to 250% and turns off there; a run of steps is one undo step.
    for (let i = 0; i < 6; i++) fireEvent.click(screen.getByTestId('diagram-item-size-more'));
    expect(screen.getByTestId('diagram-item-size-value')).toHaveTextContent('250%');
    expect(lastDiagram(onChange).players[0].scale).toBe(2.5);
    expect(screen.getByTestId('diagram-item-size-more')).toBeDisabled();
    fireEvent.click(screen.getByTestId('diagram-undo'));
    expect('scale' in lastDiagram(onChange).players[0]).toBe(false);
    tapBoard(50, 25);
    // Down to the smallest: "-" turns off there.
    for (let i = 0; i < 2; i++) fireEvent.click(screen.getByTestId('diagram-item-size-less'));
    expect(screen.getByTestId('diagram-item-size-value')).toHaveTextContent('50%');
    expect(screen.getByTestId('diagram-item-size-less')).toBeDisabled();
  });

  it('a cone and a goal are scaled as a whole on the board (the share images paint the same SVG)', () => {
    const diagram: DrillDiagram = {
      ...drill().diagram!,
      itemScale: 0.5,
      objects: [
        { type: 'cone', x: 5, y: 5, scale: 2 },
        { type: 'goal', x: 34, y: 95 },
      ],
    };
    const { container } = render(<DrillDiagramBoard diagram={diagram} width={340} still />);
    const [cone, goal] = screen.getAllByTestId('diagram-object');
    expect(cone).toHaveAttribute('data-scale', '2');
    // 0.5 x 2 = the normal size: no scale group transform.
    expect(cone.firstElementChild?.getAttribute('transform')).toBeNull();
    expect(goal.firstElementChild?.getAttribute('transform')).toBe('scale(0.5)');
    expect(container.querySelectorAll('[data-testid="diagram-player"] > g[transform="scale(0.5)"]')).toHaveLength(2);
  });

  it('a drawing without sizes draws exactly as before (no scale transforms)', () => {
    const { container } = render(<DrillDiagramBoard diagram={drill().diagram!} width={340} still />);
    expect(container.querySelectorAll('g[transform^="scale"]')).toHaveLength(0);
  });
});

/** Phase 1 P (owner 2026-12-10): Välineet, Teemat and 16+ in the drill editor. */
describe('DrillEditor: planning (P)', () => {
  const pictured = (equipment: Drill['equipment'] = []) =>
    drill({
      equipment,
      diagram: {
        ...drill().diagram!,
        objects: [
          { type: 'cone', x: 5, y: 5 },
          { type: 'cone', x: 15, y: 5 },
          { type: 'cone', x: 25, y: 5 },
          { type: 'goal_small', x: 30, y: 90 },
          { type: 'coach', x: 50, y: 50 },
        ],
      },
    });
  const rows = () => screen.getAllByTestId('drill-equipment-row');
  const row = (kind: string) => rows().find((r) => r.getAttribute('data-kind') === kind)!;
  const quantity = (kind: string) => (within(row(kind)).getByTestId('drill-equipment-quantity') as HTMLInputElement).value;

  /** @critical the drawing fills the list; the multiplier counts; a row by hand is never overwritten */
  it('equipment from the drawing, × groups, a row by hand with Reset, per player, and what is saved', async () => {
    const onSave = jest.fn().mockResolvedValue(true);
    render(<DrillEditor drill={pictured([{ type: 'liivisarja', quantity: 2 }])} isNew={false} onSave={onSave} onClose={jest.fn()} />);
    // The coach is not equipment; the own row stays first.
    expect(rows().map((r) => r.getAttribute('data-kind'))).toEqual(['own', 'cone', 'goal_small']);
    // Round 3: where a row comes from is its subline.
    expect(within(row('cone')).getByTestId('drill-equipment-from-diagram')).toHaveTextContent('Drawing 3');
    expect(within(row('own')).getByTestId('drill-equipment-source')).toHaveTextContent('Own item');
    expect(quantity('cone')).toBe('3');
    // Opening a drill is not a change: no auto row may make it dirty.
    fireEvent.click(screen.getByTestId('drill-editor-cancel'));
    expect(screen.queryByRole('button', { name: 'Discard' })).not.toBeInTheDocument();

    // × 2 groups: the drawing's counts double, the own row does not.
    fireEvent.click(screen.getByTestId('drill-equipment-groups-more'));
    expect(screen.getByTestId('drill-equipment-groups-value')).toHaveTextContent('2');
    expect(quantity('cone')).toBe('6');
    expect(quantity('goal_small')).toBe('2');
    expect(quantity('own')).toBe('2');
    expect(within(row('cone')).getByTestId('drill-equipment-from-diagram')).toHaveTextContent('Drawing 3 × 2');

    // The cones by hand: no "by hand" label (round 2), a small reset; the multiplier no longer touches them.
    fireEvent.change(within(row('cone')).getByTestId('drill-equipment-quantity'), { target: { value: '10' } });
    fireEvent.blur(within(row('cone')).getByTestId('drill-equipment-quantity'));
    expect(within(row('cone')).queryByText('by hand')).not.toBeInTheDocument();
    expect(within(row('cone')).getByTestId('drill-equipment-reset')).toHaveAccessibleName("Use the drawing's count: Cone");
    expect(within(row('cone')).queryByTestId('drill-equipment-from-diagram')).not.toBeInTheDocument();
    // The subline says it is by hand and what the drawing would give; the reset stands where remove would.
    expect(within(row('cone')).getByTestId('drill-equipment-by-hand')).toHaveTextContent('By hand (drawing 6)');
    expect(within(row('cone')).queryByTestId('drill-equipment-remove')).not.toBeInTheDocument();
    // The steppers count by one (and make the row the coach's own).
    fireEvent.click(within(row('cone')).getByTestId('drill-equipment-more'));
    expect(quantity('cone')).toBe('11');
    fireEvent.click(within(row('cone')).getByTestId('drill-equipment-less'));
    expect(quantity('cone')).toBe('10');
    expect(within(row('goal_small')).queryByTestId('drill-equipment-reset')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('drill-equipment-groups-more'));
    expect(quantity('cone')).toBe('10');
    expect(quantity('goal_small')).toBe('3');
    fireEvent.click(within(row('cone')).getByTestId('drill-equipment-reset'));
    expect(quantity('cone')).toBe('9');
    expect(within(row('cone')).getByTestId('drill-equipment-from-diagram')).toBeInTheDocument();

    // A ball each: "+ Add equipment" > Ball, "/ player".
    fireEvent.click(screen.getByTestId('drill-equipment-add'));
    fireEvent.click(screen.getByTestId('drill-equipment-add-ball'));
    expect(within(row('ball')).getByTestId('drill-equipment-source')).toHaveTextContent('Added');
    fireEvent.click(within(row('ball')).getByTestId('drill-equipment-unit'));
    expect(within(row('ball')).getByTestId('drill-equipment-unit')).toHaveAttribute('aria-pressed', 'true');
    expect(within(row('ball')).getByTestId('drill-equipment-unit')).toHaveTextContent('/ player');

    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    expect(onSave.mock.calls[0][0].equipment).toEqual([
      { type: 'liivisarja', quantity: 2, groups: 3 },
      { type: 'cones', kind: 'cone', quantity: 9, auto: true, groups: 3 },
      { type: 'mini goals', kind: 'goal_small', quantity: 3, auto: true, groups: 3 },
      { type: 'ball / player', kind: 'ball', quantity: 1, perPlayer: true, groups: 3 },
    ]);
  });

  it('an older text row is read as its type and overrides the drawing (reset shown); a new drawn thing joins as an auto row', () => {
    render(<DrillEditor drill={pictured([{ type: 'Kartiot', quantity: 8 }])} isNew={false} onSave={jest.fn()} onClose={jest.fn()} />);
    expect(rows().map((r) => r.getAttribute('data-kind'))).toEqual(['cone', 'goal_small']);
    expect(quantity('cone')).toBe('8');
    expect(within(row('cone')).getByTestId('drill-equipment-reset')).toBeInTheDocument();
    // Every row shows its type's picture.
    expect(within(row('cone')).getByTestId('drill-equipment-icon')).toBeInTheDocument();
    expect(within(row('goal_small')).getByTestId('drill-equipment-from-diagram')).toHaveTextContent('Drawing 1');
    expect(within(row('cone')).getByTestId('drill-equipment-by-hand')).toHaveTextContent('By hand (drawing 3)');
    expect((within(row('cone')).getByTestId('drill-equipment-kind') as HTMLSelectElement).value).toBe('cone');
  });

  /** @critical round 3 (design C): the summary line counts the bag - the multiplier and per player included. */
  it('the summary line: each type\'s total with × groups, "/ player" apart, own items; reset only on rows by hand; quick add', () => {
    render(<DrillEditor drill={pictured([{ type: 'Ajanottokello', quantity: 1 }])} isNew={false} onSave={jest.fn()} onClose={jest.fn()} />);
    const sums = () =>
      screen.getAllByTestId('drill-equipment-sum').map((c) => `${c.getAttribute('data-kind')}:${c.textContent}`);
    // The own text first (in its place), then the drawing's: 3 cones, 1 mini goal.
    expect(screen.getByRole('list', { name: 'In the bag' })).toBeInTheDocument();
    expect(sums()).toEqual(['own:1 Ajanottokello1', 'cone:3 cones3', 'goal_small:1 mini goal1']);
    // × 3 groups: the drawing's counts times three, the own item as it is.
    fireEvent.click(screen.getByTestId('drill-equipment-groups-more'));
    fireEvent.click(screen.getByTestId('drill-equipment-groups-more'));
    expect(screen.getByTestId('drill-equipment-groups')).toHaveTextContent('× 3');
    expect(sums()).toEqual(['own:1 Ajanottokello1', 'cone:9 cones9', 'goal_small:3 mini goals3']);
    expect(screen.getByTestId('drill-equipment-hint')).toHaveTextContent('The drawing shows one group');
    // Only rows by hand have a reset; the drawing's rows have neither reset nor remove; own rows can go.
    expect(screen.queryAllByTestId('drill-equipment-reset')).toHaveLength(0);
    expect(within(row('cone')).queryByTestId('drill-equipment-remove')).not.toBeInTheDocument();
    expect(within(row('own')).getByTestId('drill-equipment-remove')).toBeInTheDocument();
    fireEvent.click(within(row('goal_small')).getByTestId('drill-equipment-more'));
    expect(within(row('goal_small')).getByTestId('drill-equipment-reset')).toBeInTheDocument();
    expect(within(row('cone')).queryByTestId('drill-equipment-reset')).not.toBeInTheDocument();
    // Quick add (round 4: magnets as on the editor's sheet): four common types, "Own item", "More…";
    // a ball each shows "/ player" in its chip.
    const quick = screen.getByTestId('drill-equipment-quick');
    expect(within(quick).getAllByRole('button').map((b) => b.getAttribute('data-testid'))).toEqual([
      'drill-equipment-quick-bib',
      'drill-equipment-quick-marker',
      'drill-equipment-quick-hurdle',
      'drill-equipment-quick-pole',
      'drill-equipment-quick-own',
      'drill-equipment-add',
    ]);
    within(quick)
      .getAllByRole('button')
      .forEach((b) => expect(within(b).getByTestId('magnet-disc')).toHaveStyle({ width: '52px' }));
    expect(screen.getByTestId('drill-equipment-add')).toHaveAccessibleName('Add equipment');
    // The rows are led by the same magnet.
    expect(within(row('cone')).getByTestId('drill-equipment-icon')).toHaveStyle({ width: '42px', height: '42px' });
    fireEvent.click(within(quick).getByTestId('drill-equipment-quick-bib'));
    expect(row('bib')).toBeInTheDocument();
    // The type used is no longer offered; the next common one not on the list takes its place (the cones are).
    expect(screen.queryByTestId('drill-equipment-quick-bib')).not.toBeInTheDocument();
    expect(screen.queryByTestId('drill-equipment-quick-cone')).not.toBeInTheDocument();
    expect(screen.getByTestId('drill-equipment-quick-ball')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('drill-equipment-add'));
    fireEvent.click(screen.getByTestId('drill-equipment-add-ball'));
    fireEvent.click(within(row('ball')).getByTestId('drill-equipment-unit'));
    const ballChip = screen.getAllByTestId('drill-equipment-sum').find((c) => c.getAttribute('data-kind') === 'ball')!;
    expect(ballChip).toHaveTextContent('/ player');
    expect(within(ballChip).getByText('1 ball / player')).toHaveClass('sr-only');
    fireEvent.click(screen.getByTestId('drill-equipment-quick-own'));
    expect(screen.getAllByTestId('drill-equipment-row').filter((r) => r.getAttribute('data-kind') === 'own')).toHaveLength(2);
  });

  it('Teemat: the selected ones and the six most used; "Show all (N)" opens the rest', () => {
    const library = [
      drill({ focusTags: ['physical', 'goalkeeping'] }),
      drill({ focusTags: ['physical'] }),
      drill({ focusTags: ['Pressing'] }),
    ];
    render(<DrillEditor drill={drill({ focusTags: ['transitions'] })} isNew={false} library={library} onSave={jest.fn()} onClose={jest.fn()} />);
    const shown = () => screen.getAllByTestId('drill-tag').map((b) => b.getAttribute('data-tag'));
    // physical (2), goalkeeping (1), the own Pressing (1), then the fixed order; "transitions" because it is selected.
    expect(shown()).toEqual(['physical', 'goalkeeping', 'Pressing', 'warmup', 'passing', 'dribbling', 'transitions']);
    expect(screen.getByRole('button', { name: 'Transitions' })).toHaveAttribute('aria-pressed', 'true');
    // 10 fixed + 1 own theme of the library.
    fireEvent.click(screen.getByTestId('drill-tags-all'));
    expect(screen.queryByTestId('drill-tags-all')).not.toBeInTheDocument();
    expect(shown()).toHaveLength(11);
    expect(shown()).toContain('Pressing');
  });

  it('16+: a quick age open at the top', async () => {
    const onSave = jest.fn().mockResolvedValue(true);
    render(<DrillEditor drill={drill()} isNew={false} onSave={onSave} onClose={jest.fn()} />);
    fireEvent.click(screen.getByTestId('drill-age-16-'));
    expect(screen.getByTestId('drill-age-16-')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('drill-age-16-').textContent).toBe('16+ yrs');
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    expect(onSave.mock.calls[0][0]).toMatchObject({ ageMin: 16 });
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('ageMax');
  });
});

/**
 * Round 2 (owner 2026-12-10): one orientation, portrait only. Every surface - the
 * form preview, the full-screen editor and viewer, the sketch, the cards and picker
 * thumbnails, the share images and the PDF - shows a drawing through the one display
 * transform (diagram.ts displayTurn): a half pitch turned 90 degrees with its goal on
 * the right, the other areas upright. The stored drawing never changes.
 * @critical
 */
describe('one display transform on every surface', () => {
  const areas = ['half', 'full', 'quarter', 'grid'] as const;
  const of = (area: (typeof areas)[number]): DrillDiagram => ({ ...drill().diagram!, area });

  it.each(areas)('%s: the editor and viewer fit, the still board and the share picture agree', (area) => {
    const turned = displayTurned(area);
    expect(turned).toBe(area === 'half');
    // The full screen and inline editor, the viewer and the sketch (fitBoard), measured or not.
    for (const slot of [{ w: 348, h: 610 }, { w: 524, h: 298 }, { w: 0, h: 0 }]) {
      const fit = fitBoard(slot, area, 300);
      expect(fit.turned).toBe(turned);
      expect(fit.boxW / fit.boxH).toBeCloseTo(displayAspect(area), 1);
    }
    // Thumbnails, cards, the picker and previews (DisplayBoard / DrillDiagramThumb).
    const { container, unmount } = render(<DisplayBoard diagram={of(area)} boxWidth={300} still />);
    const box = container.firstElementChild as HTMLElement;
    if (turned) {
      expect(box).toHaveAttribute('data-turned', 'true');
      expect(parseFloat(box.style.width) / parseFloat(box.style.height)).toBeCloseTo(displayAspect(area), 1);
      expect(parseFloat(box.style.width)).toBe(300);
    } else {
      expect(screen.queryByTestId('display-board')).not.toBeInTheDocument();
    }
    unmount();
    // The share images and the PDF (drawDiagram): the same shape as on the screen.
    let image: ReturnType<typeof drawDiagram> = null;
    act(() => {
      image = drawDiagram(of(area), 600);
    });
    expect(image).not.toBeNull();
    expect(image!.aspect).toBeCloseTo(displayAspect(area), 1);
    expect((image!.image as HTMLCanvasElement).width).toBe(600);
  });

  it('a half pitch: the goal (board top) is on the right of the screen; a point maps there and back exactly', () => {
    const W = 473;
    const H = Math.round(W / diagramAspect('half'));
    // The goal line (board y = 0) lies along the box's right edge.
    expect(boardToBox(0, 0, W, H, true).x).toBe(H);
    expect(boardToBox(W, 0, W, H, true).x).toBe(H);
    for (const [bx, by] of [[0, 0], [10, 20], [236, 174], [472, 347]]) {
      const b = boardToBox(bx, by, W, H, true);
      expect(boxToBoard(b.x, b.y, b.w, b.h, true)).toEqual({ x: bx, y: by, w: W, h: H });
    }
  });
});

/**
 * Owner-approved r6d: the phase capsule (play | phases | "+" pinned), select several by a long press,
 * and turning / mirroring a selection.
 */
describe('DrillDiagramEditor: r6d capsule, select several, turn and mirror', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  /** Widths as the bar would measure them (jsdom lays nothing out). */
  const barWidths = (w: { room: number; numbers: number; dots: number; done?: number }) => {
    const rect = (width: number) => ({ left: 0, top: 0, width, height: 44, right: width, bottom: 44, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const id = this.getAttribute('data-testid');
      if (id === 'diagram-capsule-room') return rect(w.room);
      if (id === 'diagram-fullscreen-done') return rect(this.textContent ? (w.done ?? 98) : 44);
      const parent = this.parentElement;
      if (parent?.getAttribute('data-testid') === 'diagram-capsule-measure') {
        const i = Array.from(parent.children).indexOf(this);
        return rect([w.numbers, w.dots, w.done ?? 98][i] ?? 0);
      }
      return rect(0);
    });
  };

  it('capsuleMode: numbers while they fit, then dots, then the round Valmis', () => {
    expect(capsuleMode(200, 190, 140)).toBe('numbers');
    expect(capsuleMode(186, 189, 140)).toBe('dots');
    expect(capsuleMode(120, 189, 140)).toBe('tight');
    // Not measured yet: the numbers.
    expect(capsuleMode(0, 189, 140)).toBe('numbers');
  });

  it('"+" is pinned at the capsule\'s end, outside the part that scrolls; gone at six phases', () => {
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
    const capsule = screen.getByTestId('diagram-frames');
    const cells = within(capsule).getByTestId('diagram-frame-cells');
    const add = within(capsule).getByTestId('diagram-frame-add');
    expect(cells).not.toContainElement(add);
    expect(capsule.lastElementChild).toBe(add);
    expect(within(capsule).getByTestId('diagram-frame-play')).toBeInTheDocument();
    for (let i = 0; i < 5; i++) fireEvent.click(screen.getByTestId('diagram-frame-add'));
    expect(within(screen.getByTestId('diagram-frames')).queryByTestId('diagram-frame-add')).not.toBeInTheDocument();
  });

  /** @edge-case a narrow phone or a big system font: dots and the amber active pill, then a round Valmis. */
  it('the capsule turns to dots when the numbers do not fit, and Valmis to a round tick when the dots do not', () => {
    barWidths({ room: 186, numbers: 189, dots: 140 });
    const { unmount } = renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
    expect(screen.getByTestId('diagram-bar')).toHaveAttribute('data-capsule', 'dots');
    expect(screen.getByTestId('diagram-frames')).toHaveAttribute('data-compact', 'true');
    // The active phase still says its number and is pressed; the inactive ones are dots with names.
    fireEvent.click(screen.getByTestId('diagram-frame-add'));
    expect(screen.getByTestId('diagram-frame-2')).toHaveTextContent('2');
    expect(screen.getByTestId('diagram-frame-2')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('diagram-frame-1')).toHaveTextContent('');
    expect(screen.getByTestId('diagram-frame-1')).toHaveAccessibleName();
    expect(screen.getByTestId('diagram-fullscreen-done')).toHaveTextContent('Done');
    unmount();
    jest.restoreAllMocks();
    barWidths({ room: 100, numbers: 189, dots: 140 });
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
    expect(screen.getByTestId('diagram-bar')).toHaveAttribute('data-capsule', 'tight');
    const done = screen.getByTestId('diagram-fullscreen-done');
    expect(done).toHaveTextContent('');
    expect(done).toHaveAccessibleName('Done');
  });

  /** @critical a long press on Valitse turns "select several" on and off; a short tap is a plain pick. */
  it('a long press on Valitse: "Several · N", filled, pressed; the sheet edge counts; tap the tile or × to leave', () => {
    jest.useFakeTimers();
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
    const tile = () => screen.getByTestId('diagram-tool-select');
    // A short tap: no select several.
    fireEvent.pointerDown(tile(), { pointerId: 1, clientX: 10, clientY: 10 });
    act(() => {
      jest.advanceTimersByTime(LONG_PRESS_MS - 100);
    });
    fireEvent.pointerUp(tile(), { pointerId: 1 });
    fireEvent.click(tile());
    expect(tile()).toHaveTextContent('Select');
    expect(tile()).not.toHaveAttribute('data-filled');
    // A long press that moves away is no long press either.
    fireEvent.pointerDown(tile(), { pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(tile(), { pointerId: 1, clientX: 40, clientY: 10 });
    act(() => {
      jest.advanceTimersByTime(LONG_PRESS_MS + 50);
    });
    expect(tile()).toHaveTextContent('Select');
    // A long press.
    fireEvent.pointerDown(tile(), { pointerId: 1, clientX: 10, clientY: 10 });
    act(() => {
      jest.advanceTimersByTime(LONG_PRESS_MS);
    });
    fireEvent.pointerUp(tile(), { pointerId: 1 });
    // The click after the finger lifts does not turn it straight off again.
    fireEvent.click(tile());
    expect(tile()).toHaveTextContent('Several · 0');
    expect(tile()).toHaveAttribute('data-filled', 'true');
    expect(tile()).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('drill-diagram-hint')).toHaveTextContent('Tap items to add them to the selection.');
    // Taps add items; the count follows.
    tapBoard(50, 25);
    tapBoard(100, 50);
    // Owner r16: the count is a chip in the one title row; no hint line under it.
    const head = () => screen.getByTestId('diagram-selection-head');
    expect(within(head()).getByTestId('diagram-multi-count')).toHaveTextContent('2 selected');
    expect(screen.queryByTestId('diagram-selection-hint')).not.toBeInTheDocument();
    // One way out: no "Stop", no second bar; × ends select several and clears the selection.
    expect(screen.queryByTestId('diagram-multi-exit')).not.toBeInTheDocument();
    expect(screen.queryByTestId('diagram-multi-bar')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('diagram-done')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('diagram-done'));
    expect(screen.queryByTestId('diagram-selection')).not.toBeInTheDocument();
    expect(tile()).toHaveTextContent('Select');
    expect(tile()).not.toHaveAttribute('data-filled');
    // On again, and off by a tap on the tile.
    fromActions('diagram-multi');
    expect(tile()).toHaveTextContent('Several · 0');
    fireEvent.click(tile());
    expect(tile()).toHaveTextContent('Select');
    expect(tile()).toHaveAttribute('aria-pressed', 'true');
    expect(tile()).not.toHaveAttribute('data-filled');
  });

  /** @critical a long press on an item starts select several with it; a press that moves is still a drag. */
  it('a long press on an item on the field starts select several with that item; a moving press drags', () => {
    jest.useFakeTimers();
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={onChange} />);
    const el = surface();
    // a1 at (10, 10) = (50, 25) px.
    fireEvent.pointerDown(el, { ...onScreen(el, 50, 25), pointerId: 1 });
    act(() => {
      jest.advanceTimersByTime(LONG_PRESS_MS);
    });
    fireEvent.pointerUp(el, { ...onScreen(el, 50, 25), pointerId: 1 });
    // Owner r16: select several keeps its "N selected" chip from the first item (no hint line).
    expect(screen.getByTestId('diagram-multi-count')).toHaveTextContent('1 selected');
    // b1 at (20, 20) = (100, 50) px: a tap adds it; a1 is not moved by the press.
    tapBoard(100, 50);
    expect(screen.getByTestId('diagram-multi-count')).toHaveTextContent('2 selected');
    expect(onChange).not.toHaveBeenCalled();
    // Escape ends select several and lets go of the items; the full screen stays.
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(screen.getByTestId('drill-diagram-hint')).not.toHaveTextContent('Tap items to add them');
    expect(screen.queryByTestId('diagram-selection')).not.toBeInTheDocument();
    expect(screen.getByTestId('diagram-tool-select')).toHaveTextContent('Select');
    expect(screen.getByTestId('diagram-fullscreen')).toBeInTheDocument();
    // A press that moves before the long press is a drag: a1 moves, no select several.
    const sheet = el;
    fireEvent.pointerDown(sheet, { ...onScreen(sheet, 50, 25), pointerId: 1 });
    fireEvent.pointerMove(sheet, { ...onScreen(sheet, 80, 40), pointerId: 1 });
    act(() => {
      jest.advanceTimersByTime(LONG_PRESS_MS + 50);
    });
    fireEvent.pointerMove(sheet, { ...onScreen(sheet, 100, 75), pointerId: 1 });
    fireEvent.pointerUp(sheet, { ...onScreen(sheet, 100, 75), pointerId: 1 });
    expect(screen.queryByTestId('diagram-multi-bar')).not.toBeInTheDocument();
    expect(lastDiagram(onChange).players[0]).toMatchObject({ id: 'a1', x: 20, y: 30 });
  });

  it('the phone\'s back leaves select several first, then closes the full screen', () => {
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
    fromActions('diagram-multi');
    expect(screen.getByTestId('diagram-tool-select')).toHaveTextContent('Several · 0');
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.getByTestId('diagram-fullscreen')).toBeInTheDocument();
    expect(screen.getByTestId('diagram-tool-select')).toHaveTextContent('Select');
  });

  /** @critical Turn 90° and Mirror on a selection: one undo step each. */
  it('Turn 90° and Mirror move the selected items around their middle; undo takes each back', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={onChange} />);
    fromActions('diagram-multi');
    tapBoard(50, 25);
    tapBoard(100, 50);
    const group = screen.getByTestId('diagram-transform');
    expect(group).toHaveAttribute('role', 'group');
    expect(group).toHaveAccessibleName('Turn and mirror');
    // Owner r15: "90°" on the chip, its full name for the screen reader.
    expect(within(group).getByTestId('diagram-turn90')).toHaveTextContent('90°');
    expect(within(group).getByTestId('diagram-turn90')).toHaveAccessibleName('Turn 90°');
    fireEvent.click(screen.getByTestId('diagram-mirror'));
    // A grid shown as it is. a1's pass (10, 10) -> (30, 10) goes along, so the box is x 10..30:
    // Mirror flips left and right around x = 20.
    expect(lastDiagram(onChange).players.map((p) => [p.x, p.y])).toEqual([
      [30, 10],
      [20, 20],
    ]);
    expect(lastDiagram(onChange).arrows[0]).toMatchObject({ from: [30, 10], to: [10, 10] });
    fireEvent.click(screen.getByTestId('diagram-turn90'));
    const turned = lastDiagram(onChange).players.map((p) => [p.x, p.y]);
    expect(turned).not.toEqual([
      [30, 10],
      [20, 20],
    ]);
    fireEvent.click(screen.getByTestId('diagram-undo'));
    expect(lastDiagram(onChange).players.map((p) => [p.x, p.y])).toEqual([
      [30, 10],
      [20, 20],
    ]);
    fireEvent.click(screen.getByTestId('diagram-undo'));
    expect(lastDiagram(onChange).players.map((p) => [p.x, p.y])).toEqual([
      [10, 10],
      [20, 20],
    ]);
  });

  it('a half pitch is shown turned: Mirror flips what the coach sees left-right (the board\'s up-down)', () => {
    const onChange = jest.fn();
    const half: DrillDiagram = { ...drill().diagram!, area: 'half', zones: [], arrows: [], objects: [] };
    renderEditor(<DrillDiagramEditor value={half} onChange={onChange} />);
    expect(screen.getByTestId('drill-diagram-box')).toHaveAttribute('data-turned', 'true');
    fromActions('diagram-multi');
    tapBoard(50, 25);
    tapBoard(100, 50);
    fireEvent.click(screen.getByTestId('diagram-mirror'));
    expect(lastDiagram(onChange).players.map((p) => [p.x, p.y])).toEqual([
      [10, 20],
      [20, 10],
    ]);
  });

  /** Owner r6d follow-up: the selected player's arrow is lightly marked and turns with it. */
  it('a selected player\'s arrow is marked as going along, and turns with the player', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={onChange} />);
    expect(screen.queryAllByTestId('diagram-linked')).toHaveLength(0);
    // a1 at (10, 10) = (50, 25) px; its pass starts on it.
    tapBoard(50, 25);
    expect(screen.getByTestId('diagram-selection')).toBeInTheDocument();
    expect(screen.getAllByTestId('diagram-linked')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('diagram-turn90'));
    const d = lastDiagram(onChange);
    expect(d.arrows[0].from).toEqual([d.players[0].x, d.players[0].y]);
    expect(d.arrows[0].to).not.toEqual([30, 10]);
    fireEvent.click(screen.getByTestId('diagram-done'));
    expect(screen.queryAllByTestId('diagram-linked')).toHaveLength(0);
  });

  /** @edge-case too long to turn on the pitch: refused with a short note, nothing changes. */
  it('a turn that cannot fit on the pitch is refused with a note that goes away', () => {
    jest.useFakeTimers();
    const onChange = jest.fn();
    const long: DrillDiagram = {
      ...drill().diagram!,
      area: 'full',
      players: [
        { id: 'a1', x: 34, y: 0, side: 'A' },
        { id: 'b1', x: 34, y: 100, side: 'B' },
      ],
      objects: [],
      arrows: [],
      zones: [],
    };
    renderEditor(<DrillDiagramEditor value={long} onChange={onChange} />);
    fromActions('diagram-multi');
    tapBoard(170, 0);
    tapBoard(170, 250);
    expect(screen.getByTestId('diagram-multi-count')).toHaveTextContent('2 selected');
    fireEvent.click(screen.getByTestId('diagram-turn90'));
    // Owner r16: a short toast over the board, read out (role status), not a line in the panel.
    expect(screen.getByTestId('diagram-toast')).toHaveTextContent('Turned, it would not fit on the field.');
    expect(screen.getByTestId('diagram-toast')).toHaveAttribute('role', 'status');
    expect(screen.getByTestId('diagram-selection')).not.toContainElement(screen.getByTestId('diagram-toast'));
    expect(onChange).not.toHaveBeenCalled();
    act(() => {
      jest.advanceTimersByTime(3500);
    });
    expect(screen.queryByTestId('diagram-toast')).not.toBeInTheDocument();
  });
});

/**
 * Smart guides (owner 2026-12-13): a dragged item lines up with the others and the area's middle,
 * the "Kiinnitys" row chooses guides / grid / off, kept on this device.
 */
describe('DrillDiagramEditor: smart guides and "Kiinnitys"', () => {
  const twoPlayers = (): DrillDiagram => ({
    ...drill().diagram!,
    area: 'grid',
    players: [
      { id: 'a', x: 20, y: 30, side: 'A' },
      { id: 'b', x: 50, y: 70, side: 'B' },
    ],
    arrows: [],
    objects: [],
    zones: [],
    texts: [],
  });
  const press = (from: [number, number], to: [number, number]) => {
    const el = surface();
    fireEvent.pointerDown(el, { ...onScreen(el, from[0], from[1]), pointerId: 1 });
    fireEvent.pointerMove(el, { ...onScreen(el, (from[0] + to[0]) / 2, (from[1] + to[1]) / 2), pointerId: 1 });
    fireEvent.pointerMove(el, { ...onScreen(el, to[0], to[1]), pointerId: 1 });
    return () => fireEvent.pointerUp(el, { ...onScreen(el, to[0], to[1]), pointerId: 1 });
  };
  const lastPlayers = (onChange: jest.Mock) => (onChange.mock.calls[onChange.mock.calls.length - 1][0] as DrillDiagram).players;

  /** @critical */
  it('a player dragged near another one\'s centre line shows the guide, lines up on it, and the guide goes on release', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={twoPlayers()} onChange={onChange} />);
    // Player a at 100, 75 px (20, 30); b's x (50) is 250 px. Dragged to 252 px: within 6 px.
    const lift = press([100, 75], [252, 150]);
    expect(screen.getByTestId('diagram-guide-x')).toBeInTheDocument();
    expect(screen.queryByTestId('diagram-guide-y')).not.toBeInTheDocument();
    lift();
    expect(screen.queryByTestId('diagram-guides')).not.toBeInTheDocument();
    expect(lastPlayers(onChange)[0].x).toBe(50);
    // Nothing of the guides is stored.
    expect(JSON.stringify(onChange.mock.calls[onChange.mock.calls.length - 1][0])).not.toMatch(/guide|align/);
  });

  it('further than the snap distance: no guide, the player stays where the finger is', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={twoPlayers()} onChange={onChange} />);
    const lift = press([100, 75], [262, 150]);
    expect(screen.queryByTestId('diagram-guides')).not.toBeInTheDocument();
    lift();
    expect(lastPlayers(onChange)[0].x).toBeCloseTo((262 / 340) * 68, 1);
  });

  it('the area\'s middle is a guide too (a landmark)', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={twoPlayers()} onChange={onChange} />);
    // The grid square's middle across: 170 px (34).
    const lift = press([100, 75], [172, 150]);
    expect(screen.getByTestId('diagram-guide-x')).toBeInTheDocument();
    lift();
    expect(lastPlayers(onChange)[0].x).toBe(34);
  });

  /** @critical */
  it('"Pois" turns the guides and the pull off, "Ruudukko" snaps to the grid without guides; the choice is kept on this device', () => {
    const onChange = jest.fn();
    const view = renderEditor(<DrillDiagramEditor value={twoPlayers()} onChange={onChange} />);
    fromActions('diagram-snap-off');
    expect(window.localStorage.getItem(SNAP_MODE_KEY)).toBe('off');
    let lift = press([100, 75], [252, 150]);
    expect(screen.queryByTestId('diagram-guides')).not.toBeInTheDocument();
    lift();
    expect(lastPlayers(onChange)[0].x).toBeCloseTo((252 / 340) * 68, 1);
    view.unmount();

    // A new editor opens with the kept choice.
    renderEditor(<DrillDiagramEditor value={twoPlayers()} onChange={onChange} />);
    fireEvent.click(screen.getByTestId('diagram-actions-open'));
    expect(screen.getByTestId('diagram-snap-off')).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByTestId('diagram-snap-grid'));
    expect(window.localStorage.getItem(SNAP_MODE_KEY)).toBe('grid');
    lift = press([100, 75], [252, 150]);
    expect(screen.queryByTestId('diagram-guides')).not.toBeInTheDocument();
    expect(screen.getByTestId('diagram-grid')).toBeInTheDocument();
    lift();
  });

  /** @critical Owner r13: an area's side handle - the edge snaps to another area's edge; its size shows in metres. */
  it('an area resized by its edge: eight small handles, the edge snaps flush to the next area, the size in metres while dragging', () => {
    const onChange = jest.fn();
    const areas: DrillDiagram = {
      ...twoPlayers(),
      players: [],
      zones: [
        { kind: 'rect', x: 10, y: 10, w: 20, h: 20 },
        { kind: 'rect', x: 40, y: 50, w: 20, h: 20 },
      ],
    };
    renderEditor(<DrillDiagramEditor value={areas} onChange={onChange} />);
    const el = surface();
    // Select the first area by its edge (px 50..150 across, 25..75 down on the 340 x 250 px test board).
    fireEvent.pointerDown(el, { ...onScreen(el, 100, 75), pointerId: 1 });
    fireEvent.pointerUp(el, { ...onScreen(el, 100, 75), pointerId: 1 });
    expect(screen.getAllByTestId('diagram-handle-resize')).toHaveLength(8);
    // Its right edge's middle (150, 50) to 197: within 6 px of the other area's left edge (200).
    const lift = press([150, 50], [197, 50]);
    expect(screen.getByTestId('diagram-guide-x')).toBeInTheDocument();
    expect(screen.getAllByTestId('diagram-handle-resize')).toHaveLength(8);
    // Ruutu is 20 x 20 m: 30 x 20 units = 8.8 x 4 m, shown as 9 x 4 m.
    expect(screen.getByTestId('diagram-zone-size')).toHaveTextContent('9 × 4 m');
    lift();
    expect(screen.queryByTestId('diagram-zone-size')).not.toBeInTheDocument();
    expect(screen.queryByTestId('diagram-guides')).not.toBeInTheDocument();
    const zones = (onChange.mock.calls[onChange.mock.calls.length - 1][0] as DrillDiagram).zones;
    // The left edge stayed at 10; the right one is flush at 40.
    expect(zones[0]).toEqual({ kind: 'rect', x: 10, y: 10, w: 30, h: 20 });
  });

  /** @critical Owner r14: equal spacing - the gap to a neighbour matches the row's gap, both gaps marked. */
  it('equal spacing: a dragged item snaps to the row\'s gap with orange markers on both gaps, gone on release', () => {
    const onChange = jest.fn();
    const row: DrillDiagram = {
      ...twoPlayers(),
      players: [{ id: 'a', x: 50, y: 20, side: 'A' }],
      objects: [
        { type: 'cone', x: 10, y: 50 },
        { type: 'cone', x: 20, y: 50 },
      ],
    };
    renderEditor(<DrillDiagramEditor value={row} onChange={onChange} />);
    // The player at (250, 50) px dragged to 153 px across (30.6), 126 px down (50.4): the 10 gap puts it at 30.
    const lift = press([250, 50], [153, 126]);
    expect(screen.getAllByTestId('diagram-spacing')).toHaveLength(2);
    lift();
    expect(screen.queryByTestId('diagram-spacing')).not.toBeInTheDocument();
    expect(lastPlayers(onChange)[0].x).toBe(30);
  });

  it('reading the kept choice: guides when nothing (or something unknown) is kept; the old grid switch was never kept', () => {
    expect(readSnapMode()).toBe('guides');
    window.localStorage.setItem(SNAP_MODE_KEY, 'grid');
    expect(readSnapMode()).toBe('grid');
    window.localStorage.setItem(SNAP_MODE_KEY, 'sideways');
    expect(readSnapMode()).toBe('guides');
  });
});

/** "Koko ja viivat" (owner-approved r10, 2026-12-13): one chip, one popover for the marks' size and the pitch's lines. */
describe('DrillDiagramEditor: "Koko ja viivat"', () => {
  const openLook = () => {
    if (screen.queryByTestId('diagram-sheet-expand')) fireEvent.click(screen.getByTestId('diagram-sheet-expand'));
    fireEvent.click(screen.getByTestId('diagram-size-open'));
    return screen.getByRole('menu', { name: 'Size and lines' });
  };

  /** @critical */
  it('the lines tiles set the whole drill\'s style (one undo step), with the note; back, Escape and an outside tap close it', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={{ ...drill().diagram!, area: 'quarter' }} onChange={onChange} />);
    let menu = openLook();
    expect(within(menu).getByRole('group', { name: 'Pitch lines' })).toBeInTheDocument();
    expect(within(menu).getAllByRole('menuitemradio').map((b) => b.getAttribute('data-testid'))).toEqual([
      'diagram-size-0.5',
      'diagram-size-0.75',
      'diagram-size-1',
      'diagram-size-1.25',
      'diagram-lines-all',
      'diagram-lines-bounds',
      'diagram-lines-faint',
    ]);
    expect(screen.getByTestId('diagram-lines-all')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('diagram-lines-note')).toHaveTextContent('Applies to the whole drill, the share picture and the PDF too.');
    // Each tile has its tiny picture in its own style.
    expect(within(screen.getByTestId('diagram-lines-preview-bounds')).getByTestId('drill-diagram-thumb')).toHaveAttribute('data-area', 'quarter');
    fireEvent.click(screen.getByTestId('diagram-lines-bounds'));
    expect(lastDiagram(onChange)?.lines).toBe('bounds');
    expect(screen.getByTestId('diagram-lines-bounds')).toHaveAttribute('aria-checked', 'true');
    // Escape closes it.
    act(() => {
      fireEvent.keyDown(screen.getByTestId('diagram-lines-bounds'), { key: 'Escape' });
    });
    expect(screen.queryByTestId('diagram-size')).not.toBeInTheDocument();
    expect(screen.getByTestId('diagram-fullscreen')).toBeInTheDocument();
    // Undo puts the lines back (one step).
    fireEvent.click(screen.getByTestId('diagram-undo'));
    expect(lastDiagram(onChange) === null || !('lines' in (lastDiagram(onChange) ?? {}))).toBe(true);
    // An outside tap closes it.
    menu = openLook();
    fireEvent.click(screen.getByTestId('diagram-size-backdrop'));
    expect(screen.queryByTestId('diagram-size')).not.toBeInTheDocument();
    // The phone's back closes it, the editor stays.
    openLook();
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.queryByTestId('diagram-size')).not.toBeInTheDocument();
    expect(screen.getByTestId('diagram-fullscreen')).toBeInTheDocument();
  });

  it('on Ruutu the tiles are greyed with the reason; the drill keeps its choice for when it is a pitch again', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={{ ...drill().diagram!, area: 'grid', lines: 'faint' }} onChange={onChange} />);
    openLook();
    for (const k of ['all', 'bounds', 'faint']) expect(screen.getByTestId(`diagram-lines-${k}`)).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByTestId('diagram-lines-faint')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('diagram-lines-note')).toHaveTextContent('The grid square only has an edge line');
    const calls = onChange.mock.calls.length;
    fireEvent.click(screen.getByTestId('diagram-lines-bounds'));
    expect(onChange.mock.calls.length).toBe(calls);
    fireEvent.click(screen.getByTestId('diagram-size-backdrop'));
    fromActions('diagram-area-quarter');
    expect(lastDiagram(onChange)?.lines).toBe('faint');
  });

  it('the chip is one: "Size and lines" (no size value), next to the layouts and "..."', () => {
    renderEditor(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
    if (screen.queryByTestId('diagram-sheet-expand')) fireEvent.click(screen.getByTestId('diagram-sheet-expand'));
    const row = screen.getByTestId('diagram-sheet-row-chips');
    expect(Array.from(row.querySelectorAll(':scope > button')).map((b) => b.getAttribute('data-testid'))).toEqual([
      'diagram-size-open',
      'diagram-sheet-layouts',
      'diagram-sheet-actions',
    ]);
    expect(screen.getByTestId('diagram-size-open')).toHaveTextContent(/^Size and lines$/);
  });
});

/**
 * Owner r11 "nuoli pelaajasta": with Syöttö / Kuljetus / Juoksu on, a drag that starts on a player
 * or the ball draws the arrow from it, the pen its line. Owner 2026-12-30: a tap selects it (the orange
 * ring), and the selected one is moved by a drag, until a tap on the empty field lets go of it.
 */
describe('DrillDiagramEditor: an arrow from a player', () => {
  // Board pixels on the 340 x 250 test board: x * 5, y * 2.5.
  const pitch = (): DrillDiagram => ({
    v: 2,
    area: 'half',
    players: [{ id: 'p1', x: 34, y: 40, side: 'A' }],
    objects: [{ id: 'b1', type: 'ball', x: 14, y: 70 }],
    arrows: [],
    zones: [],
    texts: [],
  });

  /** @critical */
  it.each(['pass', 'drib', 'run'] as const)('%s: a drag from the player draws the arrow from it; the player stays', (tool) => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={pitch()} onChange={onChange} />);
    pickTool(tool);
    expect(screen.getByTestId('drill-diagram-hint')).toHaveTextContent('Drag from a player or the ball');
    dragBoard([170, 100], [200, 130], [260, 180]);
    const d = lastDiagram(onChange);
    expect(d.arrows).toHaveLength(1);
    expect(d.arrows[0]).toMatchObject({ kind: tool, from: [34, 40] });
    expect(d.arrows[0].to[0]).toBeCloseTo(52, 0);
    expect(d.players[0]).toMatchObject({ x: 34, y: 40 });
  });

  it('a drag from the ball starts on the ball; one from a cone still moves the cone', () => {
    const onChange = jest.fn();
    const withCone = { ...pitch(), objects: [...pitch().objects, { id: 'c1', type: 'cone' as const, x: 54, y: 80 }] };
    renderEditor(<DrillDiagramEditor value={withCone} onChange={onChange} />);
    pickTool('pass');
    dragBoard([70, 175], [120, 160], [170, 150]);
    expect(lastDiagram(onChange).arrows[0]).toMatchObject({ kind: 'pass', from: [14, 70] });
    dragBoard([270, 200], [250, 190], [230, 180]);
    const d = lastDiagram(onChange);
    expect(d.arrows).toHaveLength(1);
    expect(d.objects[1].x).toBeCloseTo(46, 0);
  });

  /** The players' arrows from A to B and A's own move, as the coach does them. @critical */
  it.each(['pass', 'drib', 'run', 'pen'] as const)('%s: draw from the player, tap it, drag it, tap the grass, draw from it again', (tool) => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={pitch()} onChange={onChange} />);
    const lines = (d: DrillDiagram) => (tool === 'pen' ? (d.drawings ?? []) : d.arrows).length;
    pickTool(tool);
    dragBoard([170, 100], [120, 140], [70, 175]);
    expect(lines(lastDiagram(onChange))).toBe(1);
    expect(screen.queryByTestId('diagram-selected')).not.toBeInTheDocument();
    // The tap selects: the ring and the sheet, no start of an arrow.
    tapBoard(172, 102);
    expect(screen.getByTestId('diagram-selected')).toBeInTheDocument();
    expect(screen.getByTestId('diagram-selection')).toBeInTheDocument();
    expect(screen.queryByTestId('diagram-arrow-start')).not.toBeInTheDocument();
    // Ring = this one moves, also twice in a row, and its arrow goes along.
    dragBoard([170, 100], [200, 100], [220, 100]);
    expect(lastDiagram(onChange).players[0].x).toBeCloseTo(44, 0);
    expect(screen.getByTestId('diagram-selected')).toBeInTheDocument();
    dragBoard([220, 100], [240, 100], [260, 100]);
    let d = lastDiagram(onChange);
    expect(d.players[0].x).toBeCloseTo(52, 0);
    expect(lines(d)).toBe(1);
    if (tool !== 'pen') expect(d.arrows[0]).toMatchObject({ from: [d.players[0].x, d.players[0].y], to: [14, 70] });
    // The grass lets go and starts nothing; the tool is still on.
    tapBoard(300, 30);
    expect(screen.queryByTestId('diagram-selected')).not.toBeInTheDocument();
    expect(screen.queryByTestId('diagram-arrow-start')).not.toBeInTheDocument();
    const at = d.players[0];
    dragBoard([260, 100], [280, 60], [300, 30]);
    d = lastDiagram(onChange);
    expect(lines(d)).toBe(2);
    expect(d.players[0]).toMatchObject({ x: at.x, y: at.y });
    expect(screen.queryByTestId('diagram-selected')).not.toBeInTheDocument();
  });

  it('one player selected, a drag from the ball still draws, and the player is let go', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={pitch()} onChange={onChange} />);
    pickTool('pass');
    tapBoard(170, 100);
    dragBoard([70, 175], [120, 140], [170, 100]);
    const d = lastDiagram(onChange);
    expect(d.arrows).toHaveLength(1);
    expect(d.arrows[0]).toMatchObject({ from: [14, 70], to: [34, 40] });
    expect(d.players[0]).toMatchObject({ x: 34, y: 40 });
    expect(screen.queryByTestId('diagram-selected')).not.toBeInTheDocument();
  });

  it('a finger a little beside the player counts as on it: a tap selects it, a drag then moves it; not selected, the arrow starts on its middle', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={pitch()} onChange={onChange} />);
    pickTool('pass');
    // 20 px from the middle: off the disc (16 px), within an arrow's snap (26 px).
    tapBoard(190, 100);
    expect(screen.getByTestId('diagram-selected')).toBeInTheDocument();
    expect(screen.queryByTestId('diagram-arrow-start')).not.toBeInTheDocument();
    dragBoard([190, 100], [220, 100], [240, 100]);
    let d = lastDiagram(onChange);
    expect(d.arrows).toHaveLength(0);
    expect(d.players[0].x).toBeCloseTo(44, 0);
    tapBoard(300, 30);
    dragBoard([240, 100], [270, 60], [300, 40]);
    d = lastDiagram(onChange);
    expect(d.arrows[0].from).toEqual([d.players[0].x, d.players[0].y]);
  });

  it('tapped: from the grass to the player, and nothing is selected', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={pitch()} onChange={onChange} />);
    pickTool('pass');
    tapBoard(280, 60);
    expect(screen.getByTestId('diagram-edge-hint')).toHaveTextContent('Tap where the arrow ends.');
    tapBoard(174, 104);
    expect(lastDiagram(onChange).arrows[0]).toMatchObject({ kind: 'pass', from: [56, 24], to: [34, 40] });
    expect(screen.queryByTestId('diagram-selection')).not.toBeInTheDocument();
  });

  it('two players closer than the finger\'s reach: a tap on the other one ends the arrow there, one nearer the start takes it back', () => {
    const onChange = jest.fn();
    // 14 px apart; a finger reaches 16 px from the middle. The first is locked: a tap starts the arrow on it (ringed).
    const close = { ...pitch(), players: [{ ...pitch().players[0], locked: true as const }, { id: 'p2', x: 36.8, y: 40, side: 'A' as const }] };
    renderEditor(<DrillDiagramEditor value={close} onChange={onChange} />);
    pickTool('pass');
    tapBoard(155, 100);
    expect(screen.getByTestId('diagram-arrow-start-ring')).toHaveAttribute('stroke-dasharray');
    tapBoard(174, 100);
    expect(screen.queryByTestId('diagram-arrow-start')).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    tapBoard(155, 100);
    tapBoard(181, 100);
    expect(lastDiagram(onChange).arrows[0]).toMatchObject({ from: [34, 40], to: [36.8, 40] });
  });

  /** @critical */
  it('an arrow\'s end dragged by its handle catches a player or the ball (a ring shows it) and moves with the player; dragged off it lets go', () => {
    const onChange = jest.fn();
    const loose = { ...pitch(), arrows: [{ kind: 'pass' as const, from: [50, 20] as [number, number], to: [50, 80] as [number, number] }] };
    renderEditor(<DrillDiagramEditor value={loose} onChange={onChange} />);
    const el = surface();
    const press = (type: 'pointerDown' | 'pointerMove' | 'pointerUp', x: number, y: number) => fireEvent[type](el, { ...onScreen(el, x, y), pointerId: 1 });
    const pick = () => {
      pickTool('select');
      tapBoard(250, 130);
    };
    pick();
    press('pointerDown', 250, 200);
    press('pointerMove', 200, 150);
    expect(screen.queryByTestId('diagram-catch-ring')).not.toBeInTheDocument();
    press('pointerMove', 185, 110);
    expect(screen.getByTestId('diagram-catch-ring')).toHaveAttribute('stroke-dasharray');
    press('pointerUp', 185, 110);
    expect(screen.queryByTestId('diagram-catch-ring')).not.toBeInTheDocument();
    expect(lastDiagram(onChange).arrows[0]).toMatchObject({ from: [50, 20], to: [34, 40] });
    // Let go: the next drag from there moves the player, with the arrow's end, one undo step each.
    expect(screen.queryByTestId('diagram-selection')).not.toBeInTheDocument();
    dragBoard([170, 100], [170, 80], [170, 60]);
    let moved = lastDiagram(onChange);
    expect(moved.players[0].y).toBeLessThan(30);
    expect(moved.arrows[0]).toMatchObject({ from: [50, 20], to: [moved.players[0].x, moved.players[0].y] });
    fireEvent.click(screen.getByTestId('diagram-undo'));
    moved = lastDiagram(onChange);
    expect(moved.players[0]).toMatchObject({ x: 34, y: 40 });
    expect(moved.arrows[0].to).toEqual([34, 40]);
    // A tap on the visible part selects it; its other end is not pulled onto the same player.
    tapBoard(210, 75);
    expect(screen.getByTestId('diagram-selection')).toBeInTheDocument();
    press('pointerDown', 250, 50);
    press('pointerMove', 200, 80);
    press('pointerMove', 180, 95);
    expect(screen.queryByTestId('diagram-catch-ring')).not.toBeInTheDocument();
    press('pointerMove', 75, 180);
    expect(screen.getByTestId('diagram-catch-ring')).toBeInTheDocument();
    press('pointerUp', 75, 180);
    expect(lastDiagram(onChange).arrows[0]).toMatchObject({ from: [14, 70], to: [34, 40] });
    // 30 px from the middle is past the reach (26 px on this board): loose, still selected.
    tapBoard(115, 143);
    press('pointerDown', 170, 100);
    press('pointerMove', 200, 100);
    press('pointerUp', 200, 100);
    expect(lastDiagram(onChange).arrows[0].to).toEqual([40, 40]);
    expect(screen.getByTestId('diagram-selection')).toBeInTheDocument();
    // The ball takes the end that is still on it.
    fireEvent.keyDown(el, { key: 'Escape' });
    dragBoard([70, 175], [90, 175], [110, 175]);
    const d = lastDiagram(onChange);
    expect(d.objects[0].x).toBeGreaterThan(20);
    expect(d.arrows[0]).toMatchObject({ from: [d.objects[0].x, d.objects[0].y], to: [40, 40] });
  });

  it('drawing: rings on the start and on the player or ball the end would catch', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={pitch()} onChange={onChange} />);
    pickTool('pass');
    const el = surface();
    const press = (type: 'pointerDown' | 'pointerMove' | 'pointerUp', x: number, y: number) => fireEvent[type](el, { ...onScreen(el, x, y), pointerId: 1 });
    press('pointerDown', 170, 100);
    press('pointerMove', 120, 140);
    expect(screen.getAllByTestId('diagram-catch-ring')).toHaveLength(1);
    press('pointerMove', 78, 170);
    expect(screen.getAllByTestId('diagram-catch-ring')).toHaveLength(2);
    press('pointerUp', 78, 170);
    expect(screen.queryByTestId('diagram-catch-ring')).not.toBeInTheDocument();
    expect(lastDiagram(onChange).arrows[0]).toMatchObject({ from: [34, 40], to: [14, 70] });
  });

  it('a start on the grass is taken back by a tap on it; Escape and device back take a start back and keep the drawing open', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={pitch()} onChange={onChange} />);
    pickTool('run');
    tapBoard(280, 60);
    expect(screen.getByTestId('diagram-arrow-start')).toBeInTheDocument();
    expect(screen.queryByTestId('diagram-arrow-start-ring')).not.toBeInTheDocument();
    tapBoard(285, 64);
    expect(screen.queryByTestId('diagram-arrow-start')).not.toBeInTheDocument();
    for (const leave of [() => fireEvent.keyDown(document, { key: 'Escape' }), () => act(() => void window.dispatchEvent(new PopStateEvent('popstate')))]) {
      tapBoard(280, 60);
      expect(screen.getByTestId('diagram-arrow-start')).toBeInTheDocument();
      leave();
      expect(screen.queryByTestId('diagram-arrow-start')).not.toBeInTheDocument();
      expect(screen.getByTestId('diagram-fullscreen')).toBeInTheDocument();
    }
    expect(onChange).not.toHaveBeenCalled();
  });

  it('the pen draws over a player and the ball (nothing moves); a cone is still moved', () => {
    const onChange = jest.fn();
    const withCone = { ...pitch(), objects: [...pitch().objects, { id: 'c1', type: 'cone' as const, x: 54, y: 80 }] };
    renderEditor(<DrillDiagramEditor value={withCone} onChange={onChange} />);
    pickTool('pen');
    dragBoard([170, 100], [190, 110], [210, 130], [240, 140]);
    dragBoard([70, 175], [90, 165], [110, 150], [130, 150]);
    let d = lastDiagram(onChange);
    expect(d.drawings).toHaveLength(2);
    expect(d.drawings![0].points[0][0]).toBeCloseTo(34, 0);
    expect(d.players[0]).toMatchObject({ x: 34, y: 40 });
    expect(d.objects[0]).toMatchObject({ x: 14, y: 70 });
    dragBoard([270, 200], [250, 190], [230, 180]);
    d = lastDiagram(onChange);
    expect(d.drawings).toHaveLength(2);
    expect(d.objects[1].x).toBeCloseTo(46, 0);
  });

  it.each(['run', 'pen'] as const)('%s: held still first, then moved: the player moves; the grass ends "select several" and the tool draws again', (tool) => {
    jest.useFakeTimers();
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={pitch()} onChange={onChange} />);
    pickTool(tool);
    const el = surface();
    fireEvent.pointerDown(el, { ...onScreen(el, 170, 100), pointerId: 1 });
    act(() => {
      jest.advanceTimersByTime(LONG_PRESS_MS + 50);
    });
    fireEvent.pointerMove(el, { ...onScreen(el, 200, 100), pointerId: 1 });
    fireEvent.pointerMove(el, { ...onScreen(el, 220, 100), pointerId: 1 });
    fireEvent.pointerUp(el, { ...onScreen(el, 220, 100), pointerId: 1 });
    let d = lastDiagram(onChange);
    expect(d.arrows).toHaveLength(0);
    expect(d.drawings ?? []).toHaveLength(0);
    expect(d.players[0].x).toBeCloseTo(44, 0);
    // The ball joins; the grass ends the mode.
    tapBoard(70, 175);
    expect(screen.getByTestId('diagram-multi-count')).toHaveTextContent('2 selected');
    tapBoard(300, 30);
    expect(screen.queryByTestId('diagram-selected')).not.toBeInTheDocument();
    expect(screen.getByTestId('diagram-tool-select')).toHaveTextContent('Select');
    expect(screen.getByTestId('diagram-tool-select')).toHaveAttribute('aria-pressed', 'false');
    dragBoard([220, 100], [240, 60], [280, 40]);
    d = lastDiagram(onChange);
    expect(tool === 'pen' ? d.drawings : d.arrows).toHaveLength(1);
    expect(d.players[0].x).toBeCloseTo(44, 0);
    expect(d.objects[0]).toMatchObject({ x: 14, y: 70 });
    jest.useRealTimers();
  });
});

/** Owner r11 "tekstit leikkaantuvat": with a lot of equipment the names wrap, never cut; the steppers keep their column. */
describe('EquipmentEditor: long names wrap', () => {
  it('own item names grow to more lines (Enter adds no line), fixed types show their whole name; nothing is truncated', async () => {
    const { default: EquipmentEditor } = await import('../EquipmentEditor');
    const onChange = jest.fn();
    const long = 'Pitkänimiset koordinaatiotikkaat ja aitasarja';
    render(
      <EquipmentEditor
        rows={[
          { type: long, quantity: 2 },
          { type: 'kartiota', quantity: 8, kind: 'cone' },
        ]}
        diagram={null}
        onChange={onChange}
      />,
    );
    const rows = screen.getAllByTestId('drill-equipment-row');
    const own = within(rows[0]).getByTestId('drill-equipment-name');
    expect(own.tagName).toBe('TEXTAREA');
    expect(own).toHaveValue(long);
    expect(own).toHaveAttribute('rows', '1');
    expect(own.className.split(' ')).toEqual(expect.arrayContaining(['resize-none', 'min-w-0']));
    fireEvent.change(own, { target: { value: 'liivit\nja pallot' } });
    expect(onChange.mock.calls.at(-1)?.[0][0].type).toBe('liivit ja pallot');
    const enter = fireEvent.keyDown(own, { key: 'Enter' });
    expect(enter).toBe(false);
    // A fixed type: its name as text (wraps), the select over it still changes it.
    const kind = within(rows[1]).getByTestId('drill-equipment-kind');
    expect(kind.className.split(' ')).toEqual(expect.arrayContaining(['opacity-0', 'absolute']));
    expect(kind.parentElement).toHaveTextContent(/\S/);
    // Nothing in a row's name column is cut with an ellipsis.
    for (const r of rows) expect(r.querySelector('.truncate')).toBeNull();
    // The steppers and the unit stay outside the name column (their own fixed width).
    for (const r of rows) {
      expect(within(r).getByTestId('drill-equipment-quantity').closest('[role="group"]')?.className).toContain('flex-none');
      expect(within(r).getByTestId('drill-equipment-unit').className).toContain('flex-none');
    }
  });
});

describe('DrillDiagramEditor: r14 - Lukitse, draw order, metres, new equipment', () => {
  const base = (): DrillDiagram => ({
    ...drill().diagram!,
    area: 'grid',
    players: [{ id: 'a', x: 50, y: 80, side: 'A' }],
    arrows: [],
    objects: [],
    zones: [{ kind: 'rect', x: 10, y: 10, w: 20, h: 20 }],
    texts: [],
  });

  /** @critical */
  it('a locked area: the badge shows in the editor only; a player is placed on it and a drag on it never grabs it', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={base()} onChange={onChange} />);
    // Select the area by its edge (x 10..30 = 50..150 px, y 10..30 = 25..75 px).
    tapBoard(100, 75);
    expect(screen.getByTestId('diagram-lock')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByTestId('diagram-lock'));
    expect(screen.getByTestId('diagram-lock')).toHaveAttribute('aria-pressed', 'true');
    expect(lastDiagram(onChange).zones[0].locked).toBe(true);
    expect(screen.queryAllByTestId('diagram-handle-resize')).toHaveLength(0);
    expect(screen.getByTestId('diagram-lock-badge')).toBeInTheDocument();
    // A drag on its edge with Valitse: the area stays (the drag is a lasso on the grass).
    pickTool('select');
    dragBoard([100, 75], [130, 100], [160, 120]);
    expect(lastDiagram(onChange).zones[0]).toMatchObject({ x: 10, y: 10 });
    // A player put on its edge is placed, the area is not selected.
    pickTool('playerB');
    tapBoard(100, 75);
    expect(lastDiagram(onChange).players).toHaveLength(2);
    expect(lastDiagram(onChange).zones[0]).toMatchObject({ x: 10, y: 10, locked: true });
    // Never in a picture: a still board draws no badge.
    cleanup();
    render(<DrillDiagramBoard diagram={lastDiagram(onChange)} width={340} still />);
    expect(screen.queryByTestId('diagram-lock-badge')).not.toBeInTheDocument();
  });

  it('Tuo eteen / Vie taakse: the selected item to the top or bottom of its layer, one undo step', () => {
    const onChange = jest.fn();
    const two: DrillDiagram = {
      ...base(),
      zones: [],
      players: [
        { id: 'a', x: 20, y: 40, side: 'A' },
        { id: 'b', x: 22, y: 40, side: 'B' },
      ],
    };
    renderEditor(<DrillDiagramEditor value={two} onChange={onChange} />);
    pickTool('select');
    // b is on top: a tap on the pair picks it; send it back. Owner r15: the order is in the selection's
    // "…" menu (seldom needed), not a row of the panel.
    tapBoard(110, 100);
    expect(within(screen.getByTestId('diagram-selection')).queryByTestId('diagram-order-back')).not.toBeInTheDocument();
    const more = screen.getByTestId('diagram-item-more');
    expect(within(screen.getByTestId('diagram-selection-actions')).getByTestId('diagram-item-more')).toBe(more);
    fireEvent.click(more);
    expect(more).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('diagram-item-menu')).toHaveAccessibleName('More for the selection');
    expect(screen.getByTestId('diagram-order-front')).toBeDisabled();
    fireEvent.click(screen.getByTestId('diagram-order-back'));
    expect(lastDiagram(onChange).players.map((p) => p.id)).toEqual(['b', 'a']);
    // The menu closed with the choice; open again, the item is at the back.
    expect(screen.queryByTestId('diagram-item-menu')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('diagram-item-more'));
    expect(screen.getByTestId('diagram-order-back')).toBeDisabled();
    expect(screen.getByTestId('diagram-order-front')).toBeEnabled();
    fireEvent.click(screen.getByTestId('diagram-item-menu-backdrop'));
    fireEvent.click(screen.getByTestId('diagram-undo'));
    expect(lastDiagram(onChange).players.map((p) => p.id)).toEqual(['a', 'b']);
  });

  /** @critical */
  it('an arrow\'s length in metres while it is drawn, beside it and away from the finger; gone on lift', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={{ ...base(), zones: [], players: [] }} onChange={onChange} />);
    pickTool('pass');
    const el = surface();
    // 40 units across Ruutu (20 m for 68 units): 11.8 m, shown as 12 m.
    fireEvent.pointerDown(el, { ...onScreen(el, 50, 125), pointerId: 1 });
    fireEvent.pointerMove(el, { ...onScreen(el, 150, 125), pointerId: 1 });
    fireEvent.pointerMove(el, { ...onScreen(el, 250, 125), pointerId: 1 });
    const label = screen.getByTestId('diagram-measure');
    expect(label).toHaveTextContent('12 m');
    const [lx, ly] = (label.getAttribute('transform') ?? '').match(/-?[\d.]+/g)!.map(Number);
    expect(Math.hypot(lx - 250, ly - 125)).toBeGreaterThan(40);
    fireEvent.pointerUp(el, { ...onScreen(el, 250, 125), pointerId: 1 });
    expect(screen.queryByTestId('diagram-measure')).not.toBeInTheDocument();
    expect(lastDiagram(onChange).arrows).toHaveLength(1);
  });

  /** @critical Owner r14: metres while a new area or line is drawn and while an arrow's end or bend is dragged. */
  it('a new area drawn by dragging shows its size, a new line its length; an arrow\'s end or bend dragged shows its length', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={{ ...base(), zones: [], players: [] }} onChange={onChange} />);
    pickTool('zone_rect');
    const el = surface();
    // Ruutu 20 x 20 m on a 340 x 250 px test board: 102 x 50 px = 6 x 4 m.
    fireEvent.pointerDown(el, { ...onScreen(el, 50, 50), pointerId: 1 });
    fireEvent.pointerMove(el, { ...onScreen(el, 100, 75), pointerId: 1 });
    fireEvent.pointerMove(el, { ...onScreen(el, 152, 100), pointerId: 1 });
    expect(screen.getByTestId('diagram-zone-size')).toHaveTextContent('6 × 4 m');
    fireEvent.pointerUp(el, { ...onScreen(el, 152, 100), pointerId: 1 });
    expect(screen.queryByTestId('diagram-zone-size')).not.toBeInTheDocument();
    expect(lastDiagram(onChange).zones).toHaveLength(1);
    pickTool('zone_line');
    fireEvent.pointerDown(el, { ...onScreen(el, 50, 200), pointerId: 1 });
    fireEvent.pointerMove(el, { ...onScreen(el, 150, 200), pointerId: 1 });
    fireEvent.pointerMove(el, { ...onScreen(el, 220, 200), pointerId: 1 });
    // 170 px of 340: 10 m.
    expect(screen.getByTestId('diagram-measure')).toHaveTextContent('10 m');
    fireEvent.pointerUp(el, { ...onScreen(el, 220, 200), pointerId: 1 });
    expect(screen.queryByTestId('diagram-measure')).not.toBeInTheDocument();
    cleanup();

    const onArrow = jest.fn();
    renderEditor(<DrillDiagramEditor value={{ ...base(), zones: [], players: [], arrows: [{ kind: 'run', from: [10, 50], to: [40, 50] }] }} onChange={onArrow} />);
    pickTool('select');
    tapBoard(125, 125);
    const box = surface();
    for (const kind of ['to', 'bend']) {
      const [hx, by] = (screen.getByTestId(`diagram-handle-${kind}`).getAttribute('transform') ?? '').match(/-?[\d.]+/g)!.map(Number);
      const hy = (by / 340) * 250;
      fireEvent.pointerDown(box, { ...onScreen(box, hx, hy), pointerId: 1 });
      fireEvent.pointerMove(box, { ...onScreen(box, hx + 10, hy + 10), pointerId: 1 });
      fireEvent.pointerMove(box, { ...onScreen(box, hx + 20, hy + 20), pointerId: 1 });
      expect(screen.getByTestId('diagram-measure')).toHaveTextContent(/^\d+(,\d)? m$/);
      fireEvent.pointerUp(box, { ...onScreen(box, hx + 20, hy + 20), pointerId: 1 });
      expect(screen.queryByTestId('diagram-measure')).not.toBeInTheDocument();
    }
  });

  it('the new equipment on the sheet and the pitch: a gate stretched by its cone shows its width in metres', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={{ ...base(), zones: [], players: [] }} onChange={onChange} />);
    for (const k of ['gate', 'rebounder', 'corner_flag']) expect(screen.getByTestId(`diagram-tool-${k}`)).toBeInTheDocument();
    pickTool('gate');
    tapBoard(170, 125);
    expect(lastDiagram(onChange).objects).toEqual([{ type: 'gate', x: 34, y: 50 }]);
    tapBoard(170, 125);
    const handle = screen.getByTestId('diagram-handle-stretch');
    // The board draws Ruutu 340 px square; the test's finger maps through a 340 x 250 box.
    const [hx, by] = (handle.getAttribute('transform') ?? '').match(/-?[\d.]+/g)!.map(Number);
    const hy = (by / 340) * 250;
    const el = surface();
    fireEvent.pointerDown(el, { ...onScreen(el, hx, hy), pointerId: 1 });
    fireEvent.pointerMove(el, { ...onScreen(el, hx + 20, hy), pointerId: 1 });
    fireEvent.pointerMove(el, { ...onScreen(el, 220, hy), pointerId: 1 });
    expect(screen.getByTestId('diagram-measure')).toHaveTextContent(/m$/);
    fireEvent.pointerUp(el, { ...onScreen(el, 220, hy), pointerId: 1 });
    // From the middle (170 px) to 220 px is 10 units: 20 units wide.
    expect(lastDiagram(onChange).objects[0].w).toBeCloseTo(20, 0);
    expect(screen.queryByTestId('diagram-measure')).not.toBeInTheDocument();
  });
});

describe('DrillDiagramEditor: Ruutu\'s size (owner r14 item 6)', () => {
  const grid = (): DrillDiagram => ({ ...drill().diagram!, area: 'grid', players: [{ id: 'a', x: 34, y: 50, side: 'A' }], arrows: [], objects: [], zones: [], texts: [] });

  /** @critical */
  it('in the "..." menu only for Ruutu: a ready size reshapes the board, saved; "Oma koko" sets any size within bounds', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={grid()} onChange={onChange} />);
    fireEvent.click(screen.getByTestId('diagram-actions-open'));
    const menu = screen.getByTestId('diagram-actions-menu');
    expect(within(menu).getByTestId('diagram-grid-size-value')).toHaveTextContent('20 × 20 m');
    expect(within(menu).getByTestId('diagram-grid-size-20x20')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('drill-diagram-box')).not.toHaveAttribute('data-turned', 'true');
    fireEvent.click(within(menu).getByTestId('diagram-grid-size-30x20'));
    expect(lastDiagram(onChange).gridSize).toEqual({ w: 30, h: 20 });
    expect(lastDiagram(onChange).players[0]).toMatchObject({ x: 34, y: 50 });
    // 30 x 20 is wider than long: shown turned, as the half pitch.
    expect(screen.getByTestId('drill-diagram-box')).toHaveAttribute('data-turned', 'true');
    expect(within(screen.getByTestId('diagram-actions-menu')).getByTestId('diagram-grid-size-value')).toHaveTextContent('30 × 20 m');
    // Oma koko: typed sides, clamped to 5..60, set on Enter / leaving the field.
    fireEvent.click(within(screen.getByTestId('diagram-actions-menu')).getByTestId('diagram-grid-size-custom'));
    const w = screen.getByTestId('diagram-grid-size-w');
    const h = screen.getByTestId('diagram-grid-size-h');
    fireEvent.change(w, { target: { value: '12' } });
    fireEvent.keyDown(w, { key: 'Enter' });
    expect(lastDiagram(onChange).gridSize).toEqual({ w: 12, h: 20 });
    fireEvent.change(h, { target: { value: '400' } });
    fireEvent.blur(h);
    expect(lastDiagram(onChange).gridSize).toEqual({ w: 12, h: 60 });
    expect(h).toHaveValue(60);
    // Empty: nothing changes, the field shows the size again.
    fireEvent.change(w, { target: { value: '' } });
    fireEvent.blur(w);
    expect(w).toHaveValue(12);
    // Back to 20 x 20: the key is gone (as a drill saved before).
    fireEvent.click(within(screen.getByTestId('diagram-actions-menu')).getByTestId('diagram-grid-size-20x20'));
    expect('gridSize' in lastDiagram(onChange)).toBe(false);
  });

  it('not shown for a pitch; the area label in metres uses the size', () => {
    const onChange = jest.fn();
    const areas: DrillDiagram = { ...grid(), players: [], gridSize: { w: 40, h: 40 }, zones: [{ kind: 'rect', x: 10, y: 10, w: 20, h: 20 }] };
    renderEditor(<DrillDiagramEditor value={areas} onChange={onChange} />);
    tapBoard(100, 75);
    const el = surface();
    fireEvent.pointerDown(el, { ...onScreen(el, 150, 50), pointerId: 1 });
    fireEvent.pointerMove(el, { ...onScreen(el, 160, 50), pointerId: 1 });
    fireEvent.pointerMove(el, { ...onScreen(el, 170, 50), pointerId: 1 });
    // 24 x 20 units of a 40 x 40 m square: 14 x 8 m.
    expect(screen.getByTestId('diagram-zone-size')).toHaveTextContent('14 × 8 m');
    fireEvent.pointerUp(el, { ...onScreen(el, 170, 50), pointerId: 1 });
    cleanup();
    renderEditor(<DrillDiagramEditor value={{ ...grid(), area: 'half' }} onChange={jest.fn()} />);
    fireEvent.click(screen.getByTestId('diagram-actions-open'));
    expect(screen.queryByTestId('diagram-grid-size')).not.toBeInTheDocument();
  });
});

describe('DrillDiagramEditor: the futsal court size (owner r20)', () => {
  const futsal = (area: DrillDiagram['area']): DrillDiagram => ({ ...drill().diagram!, area, court: 'futsal', players: [{ id: 'a', x: 34, y: 50, side: 'A' }], arrows: [], objects: [], zones: [], texts: [] });

  /** @critical */
  it('in the "..." menu on the futsal court: the ready sizes length x width, the small hall named, "Oma koko" within the rules', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={futsal('full')} gameType="futsal" onChange={onChange} />);
    fireEvent.click(screen.getByTestId('diagram-actions-open'));
    const menu = () => screen.getByTestId('diagram-actions-menu');
    expect(within(menu()).getByTestId('diagram-court-size-value')).toHaveTextContent('38 × 25 m');
    expect(within(menu()).getByTestId('diagram-court-size-25x38')).toHaveAttribute('aria-checked', 'true');
    expect(within(menu()).getByTestId('diagram-court-size-20x40')).toHaveTextContent('40 × 20');
    expect(within(menu()).getByTestId('diagram-court-size-15x30')).toHaveTextContent('small hall');
    fireEvent.click(within(menu()).getByTestId('diagram-court-size-20x40'));
    expect(lastDiagram(onChange).courtSize).toEqual({ w: 20, h: 40 });
    expect(lastDiagram(onChange).players[0]).toMatchObject({ x: 34, y: 50 });
    // Oma koko: length 25..42 m, width 16..25 m.
    fireEvent.click(within(menu()).getByTestId('diagram-court-size-custom'));
    const w = screen.getByTestId('diagram-court-size-w');
    const h = screen.getByTestId('diagram-court-size-h');
    fireEvent.change(w, { target: { value: '10' } });
    fireEvent.keyDown(w, { key: 'Enter' });
    expect(lastDiagram(onChange).courtSize).toEqual({ w: 16, h: 40 });
    fireEvent.change(h, { target: { value: '33' } });
    fireEvent.blur(h);
    expect(lastDiagram(onChange).courtSize).toEqual({ w: 16, h: 33 });
    // Back to the default: the key is gone.
    fireEvent.click(within(menu()).getByTestId('diagram-court-size-25x38'));
    expect('courtSize' in lastDiagram(onChange)).toBe(false);
    // No Ruutu size here.
    expect(within(menu()).queryByTestId('diagram-grid-size')).not.toBeInTheDocument();
  });

  it('on the half court too; not on futsal Ruutu nor on a football pitch', () => {
    renderEditor(<DrillDiagramEditor value={futsal('half')} gameType="futsal" onChange={jest.fn()} />);
    fireEvent.click(screen.getByTestId('diagram-actions-open'));
    expect(screen.getByTestId('diagram-court-size')).toBeInTheDocument();
    cleanup();
    renderEditor(<DrillDiagramEditor value={futsal('grid')} gameType="futsal" onChange={jest.fn()} />);
    fireEvent.click(screen.getByTestId('diagram-actions-open'));
    expect(screen.queryByTestId('diagram-court-size')).not.toBeInTheDocument();
    expect(screen.getByTestId('diagram-grid-size')).toBeInTheDocument();
    cleanup();
    renderEditor(<DrillDiagramEditor value={{ ...futsal('full'), court: undefined }} onChange={jest.fn()} />);
    fireEvent.click(screen.getByTestId('diagram-actions-open'));
    expect(screen.queryByTestId('diagram-court-size')).not.toBeInTheDocument();
  });
});

/** Owner-approved r15 (2026-12-14): one model for every bottom panel. */
describe('DrillDiagramEditor: r15 panels', () => {
  const base = (): DrillDiagram => ({
    ...drill().diagram!,
    area: 'grid',
    players: [],
    arrows: [],
    objects: [{ type: 'cone', x: 20, y: 20, color: 'yellow' }],
    zones: [],
    texts: [],
  });

  /** @critical decision 7: the selection keeps 12 px from the panel, never pushed under the top bar. */
  it('selectionLift: clears the panel by 12 px; never takes the top under the bar; a tall one tops out under the bar', () => {
    // Bar at 60, panel top at 500.
    expect(selectionLift({ top: 200, bottom: 400 }, 60, 500)).toBe(0);
    expect(selectionLift({ top: 200, bottom: 488 }, 60, 500)).toBe(0);
    expect(selectionLift({ top: 200, bottom: 520 }, 60, 500)).toBe(32);
    // Only as far as the top stays 12 px under the bar.
    expect(selectionLift({ top: 100, bottom: 560 }, 60, 500)).toBe(28);
    // Taller than the room between them: its top just under the bar (+12).
    expect(selectionLift({ top: 150, bottom: 700 }, 60, 500)).toBe(78);
    // Already under the bar (zoomed in): it never slides down or further up.
    expect(selectionLift({ top: 40, bottom: 600 }, 60, 500)).toBe(0);
  });

  /** Spec section 8: menus 16 px from the screen's sides, 8 px from their button, never over it. */
  it('menuPlace: 16 px in from the side, 8 px above (or below) the button, never wider than the screen less 32', () => {
    const up = menuPlace({ top: 700, bottom: 744 }, { w: 360, h: 780 }, { align: 'end', up: true, width: 340 });
    expect(up).toMatchObject({ right: 16, width: 328, bottom: 780 - 700 + 8 });
    expect(up.top).toBeUndefined();
    expect(up.left).toBeUndefined();
    const down = menuPlace({ top: 8, bottom: 52 }, { w: 412, h: 798 }, { align: 'start', up: false, width: 300 });
    expect(down).toMatchObject({ left: 16, width: 300, top: 60 });
    expect(down.bottom).toBeUndefined();
  });

  /** @critical decision 4: six colours offered; old drawings keep yellow / black and draw as before. */
  /** Owner r16: eight colours in one row - a real yellow (gold) and blue (sky) added, the navy blue renamed. */
  it('eight colours in one row; the old yellow-white and black are not offered but an old drawing with them draws the same', () => {
    expect(PICKER_COLORS).toEqual(['white', 'gold', 'sky', 'blue', 'red', 'green', 'orange', 'purple']);
    expect(pickerColorOf('yellow')).toBe('white');
    expect(pickerColorOf('black')).toBe('blue');
    expect(pickerColorOf('red')).toBe('red');
    expect(pickerColorOf(undefined)).toBeUndefined();
    // The render map is untouched.
    expect(COLOR_HEX.yellow).toBe('#f4f6f9');
    expect(COLOR_HEX.black).toBe('#1e293b');
    const old: DrillDiagram = { ...base(), zones: [{ kind: 'rect', x: 40, y: 40, w: 20, h: 20, color: 'black' }] };
    const { container, unmount } = render(<DrillDiagramBoard diagram={old} width={340} />);
    expect(container.innerHTML).toContain(COLOR_HEX.yellow);
    // The black area: its fill and edge in #1e293b's rgb.
    expect(container.innerHTML).toContain('rgba(30,41,59,');
    unmount();

    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={base()} onChange={onChange} />);
    tapBoard(100, 50);
    const row = screen.getByTestId('diagram-object-color');
    expect(within(row).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['White', 'Yellow', 'Blue', 'Navy', 'Red', 'Green', 'Orange', 'Purple']);
    // Eight equal cells (360 px: about 41 px each; the 44 px targets overlap a little rather than scroll).
    expect(row.className).toContain('grid-cols-8');
    within(row)
      .getAllByRole('button')
      .forEach((b) => expect(b.className).toMatch(/\bh-\[44px\] w-\[44px\]/));
    // The old yellow cone shows as white (it looks the same) and stays yellow until a colour is picked.
    expect(within(row).getByTestId('diagram-object-color-white')).toHaveAttribute('aria-pressed', 'true');
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(within(row).getByTestId('diagram-object-color-red'));
    expect(lastDiagram(onChange).objects[0].color).toBe('red');
    // The team colours offer the same eight.
    fireEvent.click(screen.getByTestId('diagram-done'));
    fromActions('diagram-colors');
    expect(within(screen.getByTestId('diagram-team-A')).getAllByRole('button')).toHaveLength(8);
    expect(screen.queryByTestId('diagram-team-A-yellow')).not.toBeInTheDocument();
    // Team A's default (stored as yellow, drawn white) shows as white.
    expect(screen.getByTestId('diagram-team-A-white')).toHaveAttribute('aria-pressed', 'true');
  });

  /** @critical decision 3: Lukitse in the title row beside ×; locked, only the title and Kopioi / … / Poista. */
  it('the lock is in the title row; a locked mark has only the title (filled lock, its hint) and the action row', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={base()} onChange={onChange} />);
    tapBoard(100, 50);
    const head = screen.getByTestId('diagram-selection-head');
    const lock = within(head).getByTestId('diagram-lock');
    expect(within(head).getByTestId('diagram-done')).toBeInTheDocument();
    expect(lock).toHaveAccessibleName('Lock');
    expect(lock).toHaveAttribute('aria-pressed', 'false');
    // A cone cannot be turned: the size is on the action row's left, the colours a row of their own.
    expect(within(screen.getByTestId('diagram-selection-actions')).getByTestId('diagram-item-size')).toBeInTheDocument();
    expect(screen.queryByTestId('diagram-turn90')).not.toBeInTheDocument();
    fireEvent.click(lock);
    expect(lastDiagram(onChange).objects[0].locked).toBe(true);
    expect(screen.getByTestId('diagram-lock')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('diagram-lock').className).toContain('bg-action');
    expect(screen.getByTestId('drill-diagram-hint')).toHaveTextContent('is locked. To move it, tap the lock');
    expect(screen.queryByTestId('diagram-object-color')).not.toBeInTheDocument();
    expect(screen.queryByTestId('diagram-item-size')).not.toBeInTheDocument();
    const actions = screen.getByTestId('diagram-selection-actions');
    expect(within(actions).getAllByRole('button').map((b) => b.getAttribute('data-testid'))).toEqual(['diagram-duplicate', 'diagram-item-more', 'diagram-delete']);
    fireEvent.click(screen.getByTestId('diagram-lock'));
    expect(lastDiagram(onChange).objects[0].locked).toBeUndefined();
  });

  /** Decision 6: with a turn, the size is a row of its own; the one turn chip ("90°") turns a single goal. */
  it('a goal: the size on its own row, "90°" on the action row turns it; no separate turn icon', () => {
    const onChange = jest.fn();
    renderEditor(<DrillDiagramEditor value={{ ...base(), objects: [{ type: 'goal', x: 50, y: 50 }] }} onChange={onChange} />);
    // (x px = x * 5, y px = y * 2.5.)
    tapBoard(250, 125);
    const actions = screen.getByTestId('diagram-selection-actions');
    expect(within(actions).getByTestId('diagram-turn90')).toBeInTheDocument();
    expect(within(actions).queryByTestId('diagram-item-size')).not.toBeInTheDocument();
    expect(screen.getByTestId('diagram-item-size')).toBeInTheDocument();
    expect(screen.queryByTestId('diagram-mirror')).not.toBeInTheDocument();
    expect(screen.queryByTestId('diagram-rotate')).not.toBeInTheDocument();
    fireEvent.click(within(actions).getByTestId('diagram-turn90'));
    expect(lastDiagram(onChange).objects[0].rot).toBe(90);
  });
});
