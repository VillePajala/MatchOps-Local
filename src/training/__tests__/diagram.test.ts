import { easeStandard } from '@/playbook/motion';
import { getStarterDrills } from '../starterDrills';
import { boardToBox, boxToBoard, fitBoard, turnedNudge } from '../DiagramFullscreen';
import {
  DIAGRAM_UNDO_MAX,
  FORMATIONS,
  addFormation,
  alignItems,
  angleTo,
  arrowMiddle,
  bendFor,
  duplicateItems,
  handlesFor,
  hitHandle,
  itemsInBox,
  numberPlayers,
  resizeZoneTo,
  rotateItems,
  drawsFromItem,
  snapToGrid,
  translateItems,
  zoneCorner,
  addArrow,
  clampPoint,
  countDiagram,
  diagramAspect,
  displayAspect,
  displayTurn,
  diagramEditorReducer,
  emptyDiagram,
  hitTest,
  initialEditorState,
  isDiagramEmpty,
  moveItem,
  placeItem,
  removeItem,
  arrowSnapTarget,
  arrowEndLinks,
  toDiagramPoint,
  type DiagramEditorState,
  PHASE_TWEEN_MS,
  addFrame,
  diagramAtFrame,
  foldFrame,
  frameCount,
  hasPhases,
  GOAL_SNAP_DEPTHS,
  goalDepthUnits,
  goalDrawnCentre,
  goalEdgeReach,
  goalOnLine,
  snapGoalToLine,
  evenK,
  moveFrame,
  areaWidthMetres,
  goalShapeOf,
  isStretchObject,
  newGoalSize,
  removeFrame,
  tweenFrames,
  FOLLOW_PLAYER_REACH,
  DISC_SHARE,
  withObjectIds,
  bendToVia,
  insertVia,
  moveVia,
  removeVia,
  routeGeometry,
  arrowShaft,
  dashEndOffset,
  routePoints,
  simplifyLine,
  smoothBeziers,
  smoothPathD,
  smoothPolyline,
  strokeFromPath,
  pointAlong,
  polylineLength,
  type DiagramPoint,
  defaultItemScale,
  stepItemScale,
  withItemScale,
  withOwnScale,
  keepsUpright,
  objectDrawnRot,
  textDrawnRot,
  transformSelection,
  selectionCompanions,
  type DiagramItemRef,
  alignTargets,
  alignDrag,
  resizeZoneSide,
  resizeSideIndex,
  resizeSideOf,
  RESIZE_SIDES,
  ZONE_MIN_SIZE,
  nearestWithin,
  withLines,
  spacingSnap,
  setLocked,
  isLocked,
  reorderItems,
  canReorder,
  pathMetres,
  arrowPolyline,
  gateHalfPx,
  GATE_DEFAULT_R,
  GATE_DEFAULT_R_R16,
  gateDefaultR,
  drawFactor,
  DRAW_FACTOR,
  withGridSize,
  displayTurned,
  withCourtSize,
} from '../diagram';
import { TRAINING_LINE_MARGIN, metresPerPx, pitchLandmarks } from '../trainingPitch';
import { getFieldConfig } from '@/config/fieldConfigs';
import { teamHex, contrastEdge, NEUTRAL, COLOR_HEX } from '../diagramShapes';
import { TRAINING_LIMITS, DIAGRAM_SIZES_CURRENT, FUTSAL_COURT_DEFAULT, FUTSAL_COURT_PRESETS, areaOf, courtSizeOf, linesOf, normalizeDrillDiagram, normalizeDrill, withCourt, type AreaSpec, type DrillDiagram, type DrillDiagramArrow, type GridSize } from '../types';
import { duplicateDrill } from '../drillLibraryLogic';
import { drillCopy } from '../sessionBuilder';
import { TestFixtures } from '../../../tests/fixtures';

/** A 68 x 100 px board: one pixel = one diagram unit, so distances read easily. */
const W = 68;
const H = 100;

const tap = (state: DiagramEditorState, x: number, y: number) => {
  const at = toDiagramPoint(x, y, W, H);
  return diagramEditorReducer(state, {
    type: 'tap',
    at,
    hit: state.tool === 'select' ? hitTest(state.diagram, at, W, H, 5) : null,
    snap: ['pass', 'run', 'drib'].includes(state.tool) ? (arrowSnapTarget(state.diagram, at, W, H, 5) ?? at) : undefined,
  });
};

describe('diagram geometry', () => {
  it('maps board pixels to diagram coordinates, clamped and rounded to 0.1', () => {
    expect(toDiagramPoint(170, 250, 340, 500)).toEqual([34, 50]);
    expect(toDiagramPoint(-10, 900, 340, 500)).toEqual([0, 100]);
    expect(toDiagramPoint(1, 1, 3, 3)).toEqual([22.7, 33.3]);
    expect(clampPoint([70, -1])).toEqual([68, 0]);
  });

  it('a half pitch is wider than long, a full pitch longer than wide', () => {
    expect(diagramAspect('full')).toBeCloseTo(0.68);
    expect(diagramAspect('half')).toBeCloseTo(1.36);
    expect(diagramAspect('grid')).toBe(1);
  });
});

describe('placing and editing items', () => {
  it('places players of both teams with unique ids, and objects', () => {
    let d = emptyDiagram('half');
    for (const tool of ['playerA', 'playerA', 'playerB', 'cone', 'goal_small', 'ball'] as const) {
      const r = placeItem(d, tool, [10, 20]);
      if (!r.ok) throw new Error('not placed');
      d = r.diagram;
    }
    expect(d.players.map((p) => [p.id, p.side])).toEqual([
      ['p1', 'A'],
      ['p2', 'A'],
      ['p3', 'B'],
    ]);
    expect(d.objects.map((o) => o.type)).toEqual(['cone', 'goal_small', 'ball']);
    expect(countDiagram(d)).toEqual({ playersA: 2, playersB: 1, cones: 1, goals: 1, balls: 1, arrows: 0 });
  });

  it('a new player id never repeats one left after a delete', () => {
    let d = emptyDiagram();
    for (let i = 0; i < 3; i++) {
      const r = placeItem(d, 'playerA', [i, i]);
      if (r.ok) d = r.diagram;
    }
    d = removeItem(d, { list: 'players', index: 0 });
    const r = placeItem(d, 'playerB', [5, 5]);
    expect(r.ok && r.diagram.players.map((p) => p.id)).toEqual(['p2', 'p3', 'p4']);
  });

  /** @edge-case */
  it('refuses to place past the stored cap', () => {
    const d: DrillDiagram = {
      ...emptyDiagram(),
      objects: Array.from({ length: TRAINING_LIMITS.DIAGRAM_ITEMS_MAX }, () => ({ type: 'cone' as const, x: 1, y: 1 })),
    };
    expect(placeItem(d, 'cone', [2, 2])).toEqual({ ok: false, reason: 'full' });
    expect(placeItem(d, 'playerA', [2, 2]).ok).toBe(true);
  });

  it('moves a player; an arrow keeps its length and direction', () => {
    let d = emptyDiagram();
    const p = placeItem(d, 'playerA', [10, 10]);
    if (p.ok) d = p.diagram;
    const a = addArrow(d, 'pass', [10, 10], [30, 20]);
    if (a.ok) d = a.diagram;
    d = moveItem(d, { list: 'players', index: 0 }, [40, 50]);
    d = moveItem(d, { list: 'arrows', index: 0 }, [0, 0]);
    expect(d.players[0]).toMatchObject({ x: 40, y: 50 });
    expect(d.arrows[0]).toEqual({ kind: 'pass', from: [0, 0], to: [20, 10] });
  });

  it('hit test: discs before arrows, nothing far away', () => {
    let d = emptyDiagram();
    const r1 = placeItem(d, 'cone', [20, 20]);
    if (r1.ok) d = r1.diagram;
    const r2 = addArrow(d, 'run', [0, 50], [60, 50]);
    if (r2.ok) d = r2.diagram;
    expect(hitTest(d, [21, 21], W, H, 5)).toEqual({ list: 'objects', index: 0 });
    expect(hitTest(d, [30, 52], W, H, 5)).toEqual({ list: 'arrows', index: 0 });
    expect(hitTest(d, [60, 5], W, H, 5)).toBeNull();
  });

  /** Everything the editor produces survives the storage normalizer unchanged. */
  it('an edited diagram round-trips through normalizeDrillDiagram', () => {
    let s = initialEditorState(emptyDiagram('grid'));
    s = tap(s, 10, 10);
    s = diagramEditorReducer(s, { type: 'tool', tool: 'cone' });
    s = tap(s, 30, 30);
    s = diagramEditorReducer(s, { type: 'tool', tool: 'drib' });
    s = tap(s, 10, 10);
    s = tap(s, 50, 80);
    expect(normalizeDrillDiagram(JSON.parse(JSON.stringify(s.diagram)))).toEqual(s.diagram);
  });
});

/** Round 5 (owner 2026-12-11): the tool stays on, a tap on an existing item selects it. */
describe('diagramEditorReducer: a tap on an item selects it under any tool', () => {
  const withItems = () => {
    let s = initialEditorState(emptyDiagram('grid'));
    s = tap(s, 20, 40); // a Team A player
    s = diagramEditorReducer(s, { type: 'tool', tool: 'cone' });
    s = tap(s, 50, 40);
    return s;
  };
  const player = { list: 'players', index: 0 } as const;

  it.each(['playerA', 'playerB', 'coach', 'cone', 'ball', 'goal', 'text', 'zone_rect'] as const)(
    'with %s on: the item is selected, nothing is placed, the tool stays',
    (tool) => {
      let s = diagramEditorReducer(withItems(), { type: 'tool', tool });
      const before = s.diagram;
      s = diagramEditorReducer(s, { type: 'tap', at: [20, 40], hit: player });
      expect(s.selected).toEqual([player]);
      expect(s.diagram).toBe(before);
      expect(s.tool).toBe(tool);
      expect(s.arrowStart).toBeNull();
      // A second tap on it lets go of it.
      s = diagramEditorReducer(s, { type: 'tap', at: [20, 40], hit: player });
      expect(s.selected).toEqual([]);
    },
  );

  /**
   * THE RULE (owner 2026-12-30) with an arrow tool or the pen on: a tap on a player or the ball selects it
   * and never starts an arrow; a drag draws from it only while it is not selected.
   * @critical
   */
  it.each(['pass', 'drib', 'run', 'pen'] as const)('with %s on: a tapped player or ball is selected, and only an unselected one is drawn from', (tool) => {
    const cone = { list: 'objects', index: 0 } as const;
    const ball = { list: 'objects', index: 1 } as const;
    let s = tap(diagramEditorReducer(withItems(), { type: 'tool', tool: 'ball' }), 60, 80);
    s = diagramEditorReducer(s, { type: 'tool', tool });
    const before = s.diagram;
    expect([player, ball, cone].map((hit) => drawsFromItem(s, hit))).toEqual([true, true, false]);
    s = diagramEditorReducer(s, { type: 'tap', at: [21, 41], hit: player, snap: [20, 40] });
    expect(s).toMatchObject({ arrowStart: null, selected: [player], tool });
    expect([player, ball].map((hit) => drawsFromItem(s, hit))).toEqual([false, true]);
    s = diagramEditorReducer(s, { type: 'tap', at: [61, 81], hit: ball, snap: [60, 80] });
    expect(s).toMatchObject({ arrowStart: null, selected: [ball], tool });
    // The grass lets go (and starts nothing): it is drawn from again.
    s = diagramEditorReducer(s, { type: 'tap', at: [30, 70], hit: null });
    expect(s).toMatchObject({ arrowStart: null, selected: [], tool });
    expect(drawsFromItem(s, ball)).toBe(true);
    expect(s.diagram).toBe(before);
  });

  it('other tools never draw from a player', () => {
    for (const tool of ['select', 'cone', 'zone_rect'] as const)
      expect(drawsFromItem(diagramEditorReducer(withItems(), { type: 'tool', tool }), player)).toBe(false);
  });

  it.each(['pass', 'drib', 'run'] as const)('with %s on and a start on the grass, a tap on a player ends the arrow there and selects nothing', (tool) => {
    let s = diagramEditorReducer(withItems(), { type: 'tool', tool });
    s = diagramEditorReducer(s, { type: 'tap', at: [60, 80], hit: null });
    expect(s.arrowStart).toEqual([60, 80]);
    s = diagramEditorReducer(s, { type: 'tap', at: [21, 41], hit: player, snap: [20, 40] });
    expect(s.diagram.arrows).toEqual([{ kind: tool, from: [60, 80], to: [20, 40] }]);
    expect(s).toMatchObject({ arrowStart: null, selected: [], tool });
  });

  it('with the grid on a start snapped onto a player stays on it (off the grid), and again takes it back', () => {
    const d = { ...emptyDiagram('grid'), players: [{ id: 'p', x: 21.3, y: 41.7, side: 'A' as const }] };
    let s = diagramEditorReducer(diagramEditorReducer(initialEditorState(d), { type: 'snapMode', mode: 'grid' }), { type: 'tool', tool: 'pass' });
    // As on a locked player: no hit, the start snaps onto it.
    s = diagramEditorReducer(s, { type: 'tap', at: [21, 41], hit: null, snap: [21.3, 41.7] });
    expect(s.arrowStart).toEqual([21.3, 41.7]);
    s = diagramEditorReducer(s, { type: 'tap', at: [21, 41], hit: player, snap: [21.3, 41.7] });
    expect(s.arrowStart).toBeNull();
    expect(s.diagram.arrows).toHaveLength(0);
  });

  it('a pending start goes with a tool change, undo, a phase change, select several and back', () => {
    const started = () => {
      const s = diagramEditorReducer(diagramEditorReducer(withItems(), { type: 'addFrame' }), { type: 'tool', tool: 'pass' });
      const on = diagramEditorReducer(s, { type: 'tap', at: [60, 80], hit: null });
      expect(on.arrowStart).not.toBeNull();
      return on;
    };
    const ways = [{ type: 'tool', tool: 'run' }, { type: 'undo' }, { type: 'frame', index: 0 }, { type: 'multi', on: true }, { type: 'snap', on: true }, { type: 'snapMode', mode: 'grid' }, { type: 'cancelArrow' }] as const;
    for (const way of ways) expect(diagramEditorReducer(started(), way).arrowStart).toBeNull();
  });

  /** The ring never outlives the drawing: what was selected is let go when a line is drawn, undone or the phase changes. */
  it('nothing is left selected after a drawn arrow, a pen stroke, undo and a phase change', () => {
    const cone = { list: 'objects', index: 0 } as const;
    const chosen = (tool: 'pass' | 'pen') => {
      const s = diagramEditorReducer(diagramEditorReducer(withItems(), { type: 'addFrame' }), { type: 'tool', tool });
      return diagramEditorReducer(s, { type: 'tap', at: [50, 40], hit: cone });
    };
    expect(chosen('pass').selected).toEqual([cone]);
    const ways = [
      ['pass', { type: 'drawArrow', kind: 'pass', from: [20, 40], to: [60, 80] }],
      ['pen', { type: 'drawStroke', points: [[20, 40], [40, 60], [60, 60]] }],
      ['pass', { type: 'undo' }],
      ['pass', { type: 'frame', index: 0 }],
    ] as const;
    for (const [tool, way] of ways) expect(diagramEditorReducer(chosen(tool), way as unknown as Parameters<typeof diagramEditorReducer>[1])).toMatchObject({ selected: [], tool });
  });

  /** Owner 2026-12-30: "select several" stayed on unseen. Every way out ends it, lets go, and brings the tool back. @critical */
  it('select several: the empty field, x, back and the menu end it, clear the selection and bring the earlier tool back', () => {
    const cone = { list: 'objects', index: 0 } as const;
    const ways: Parameters<typeof diagramEditorReducer>[1][] = [{ type: 'tap', at: [30, 70], hit: null }, { type: 'multi', on: false }, { type: 'deselect' }];
    for (const way of ways) {
      const pass = diagramEditorReducer(withItems(), { type: 'tool', tool: 'pass' });
      let s = diagramEditorReducer(pass, { type: 'multiAdd', hit: player });
      s = diagramEditorReducer(diagramEditorReducer(s, { type: 'tap', at: [50, 40], hit: cone }), { type: 'multi', on: true });
      expect(s).toMatchObject({ multi: true, tool: 'select', selected: [player, cone] });
      s = diagramEditorReducer(s, way);
      expect(s).toMatchObject({ multi: false, tool: 'pass', selected: [], arrowStart: null });
      expect(s.diagram).toBe(pass.diagram);
      expect(drawsFromItem(s, player)).toBe(true);
      // Also with nothing picked yet; the tap itself starts no arrow.
      expect(diagramEditorReducer(diagramEditorReducer(pass, { type: 'multi', on: true }), way)).toMatchObject({ multi: false, tool: 'pass', arrowStart: null });
    }
  });

  /**
   * Owner 2026-12-11: with something selected, a tap on the empty field only lets
   * go of the selection - nothing placed, nothing moved. The next tap places with
   * the sticky tool as before.
   * @critical
   */
  it('a tap on the grass with a selection only lets go; with none it places with the tool', () => {
    let s = diagramEditorReducer(withItems(), { type: 'tool', tool: 'playerB' });
    s = diagramEditorReducer(s, { type: 'tap', at: [20, 40], hit: player });
    expect(s.selected).toEqual([player]);
    const before = s.diagram;
    const pastBefore = s.past.length;
    s = diagramEditorReducer(s, { type: 'tap', at: [30, 70], hit: null });
    expect(s.selected).toEqual([]);
    expect(s.diagram).toBe(before); // nothing placed, nothing moved
    expect(s.past).toHaveLength(pastBefore); // no undo step
    expect(s.tool).toBe('playerB'); // the tool stays
    s = diagramEditorReducer(s, { type: 'tap', at: [30, 70], hit: null });
    expect(s.diagram.players.map((p) => p.side)).toEqual(['A', 'B']);
    expect(s.selected).toEqual([]);
    // The pen on the grass: no mark, the selection goes.
    s = diagramEditorReducer(s, { type: 'tool', tool: 'pen' });
    s = diagramEditorReducer(s, { type: 'tap', at: [50, 40], hit: { list: 'objects', index: 0 } });
    expect(s.selected).toHaveLength(1);
    const drawn = s.diagram;
    s = diagramEditorReducer(s, { type: 'tap', at: [60, 90], hit: null });
    expect(s.selected).toEqual([]);
    expect(s.diagram).toBe(drawn);
  });

  it("an arrow's second tap ends it, on a player too (snapped onto them)", () => {
    let s = diagramEditorReducer(withItems(), { type: 'tool', tool: 'pass' });
    s = diagramEditorReducer(s, { type: 'tap', at: [40, 80], hit: null });
    expect(s.arrowStart).toEqual([40, 80]);
    s = diagramEditorReducer(s, { type: 'tap', at: [21, 41], hit: player, snap: [20, 40] });
    expect(s.diagram.arrows).toEqual([{ kind: 'pass', from: [40, 80], to: [20, 40] }]);
    expect(s.selected).toEqual([]);
  });

  it('hit test: a line reaches only lineRadiusPx (a tool lets a new line start beside it)', () => {
    let d = emptyDiagram();
    const r = addArrow(d, 'run', [0, 50], [60, 50]);
    if (r.ok) d = r.diagram;
    expect(hitTest(d, [30, 54], W, H, 5)).toEqual({ list: 'arrows', index: 0 });
    expect(hitTest(d, [30, 54], W, H, 5, 3, 0, 3)).toBeNull();
    expect(hitTest(d, [30, 52], W, H, 5, 3, 0, 3)).toEqual({ list: 'arrows', index: 0 });
  });
});

describe('diagramEditorReducer (select-and-place)', () => {
  /**
   * The A1 picture: 6 players, 4 cones and 2 arrows, one tap per item (two per arrow).
   * @critical
   */
  it('builds a 6-player, 4-cone, 2-arrow diagram with taps only', () => {
    let s = initialEditorState(null);
    expect(s.tool).toBe('playerA');
    for (let i = 0; i < 3; i++) s = tap(s, 10 + i * 10, 60);
    s = diagramEditorReducer(s, { type: 'tool', tool: 'playerB' });
    for (let i = 0; i < 3; i++) s = tap(s, 10 + i * 10, 30);
    s = diagramEditorReducer(s, { type: 'tool', tool: 'cone' });
    for (const [x, y] of [[5, 5], [63, 5], [5, 95], [63, 95]]) s = tap(s, x, y);
    s = diagramEditorReducer(s, { type: 'tool', tool: 'pass' });
    s = tap(s, 10, 60);
    expect(s.arrowStart).toEqual([10, 60]);
    s = tap(s, 20, 60);
    s = diagramEditorReducer(s, { type: 'tool', tool: 'run' });
    s = tap(s, 30, 60);
    s = tap(s, 40, 40);
    expect(countDiagram(s.diagram)).toEqual({ playersA: 3, playersB: 3, cones: 4, goals: 0, balls: 0, arrows: 2 });
    expect(s.diagram.arrows.map((a) => a.kind)).toEqual(['pass', 'run']);
    expect(s.arrowStart).toBeNull();
  });

  it('an arrow end near a player snaps onto the player', () => {
    let s = initialEditorState(null);
    s = tap(s, 30, 30);
    s = diagramEditorReducer(s, { type: 'tool', tool: 'pass' });
    s = tap(s, 32, 32); // starts on the player
    s = tap(s, 50, 70);
    expect(s.diagram.arrows[0].from).toEqual([30, 30]);
  });

  it('two taps on the same spot make no zero-length arrow: the start is taken back', () => {
    let s = initialEditorState(null);
    s = diagramEditorReducer(s, { type: 'tool', tool: 'pass' });
    s = tap(s, 20, 20);
    s = tap(s, 20, 20);
    expect(s.diagram.arrows).toHaveLength(0);
    expect(s.arrowStart).toBeNull();
  });

  it('select: tap an item, tap it again to let go; a tap on the grass only lets go (nothing moves)', () => {
    let s = initialEditorState(null);
    s = tap(s, 10, 10);
    s = diagramEditorReducer(s, { type: 'tool', tool: 'select' });
    s = tap(s, 50, 50); // nothing selected, nothing there: no change
    expect(s.past).toHaveLength(1);
    s = tap(s, 11, 11);
    expect(s.selected).toEqual([{ list: 'players', index: 0 }]);
    s = tap(s, 11, 11);
    expect(s.selected).toEqual([]);
    s = tap(s, 10, 10);
    expect(s.selected).toEqual([{ list: 'players', index: 0 }]);
    s = tap(s, 40, 70);
    expect(s.diagram.players[0]).toMatchObject({ x: 10, y: 10 });
    expect(s.selected).toEqual([]);
    expect(s.past).toHaveLength(1);
  });

  it('delete removes the selected item; undo brings it back', () => {
    let s = initialEditorState(null);
    s = tap(s, 10, 10);
    s = diagramEditorReducer(s, { type: 'tool', tool: 'select' });
    s = tap(s, 10, 10);
    s = diagramEditorReducer(s, { type: 'deleteSelected' });
    expect(s.diagram.players).toHaveLength(0);
    s = diagramEditorReducer(s, { type: 'undo' });
    expect(s.diagram.players).toHaveLength(1);
  });

  it('clear empties the board (keeps the area) and can be undone', () => {
    let s = initialEditorState(emptyDiagram('full'));
    s = tap(s, 10, 10);
    s = diagramEditorReducer(s, { type: 'clear' });
    expect(isDiagramEmpty(s.diagram)).toBe(true);
    expect(s.diagram.area).toBe('full');
    s = diagramEditorReducer(s, { type: 'undo' });
    expect(s.diagram.players).toHaveLength(1);
  });

  it('area change is an undoable step; undo on an empty history only drops a pending arrow start', () => {
    let s = initialEditorState(emptyDiagram('half'));
    s = diagramEditorReducer(s, { type: 'area', area: 'grid' });
    expect(s.diagram.area).toBe('grid');
    s = diagramEditorReducer(s, { type: 'undo' });
    expect(s.diagram.area).toBe('half');
    s = diagramEditorReducer(s, { type: 'tool', tool: 'run' });
    s = tap(s, 5, 5);
    s = diagramEditorReducer(s, { type: 'undo' });
    expect(s.arrowStart).toBeNull();
  });

  /** @performance */
  it('keeps at most DIAGRAM_UNDO_MAX undo steps', () => {
    let s = initialEditorState(null);
    for (let i = 0; i < DIAGRAM_UNDO_MAX + 10; i++) s = tap(s, i % 60, 50);
    expect(s.past).toHaveLength(DIAGRAM_UNDO_MAX);
  });

  /** @edge-case */
  it('a full list reports instead of placing', () => {
    const full: DrillDiagram = {
      ...emptyDiagram(),
      players: Array.from({ length: TRAINING_LIMITS.DIAGRAM_ITEMS_MAX }, (_, i) => ({ id: `p${i}`, x: 1, y: 1, side: 'A' as const })),
    };
    // A picture with content opens on select (G1): pick the player tool first.
    const s = tap(diagramEditorReducer(initialEditorState(full), { type: 'tool', tool: 'playerA' }), 30, 30);
    expect(s.full).toBe(true);
    expect(s.diagram).toBe(full);
    expect(diagramEditorReducer(s, { type: 'tool', tool: 'cone' }).full).toBe(false);
  });

  /**
   * Design review G1: opening a picture that already has content starts on
   * select, so the first tap selects instead of adding a stray player; an
   * empty picture still starts ready to place players.
   * @critical
   */
  it('starts on select for a picture with content and on the player tool for an empty one', () => {
    const drawn: DrillDiagram = { ...emptyDiagram(), players: [{ id: 'p1', x: 50, y: 50, side: 'A' }] };
    expect(initialEditorState(drawn).tool).toBe('select');
    expect(initialEditorState(null).tool).toBe('playerA');
    expect(initialEditorState(emptyDiagram()).tool).toBe('playerA');
    // A tap on an empty spot adds nothing.
    const s = tap(initialEditorState(drawn), 10, 10);
    expect(s.diagram.players).toHaveLength(1);
  });
});

/** Applies actions one after another. */
const run = (state: DiagramEditorState, ...actions: Parameters<typeof diagramEditorReducer>[1][]) =>
  actions.reduce(diagramEditorReducer, state);

/** A diagram with two players, a cone, a goal and an arrow (a grid board: one unit across = 0.68 along). */
const sample = (): DrillDiagram => ({
  ...emptyDiagram('full'),
  players: [
    { id: 'p1', x: 10, y: 10, side: 'A' },
    { id: 'p2', x: 30, y: 40, side: 'B' },
  ],
  objects: [
    { type: 'cone', x: 50, y: 50 },
    { type: 'goal', x: 34, y: 90 },
  ],
  arrows: [{ kind: 'pass', from: [10, 10], to: [30, 40] }],
});

describe('version 2 items', () => {
  it('places every kind of thing, player, zone and text', () => {
    let d = emptyDiagram('full');
    for (const tool of ['goal', 'marker', 'pin', 'cone_tall', 'mannequin', 'pole', 'ladder', 'hurdle', 'ring', 'balls', 'coach'] as const) {
      const r = placeItem(d, tool, [20, 20], { color: 'red' });
      if (!r.ok) throw new Error(tool);
      d = r.diagram;
    }
    // The colour sticks only to things that come in colours.
    expect(d.objects.filter((o) => o.color === 'red').map((o) => o.type)).toEqual(['marker', 'pin', 'cone_tall', 'mannequin', 'pole', 'hurdle', 'ring']);
    for (const tool of ['playerN', 'gkA', 'gkB'] as const) {
      const r = placeItem(d, tool, [30, 30]);
      if (r.ok) d = r.diagram;
    }
    expect(d.players.map((p) => [p.side, !!p.gk])).toEqual([
      ['N', false],
      ['A', true],
      ['B', true],
    ]);
    for (const tool of ['zone_rect', 'zone_circle', 'zone_line', 'text'] as const) {
      const r = placeItem(d, tool, [34, 50], { text: 'Start' });
      if (r.ok) d = r.diagram;
    }
    expect(d.zones.map((z) => z.kind)).toEqual(['rect', 'circle', 'line']);
    expect(d.texts).toEqual([{ x: 34, y: 50, text: 'Start' }]);
    expect(normalizeDrillDiagram(JSON.parse(JSON.stringify(d)))).toEqual(d);
  });

  it('a dragged zone covers the box between the two corners; a line goes end to end', () => {
    const s = run(
      initialEditorState(emptyDiagram('full')),
      { type: 'drawZone', tool: 'zone_rect', from: [40, 60], to: [10, 20] },
      { type: 'drawZone', tool: 'zone_line', from: [0, 50], to: [68, 50] },
    );
    expect(s.diagram.zones).toEqual([
      { kind: 'rect', x: 10, y: 20, w: 30, h: 40 },
      { kind: 'line', x: 0, y: 50, x2: 68, y2: 50 },
    ]);
    // The new zone is selected (its shade and colour can be set straight away).
    expect(s.selected).toEqual([{ list: 'zones', index: 1 }]);
  });

  it('a zone is hit on its edge, not inside (a tap inside still reaches the grass)', () => {
    const d: DrillDiagram = { ...emptyDiagram('full'), zones: [{ kind: 'rect', x: 10, y: 10, w: 40, h: 40 }] };
    expect(hitTest(d, [10, 30], W, H, 3)).toEqual({ list: 'zones', index: 0 });
    expect(hitTest(d, [30, 30], W, H, 3)).toBeNull();
  });
});

describe('rotation', () => {
  it('turns goals, mannequins, ladders, hurdles, zones and texts; not players or balls', () => {
    const d: DrillDiagram = {
      ...emptyDiagram('full'),
      players: [{ id: 'p1', x: 1, y: 1, side: 'A' }],
      objects: [
        { type: 'goal', x: 34, y: 5 },
        { type: 'ball', x: 2, y: 2 },
        { type: 'ladder', x: 20, y: 50, rot: 300 },
      ],
      zones: [{ kind: 'rect', x: 0, y: 0, w: 10, h: 10 }],
      texts: [{ x: 5, y: 5, text: 'A' }],
    };
    const all = [
      { list: 'players', index: 0 },
      { list: 'objects', index: 0 },
      { list: 'objects', index: 1 },
      { list: 'objects', index: 2 },
      { list: 'zones', index: 0 },
      { list: 'texts', index: 0 },
    ] as const;
    const r = rotateItems(d, [...all], 90);
    expect(r.players[0]).not.toHaveProperty('rot');
    expect(r.objects.map((o) => o.rot)).toEqual([90, undefined, 30]);
    expect(r.zones[0]).toMatchObject({ rot: 90 });
    expect(r.texts[0]).toMatchObject({ rot: 90 });
    // A full turn stores nothing.
    expect(rotateItems(r, [{ list: 'objects', index: 0 }], 270).objects[0]).not.toHaveProperty('rot');
  });

  it('the rotate handle sets the angle to where the finger is, in 15 degree steps', () => {
    expect(angleTo([34, 50], [34, 10], 'full')).toBe(0);
    expect(angleTo([34, 50], [60, 50], 'full')).toBe(90);
    expect(angleTo([34, 50], [34, 90], 'full')).toBe(180);
    expect(angleTo([34, 50], [10, 52], 'full')).toBe(270);
    // On a half pitch a y unit is half as long on screen: (10, 20) along is 45 degrees.
    expect(angleTo([30, 50], [40, 30], 'half')).toBe(45);
    let s = initialEditorState({ ...emptyDiagram('full'), objects: [{ type: 'goal', x: 34, y: 50 }] });
    s = run(s, { type: 'select', refs: [{ list: 'objects', index: 0 }] }, { type: 'dragStart' }, { type: 'dragHandle', handle: 'rotate', at: [60, 51] }, { type: 'dragEnd' });
    expect(s.diagram.objects[0].rot).toBe(90);
    expect(s.past).toHaveLength(1);
    s = run(s, { type: 'undo' });
    expect(s.diagram.objects[0]).not.toHaveProperty('rot');
  });

  it('"Turn 90" on the selection is one undo step', () => {
    let s = initialEditorState({ ...emptyDiagram('full'), objects: [{ type: 'hurdle', x: 34, y: 50 }] });
    s = run(s, { type: 'select', refs: [{ list: 'objects', index: 0 }] }, { type: 'rotate', deg: 90 }, { type: 'rotate', deg: 90 });
    expect(s.diagram.objects[0].rot).toBe(180);
    s = run(s, { type: 'undo' });
    expect(s.diagram.objects[0].rot).toBe(90);
  });
});

describe('arrows: curve, ends and order', () => {
  it('the bend handle sits on the middle of the curve and dragging it sets the bend', () => {
    const arrow = { kind: 'pass' as const, from: [10, 50] as [number, number], to: [50, 50] as [number, number] };
    expect(arrowMiddle(arrow, 'full')).toEqual([30, 50]);
    // A finger 8 units off the middle bends it by 2 x 8 / 40 = 0.4 (sign: the Pelikirja's bendControl).
    const bend = bendFor(arrow, [30, 58], 'full');
    expect(bend).toBe(0.4);
    const mid = arrowMiddle({ ...arrow, bend }, 'full');
    expect(mid[0]).toBeCloseTo(30);
    expect(mid[1]).toBeCloseTo(58);
    // Close to the straight line it snaps straight.
    expect(bendFor(arrow, [30, 50.5], 'full')).toBe(0);
  });

  it('drag the bend, an end, number it, change its kind, straighten it: each one undo step', () => {
    let s = initialEditorState(sample());
    s = run(s, { type: 'select', refs: [{ list: 'arrows', index: 0 }] });
    const steps: Parameters<typeof diagramEditorReducer>[1][][] = [
      [{ type: 'dragStart' }, { type: 'dragHandle', handle: 'bend', at: [30, 20] }, { type: 'dragEnd' }],
      [{ type: 'dragStart' }, { type: 'dragHandle', handle: 'to', at: [60, 60] }, { type: 'dragEnd' }],
      [{ type: 'setArrow', patch: { n: 1 } }],
      [{ type: 'setArrow', patch: { kind: 'run' } }],
      [{ type: 'setArrow', patch: { bend: 0 } }],
    ];
    const seen: DrillDiagram[] = [s.diagram];
    for (const group of steps) {
      s = run(s, ...group);
      seen.push(s.diagram);
    }
    expect(s.diagram.arrows[0]).toEqual({ kind: 'run', from: [10, 10], to: [60, 60], n: 1 });
    expect(seen[1].arrows[0].bend).toBeDefined();
    for (let i = seen.length - 2; i >= 0; i--) {
      s = run(s, { type: 'undo' });
      expect(s.diagram).toEqual(seen[i]);
    }
  });

  it('an arrow drawn by dragging ends on the snapped point; a zero drag draws nothing', () => {
    let s = initialEditorState(emptyDiagram('full'));
    s = run(s, { type: 'drawArrow', kind: 'drib', from: [10, 10], to: [40, 60] }, { type: 'drawArrow', kind: 'pass', from: [5, 5], to: [5, 5] });
    expect(s.diagram.arrows).toEqual([{ kind: 'drib', from: [10, 10], to: [40, 60] }]);
  });

  it('hit test follows a curved arrow', () => {
    const d: DrillDiagram = { ...emptyDiagram('full'), arrows: [{ kind: 'pass', from: [10, 50], to: [50, 50], bend: 0.4 }] };
    expect(hitTest(d, [30, 58], W, H, 2)).toEqual({ list: 'arrows', index: 0 });
    expect(hitTest(d, [30, 50], W, H, 2)).toBeNull();
  });
});

describe('zones: resize, shade and colour', () => {
  it('the corner handle resizes about the centre, also when turned', () => {
    const z = { kind: 'rect' as const, x: 20, y: 40, w: 20, h: 20 };
    expect(zoneCorner(z, 'full')).toEqual([40, 60]);
    expect(resizeZoneTo(z, [50, 70], 'full')).toEqual({ kind: 'rect', x: 10, y: 30, w: 40, h: 40 });
    const turned = { ...z, rot: 90 };
    // Turned a quarter, the box's own x runs down the screen.
    expect(resizeZoneTo(turned, [30, 80], 'full')).toMatchObject({ w: 60, h: 2, rot: 90 });
  });

  it('shade, colour and resize are undoable steps', () => {
    let s = initialEditorState({ ...emptyDiagram('full'), zones: [{ kind: 'circle', x: 20, y: 40, w: 20, h: 20 }] });
    s = run(
      s,
      { type: 'select', refs: [{ list: 'zones', index: 0 }] },
      { type: 'setZone', patch: { shade: 'dark' } },
      { type: 'setZone', patch: { color: 'blue' } },
      { type: 'dragStart' },
      { type: 'dragHandle', handle: 'resize', at: [45, 65] },
      { type: 'dragEnd' },
    );
    expect(s.diagram.zones[0]).toEqual({ kind: 'circle', x: 15, y: 35, w: 30, h: 30, shade: 'dark', color: 'blue' });
    s = run(s, { type: 'undo' }, { type: 'undo' });
    expect(s.diagram.zones[0]).toEqual({ kind: 'circle', x: 20, y: 40, w: 20, h: 20, shade: 'dark' });
    s = run(s, { type: 'undo' });
    expect(s.diagram.zones[0]).not.toHaveProperty('shade');
  });

  /** @critical Owner r13: a box's corner or edge pulls that side only; the opposite side stays put. */
  it('resizeZoneSide: the dragged side moves, the opposite one stays; corners move two; a minimum size; turned too', () => {
    const z = { kind: 'rect' as const, x: 20, y: 40, w: 20, h: 20 };
    // The right edge to x 50: the left edge stays at 20.
    expect(resizeZoneSide(z, [1, 0], [50, 47], 'full').zone).toEqual({ kind: 'rect', x: 20, y: 40, w: 30, h: 20 });
    // The top edge up to 30: the bottom stays at 60.
    expect(resizeZoneSide(z, [0, -1], [33, 30], 'full').zone).toEqual({ kind: 'rect', x: 20, y: 30, w: 20, h: 30 });
    // The top-left corner: both.
    expect(resizeZoneSide(z, [-1, -1], [10, 35], 'full').zone).toEqual({ kind: 'rect', x: 10, y: 35, w: 30, h: 25 });
    // Past the opposite side: the minimum size, never flipped.
    expect(resizeZoneSide(z, [1, 0], [5, 50], 'full').zone).toMatchObject({ x: 20, w: ZONE_MIN_SIZE });
    // Turned a quarter: the box's own right edge is its bottom on the screen; its top (own left) stays.
    const turned = { ...z, rot: 90 };
    const r = resizeZoneSide(turned, [1, 0], [30, 70], 'full').zone;
    expect(r.kind === 'rect' && [r.y + r.h / 2 - r.w / 2, r.w]).toEqual([40, 30]);
    // A handle index names its side; the middle (4) is none.
    expect(RESIZE_SIDES.map(([sx, sy]) => resizeSideIndex(sx, sy))).toEqual([0, 1, 2, 3, 5, 6, 7, 8]);
    expect(resizeSideOf(4)).toBeNull();
    expect(resizeSideOf(8)).toEqual([1, 1]);
  });

  it('resizeZoneSide snaps the dragged edge onto a line within the distance (axis-aligned boxes only)', () => {
    const z = { kind: 'rect' as const, x: 20, y: 40, w: 20, h: 20 };
    const snap = { xs: [45, 60], ys: [70], tol: [1, 1] as [number, number] };
    const r = resizeZoneSide(z, [1, 1], [44.4, 69.3], 'full', snap);
    expect(r.zone).toEqual({ kind: 'rect', x: 20, y: 40, w: 25, h: 30 });
    expect(r.guides).toEqual({ x: 45, y: 70 });
    // Out of reach: free, no guide.
    expect(resizeZoneSide(z, [1, 0], [52, 50], 'full', snap)).toEqual({ zone: { kind: 'rect', x: 20, y: 40, w: 32, h: 20 }, guides: null });
    // A box at an angle: no snapping.
    expect(resizeZoneSide({ ...z, rot: 30 }, [1, 0], [44.6, 50], 'full', snap).guides).toBeNull();
  });

  /** @critical */
  it('in the reducer: a side resize snaps to another area\'s edge with the guides on, not with Kiinnitys off; one undo step', () => {
    const d: DrillDiagram = {
      ...emptyDiagram('full'),
      zones: [
        { kind: 'rect', x: 10, y: 10, w: 20, h: 20 },
        { kind: 'rect', x: 40, y: 50, w: 20, h: 20 },
      ],
    };
    const align = { landmarks: { xs: [], ys: [] }, edges: { xs: [5], ys: [] }, tol: [1, 1] as [number, number] };
    const resize = (mode: 'guides' | 'off') => {
      let s = run(initialEditorState(d), { type: 'snapMode', mode }, { type: 'select', refs: [{ list: 'zones', index: 0 }] });
      s = run(s, { type: 'dragStart', align }, { type: 'dragHandle', handle: 'resize', index: resizeSideIndex(1, 0), at: [39.4, 20] });
      return s;
    };
    let s = resize('guides');
    // The right edge to 40: flush with the other area's left edge.
    expect(s.diagram.zones[0]).toEqual({ kind: 'rect', x: 10, y: 10, w: 30, h: 20 });
    expect(s.guides).toEqual({ x: 40, y: null });
    s = run(s, { type: 'dragHandle', handle: 'resize', index: resizeSideIndex(1, 0), at: [36, 20] });
    expect(s.guides).toBeNull();
    s = run(s, { type: 'dragHandle', handle: 'resize', index: resizeSideIndex(1, 0), at: [39.6, 20] }, { type: 'dragEnd' });
    expect(s.guides).toBeNull();
    expect(s.diagram.zones[0]).toMatchObject({ w: 30 });
    expect(s.past).toHaveLength(1);
    expect(run(s, { type: 'undo' }).diagram.zones[0]).toEqual(d.zones[0]);
    // The left edge onto a pitch line (x 5).
    s = run(initialEditorState(d), { type: 'select', refs: [{ list: 'zones', index: 0 }] }, { type: 'dragStart', align });
    s = run(s, { type: 'dragHandle', handle: 'resize', index: resizeSideIndex(-1, 0), at: [5.8, 20] });
    expect(s.diagram.zones[0]).toEqual({ kind: 'rect', x: 5, y: 10, w: 25, h: 20 });
    // Kiinnitys off: where the finger is.
    expect(resize('off').diagram.zones[0]).toEqual({ kind: 'rect', x: 10, y: 10, w: 29.4, h: 20 });
    expect(resize('off').guides).toBeNull();
  });

  it('in the reducer: the resize works on a phase frame too (one undo step)', () => {
    const d: DrillDiagram = { ...emptyDiagram('full'), zones: [{ kind: 'rect', x: 10, y: 10, w: 20, h: 20 }] };
    let s = run(initialEditorState(d), { type: 'addFrame' });
    const frame = s.frame;
    const before = s.past.length;
    s = run(s, { type: 'select', refs: [{ list: 'zones', index: 0 }] }, { type: 'dragStart' });
    s = run(s, { type: 'dragHandle', handle: 'resize', index: resizeSideIndex(0, 1), at: [20, 45] }, { type: 'dragEnd' });
    expect(s.frame).toBe(frame);
    expect(s.diagram.zones[0]).toEqual({ kind: 'rect', x: 10, y: 10, w: 20, h: 35 });
    expect(s.past).toHaveLength(before + 1);
  });

  it('a circle keeps its one corner handle, resized about its centre', () => {
    const d: DrillDiagram = { ...emptyDiagram('full'), zones: [{ kind: 'circle', x: 20, y: 40, w: 20, h: 20 }] };
    expect(handlesFor(d, { list: 'zones', index: 0 }, 340, 500, 10).map((h) => [h.kind, h.index])).toEqual([
      ['resize', undefined],
      ['rotate', undefined],
    ]);
  });

  it('handles: a box zone has resize + rotate, a line its two ends, an arrow its ends and bend', () => {
    const d: DrillDiagram = {
      ...emptyDiagram('full'),
      zones: [
        { kind: 'rect', x: 20, y: 40, w: 20, h: 20 },
        { kind: 'line', x: 0, y: 10, x2: 68, y2: 10 },
      ],
      arrows: [{ kind: 'pass', from: [10, 10], to: [30, 10] }],
      players: [{ id: 'p', x: 1, y: 1, side: 'A' }],
    };
    // Owner r13: a box has eight resize handles (corners and edge middles; on a board this small the
    // edge middles are left out: no room) and its turn handle.
    expect(handlesFor(d, { list: 'zones', index: 0 }, 68, 100, 10).map((h) => h.kind)).toEqual(['resize', 'resize', 'resize', 'resize', 'rotate']);
    expect(handlesFor(d, { list: 'zones', index: 0 }, 340, 500, 10).map((h) => h.kind)).toEqual([...Array(8).fill('resize'), 'rotate']);
    expect(handlesFor(d, { list: 'zones', index: 1 }, 68, 100, 10).map((h) => h.kind)).toEqual(['from', 'to']);
    const arrow = handlesFor(d, { list: 'arrows', index: 0 }, 68, 100, 10);
    expect(arrow.map((h) => h.kind)).toEqual(['from', 'to', 'bend']);
    expect(hitHandle(arrow, [20, 10], 5)?.kind).toBe('bend');
    expect(handlesFor(d, { list: 'players', index: 0 }, 68, 100, 10)).toEqual([]);
    // The rotate handle sits above the box (y down on screen).
    const rotate = handlesFor(d, { list: 'zones', index: 0 }, 68, 100, 10).find((h) => h.kind === 'rotate')!;
    expect(rotate.at[0]).toBeCloseTo(30);
    expect(rotate.at[1]).toBeLessThan(40);
  });
});

describe('texts, numbers, goalkeepers, team colours', () => {
  it('a new text is selected; typing is one undo step; an emptied text keeps its words', () => {
    let s = run(initialEditorState(emptyDiagram('full')), { type: 'tool', tool: 'text' });
    s = tap(s, 30, 30);
    expect(s.diagram.texts).toHaveLength(1);
    expect(s.selected).toEqual([{ list: 'texts', index: 0 }]);
    s = run(s, { type: 'setText', text: '2' }, { type: 'setText', text: '20' }, { type: 'setText', text: '20 m' }, { type: 'setText', text: '  ' });
    expect(s.diagram.texts[0].text).toBe('20 m');
    s = run(s, { type: 'undo' });
    expect(s.diagram.texts[0].text).toBe('Teksti');
  });

  it('player number, goalkeeper, side; the coach name tag', () => {
    let s = initialEditorState({ ...sample(), objects: [{ type: 'coach', x: 5, y: 5 }] });
    s = run(
      s,
      { type: 'select', refs: [{ list: 'players', index: 0 }] },
      { type: 'setPlayer', patch: { label: '1' } },
      { type: 'setPlayer', patch: { label: '10' } },
      { type: 'setPlayer', patch: { gk: true } },
      { type: 'setPlayer', patch: { side: 'N' } },
      { type: 'select', refs: [{ list: 'objects', index: 0 }] },
      { type: 'setObject', patch: { label: 'Coach' } },
    );
    expect(s.diagram.players[0]).toEqual({ id: 'p1', x: 10, y: 10, side: 'N', label: '10', gk: true });
    expect(s.diagram.objects[0]).toEqual({ type: 'coach', x: 5, y: 5, label: 'Coach' });
    // Two label keystrokes were one step: tag, side, gk, label back.
    s = run(s, { type: 'undo' }, { type: 'undo' }, { type: 'undo' }, { type: 'undo' });
    expect(s.diagram.players[0]).toEqual({ id: 'p1', x: 10, y: 10, side: 'A' });
  });

  it('numbers the selected players 1, 2, 3 in the order they were placed', () => {
    const d = numberPlayers(sample(), [
      { list: 'players', index: 1 },
      { list: 'players', index: 0 },
      { list: 'objects', index: 0 },
    ]);
    expect(d.players.map((p) => p.label)).toEqual(['1', '2']);
  });

  it('team colours are stored per drill and undoable; a colour picked for a thing is used for the next one', () => {
    let s = initialEditorState(emptyDiagram('full'));
    s = run(s, { type: 'teamColor', side: 'A', color: 'red' });
    expect(s.diagram.teams).toEqual({ A: 'red' });
    s = run(s, { type: 'tool', tool: 'marker' });
    s = tap(s, 10, 10);
    s = run(s, { type: 'select', refs: [{ list: 'objects', index: 0 }] }, { type: 'setObject', patch: { color: 'blue' } }, { type: 'tool', tool: 'marker' });
    s = tap(s, 20, 20);
    expect(s.diagram.objects.map((o) => o.color)).toEqual(['blue', 'blue']);
    s = run(s, { type: 'undo' }, { type: 'undo' }, { type: 'undo' }, { type: 'undo' });
    expect(s.diagram.teams).toBeUndefined();
  });
});

describe('multi-select, duplicate, align', () => {
  it('"select several": taps add and remove; the lasso selects what is inside', () => {
    let s = run(initialEditorState(sample()), { type: 'multi', on: true });
    expect(s.tool).toBe('select');
    s = tap(s, 10, 10);
    s = tap(s, 50, 50);
    expect(s.selected).toEqual([
      { list: 'players', index: 0 },
      { list: 'objects', index: 0 },
    ]);
    s = tap(s, 10, 10);
    expect(s.selected).toEqual([{ list: 'objects', index: 0 }]);
    expect(itemsInBox(sample(), [0, 0], [35, 45])).toEqual([
      { list: 'arrows', index: 0 },
      { list: 'players', index: 0 },
      { list: 'players', index: 1 },
    ]);
    s = run(s, { type: 'lasso', from: [0, 0], to: [35, 45] });
    expect(s.selected).toHaveLength(3);
  });

  /** @critical drag: a group moves together, the group stays on the board, one undo step. */
  it('dragging one selected item moves the whole selection, cut at the edge', () => {
    let s = initialEditorState(sample());
    s = run(s, { type: 'lasso', from: [0, 0], to: [35, 45] });
    s = run(s, { type: 'dragStart', hit: { list: 'players', index: 1 } }, { type: 'dragMove', dx: 5, dy: 5 }, { type: 'dragMove', dx: -20, dy: 10 });
    // p1 at (10, 10) can go only 10 left: the step is cut for everyone.
    expect(s.diagram.players.map((p) => [p.x, p.y])).toEqual([
      [0, 20],
      [20, 50],
    ]);
    expect(s.diagram.arrows[0]).toEqual({ kind: 'pass', from: [0, 20], to: [20, 50] });
    expect(s.diagram.objects).toEqual(sample().objects);
    s = run(s, { type: 'dragEnd' });
    expect(s.past).toHaveLength(1);
    s = run(s, { type: 'undo' });
    expect(s.diagram).toEqual(sample());
  });

  it('dragging an unselected item selects it alone; a cancelled drag puts it back; a still drag is no step', () => {
    let s = initialEditorState(sample());
    s = run(s, { type: 'dragStart', hit: { list: 'objects', index: 0 } }, { type: 'dragMove', dx: 3, dy: 3 });
    expect(s.selected).toEqual([{ list: 'objects', index: 0 }]);
    expect(s.diagram.objects[0]).toMatchObject({ x: 53, y: 53 });
    s = run(s, { type: 'dragCancel' });
    expect(s.diagram).toEqual(sample());
    s = run(s, { type: 'dragStart', hit: { list: 'objects', index: 0 } }, { type: 'dragMove', dx: 0, dy: 0 }, { type: 'dragEnd' });
    expect(s.past).toHaveLength(0);
  });

  it('drag with the grid on lands on a grid crossing', () => {
    let s = run(initialEditorState(sample()), { type: 'snap', on: true });
    s = run(s, { type: 'dragStart', hit: { list: 'players', index: 0 } }, { type: 'dragMove', dx: 3.3, dy: 1.2 }, { type: 'dragEnd' });
    expect(s.diagram.players[0]).toMatchObject({ x: 12, y: 12 });
    expect(snapToGrid([13.9, 13.9], 'half')).toEqual([12, 16]);
  });

  it('duplicate copies the selection a little aside with new player ids and selects the copies', () => {
    const r = duplicateItems(sample(), [
      { list: 'players', index: 0 },
      { list: 'arrows', index: 0 },
    ]);
    if (!r.ok) throw new Error('not copied');
    expect(r.diagram.players.map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
    expect(r.diagram.players[2]).toMatchObject({ x: 14, y: 14, side: 'A' });
    expect(r.diagram.arrows[1]).toEqual({ kind: 'pass', from: [14, 14], to: [34, 44] });
    expect(r.refs).toEqual([
      { list: 'players', index: 2 },
      { list: 'arrows', index: 1 },
    ]);
    let s = run(initialEditorState(sample()), { type: 'select', refs: [{ list: 'objects', index: 1 }] }, { type: 'duplicate' });
    expect(s.diagram.objects).toHaveLength(3);
    expect(s.selected).toEqual([{ list: 'objects', index: 2 }]);
    s = run(s, { type: 'undo' });
    expect(s.diagram.objects).toHaveLength(2);
  });

  it('align: in a row, in a column, even gaps', () => {
    const d: DrillDiagram = {
      ...emptyDiagram('full'),
      players: [
        { id: 'a', x: 10, y: 10, side: 'A' },
        { id: 'b', x: 20, y: 30, side: 'A' },
        { id: 'c', x: 60, y: 20, side: 'A' },
      ],
    };
    const refs = [0, 1, 2].map((index) => ({ list: 'players' as const, index }));
    expect(alignItems(d, refs, 'row').players.map((p) => p.y)).toEqual([20, 20, 20]);
    expect(alignItems(d, refs, 'column').players.map((p) => p.x)).toEqual([30, 30, 30]);
    expect(alignItems(d, refs, 'spread').players.map((p) => p.x)).toEqual([10, 35, 60]);
    // Undo
    let s = run(initialEditorState(d), { type: 'select', refs }, { type: 'align', how: 'row' });
    s = run(s, { type: 'undo' });
    expect(s.diagram).toEqual(d);
  });

  /** @critical owner r11 bug: toggling Riviin / Jonoon / Tasavälein ended with every item stacked on one point. */
  it('align: toggled over and over never stacks items; the same press again changes nothing', () => {
    const d: DrillDiagram = {
      ...emptyDiagram('full'),
      players: [
        { id: 'a', x: 10, y: 10, side: 'A' },
        { id: 'b', x: 20, y: 30, side: 'A' },
        { id: 'c', x: 60, y: 20, side: 'A' },
        { id: 'd', x: 40, y: 70, side: 'B' },
      ],
      objects: [{ id: 'o', type: 'cone', x: 30, y: 50 }],
    };
    const refs = [0, 1, 2, 3].map((index) => ({ list: 'players' as const, index })).concat([{ list: 'objects' as const, index: 0 }] as never);
    const k = evenK('full');
    const minGap = (dd: DrillDiagram) => {
      const pts = [...dd.players, ...dd.objects].map((p) => [p.x, p.y * k]);
      let m = Infinity;
      for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) m = Math.min(m, Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]));
      return m;
    };
    let s = run(initialEditorState(d), { type: 'select', refs });
    const seq = ['row', 'column', 'row', 'spread', 'column', 'spread', 'row', 'row', 'column', 'column', 'spread', 'spread'] as const;
    for (const how of seq) {
      const before = s;
      s = run(s, { type: 'align', how });
      // Never two items on (nearly) one point: at least ~1.5 disc widths apart.
      expect(minGap(s.diagram)).toBeGreaterThan(5);
      // The same press again: no change and no extra undo step.
      const again = run(s, { type: 'align', how });
      expect(again.diagram).toBe(s.diagram);
      expect(again.past.length).toBe(s.past.length);
      expect(before.selected).toEqual(s.selected);
    }
    // A row is one height, a column one line across.
    s = run(s, { type: 'align', how: 'row' });
    expect(new Set([...s.diagram.players, ...s.diagram.objects].map((p) => p.y)).size).toBe(1);
    s = run(s, { type: 'align', how: 'column' });
    expect(new Set([...s.diagram.players, ...s.diagram.objects].map((p) => p.x)).size).toBe(1);
    expect(minGap(s.diagram)).toBeGreaterThan(5);
  });

  it('align: items already on one point are fanned out around it, inside the board', () => {
    const d: DrillDiagram = {
      ...emptyDiagram('full'),
      players: [0, 1, 2].map((i) => ({ id: `p${i}`, x: 66, y: 50, side: 'A' as const })),
    };
    const refs = [0, 1, 2].map((index) => ({ list: 'players' as const, index }));
    for (const how of ['row', 'spread'] as const) {
      const xs = alignItems(d, refs, how).players.map((p) => p.x);
      expect(new Set(xs).size).toBe(3);
      expect(Math.max(...xs)).toBeLessThanOrEqual(68);
    }
    const ys = alignItems(d, refs, 'column').players.map((p) => p.y);
    expect(new Set(ys).size).toBe(3);
  });

  it('delete of a group, keyboard nudge (one step for a run of presses)', () => {
    let s = run(initialEditorState(sample()), { type: 'lasso', from: [0, 0], to: [35, 45] }, { type: 'deleteSelected' });
    expect(s.diagram.players).toHaveLength(0);
    expect(s.diagram.arrows).toHaveLength(0);
    s = run(s, { type: 'undo' }, { type: 'select', refs: [{ list: 'objects', index: 0 }] }, { type: 'nudge', dx: 1, dy: 0 }, { type: 'nudge', dx: 1, dy: 0 });
    expect(s.diagram.objects[0]).toMatchObject({ x: 52 });
    s = run(s, { type: 'undo' });
    expect(s.diagram).toEqual(sample());
  });

  it('translateItems keeps a single item on the board', () => {
    expect(translateItems(sample(), [{ list: 'objects', index: 1 }], 0, 50).objects[1]).toMatchObject({ y: 100 });
  });
});

describe('ready-made formations', () => {
  it.each(FORMATIONS.map((id) => [id]))('%s fits the board on every area and survives the normalizer', (id) => {
    for (const area of ['full', 'half', 'grid'] as const) {
      const r = addFormation(emptyDiagram(area), id);
      if (!r.ok) throw new Error('no room');
      expect(r.refs.length).toBeGreaterThan(0);
      expect(normalizeDrillDiagram(JSON.parse(JSON.stringify(r.diagram)))).toEqual(r.diagram);
    }
  });

  it('the formations are what they say', () => {
    const d = (id: (typeof FORMATIONS)[number]) => {
      const r = addFormation(emptyDiagram('grid'), id);
      if (!r.ok) throw new Error(id);
      return r.diagram;
    };
    expect(d('line4').players).toHaveLength(4);
    expect(d('teams3').players.map((p) => p.side).sort().join('')).toBe('AAABBB');
    expect(d('rondo4v1').players.map((p) => p.side).join('')).toBe('AAAAB');
    expect(d('rondo5v2').zones[0].kind).toBe('circle');
    expect(d('slalom').objects.filter((o) => o.type === 'pin')).toHaveLength(6);
    expect(d('ladder').objects.map((o) => o.type)).toContain('ladder');
    expect(d('linesFacing').arrows.map((a) => a.n)).toEqual([1, 2]);
    expect(d('freeDribble').zones[0].kind).toBe('rect');
  });

  it('a formation is one undo step, lands selected and switches to the select tool', () => {
    let s = run(initialEditorState(emptyDiagram('half')), { type: 'formation', id: 'rondo4v1' });
    expect(s.tool).toBe('select');
    expect(s.selected.length).toBe(s.diagram.players.length + s.diagram.objects.length + s.diagram.arrows.length + s.diagram.zones.length);
    s = run(s, { type: 'undo' });
    expect(isDiagramEmpty(s.diagram)).toBe(true);
  });

  /** @edge-case */
  it('a formation that does not fit the lists reports instead', () => {
    const full: DrillDiagram = {
      ...emptyDiagram(),
      players: Array.from({ length: TRAINING_LIMITS.DIAGRAM_ITEMS_MAX - 2 }, (_, i) => ({ id: `p${i}`, x: 1, y: 1, side: 'A' as const })),
    };
    const s = run(initialEditorState(full), { type: 'formation', id: 'teams3' });
    expect(s.full).toBe(true);
    expect(s.diagram).toBe(full);
  });
});

describe('the palette and the "last used" slot', () => {
  it('a tool picked outside the toolbar becomes the last used one; the toolbar ones do not', () => {
    let s = run(initialEditorState(null), { type: 'tool', tool: 'ladder' });
    expect(s.recent).toBe('ladder');
    s = run(s, { type: 'tool', tool: 'pass' });
    expect(s.recent).toBe('ladder');
  });

  it('clear keeps the area and the team colours; undo brings the items back', () => {
    let s = initialEditorState({ ...sample(), teams: { B: 'red' } });
    s = run(s, { type: 'clear' });
    expect(isDiagramEmpty(s.diagram)).toBe(true);
    expect(s.diagram.teams).toEqual({ B: 'red' });
    s = run(s, { type: 'undo' });
    expect(s.diagram.players).toHaveLength(2);
  });
});

/**
 * #23 (owner 2026-12-06) and round 2 (owner 2026-12-10): the full screen board
 * takes the largest size between the bar and the tools. Portrait only: a half
 * pitch is always shown turned 90 degrees (goal on the right), whatever the
 * phone does; a full pitch and the squares stay upright. The stored drawing
 * never changes.
 */
describe('full screen board sizing (fitBoard)', () => {
  // 360 x 740 portrait: 348 across, 610 between the bar and the tool row.
  const portrait = { w: 348, h: 610 };
  // The same phone held sideways: nothing turns differently.
  const sideways = { w: 524, h: 298 };

  it('half pitch: turned, using the height (upright it was 348 x 256, about a third of the screen)', () => {
    const fit = fitBoard(portrait, 'half', 300);
    expect(fit.turned).toBe(true);
    expect(fit.width).toBe(473); // the board's own width runs down the screen
    expect(fit.height).toBe(348);
    expect({ w: fit.boxW, h: fit.boxH }).toEqual({ w: fit.height, h: fit.width });
    expect(fit.boxW).toBeLessThanOrEqual(portrait.w);
    expect(fit.boxH).toBeLessThanOrEqual(portrait.h);
    expect(fit.boxW * fit.boxH).toBeGreaterThan(348 * 256 * 1.8);
  });

  it('full pitch: upright, filling the width', () => {
    const fit = fitBoard(portrait, 'full', 300);
    expect(fit).toMatchObject({ turned: false, width: 348, boxW: 348 });
    expect(fit.boxH).toBeLessThanOrEqual(portrait.h);
  });

  it('a phone held sideways changes the size only, never the orientation', () => {
    expect(fitBoard(sideways, 'half', 300).turned).toBe(true);
    expect(fitBoard(sideways, 'full', 300).turned).toBe(false);
    const half = fitBoard(sideways, 'half', 300);
    expect(half.boxH).toBeLessThanOrEqual(sideways.h);
    expect(half.boxW).toBeLessThanOrEqual(sideways.w);
  });

  it('a square board never turns; an unmeasured slot uses the fallback width across the screen', () => {
    expect(fitBoard(portrait, 'grid', 300)).toMatchObject({ turned: false, width: 348, height: 348 });
    expect(fitBoard(portrait, 'quarter', 300).turned).toBe(false);
    expect(fitBoard({ w: 0, h: 0 }, 'full', 300)).toMatchObject({ turned: false, width: 300 });
    // Turned, the fallback is the box's width (the board's height).
    expect(fitBoard({ w: 0, h: 0 }, 'half', 300)).toMatchObject({ turned: true, boxW: 300 });
  });

  it('maps a point on the turned box back onto the board (and the inverse holds)', () => {
    // Board 473 x 348, box 348 x 473: the board's top edge runs down the box's right side.
    expect(boxToBoard(348, 0, 348, 473, true)).toEqual({ x: 0, y: 0, w: 473, h: 348 }); // board top-left
    expect(boxToBoard(0, 0, 348, 473, true)).toEqual({ x: 0, y: 348, w: 473, h: 348 }); // board bottom-left
    expect(boxToBoard(0, 473, 348, 473, true)).toEqual({ x: 473, y: 348, w: 473, h: 348 }); // board bottom-right
    expect(boxToBoard(100, 225, 348, 473, true)).toEqual({ x: 225, y: 248, w: 473, h: 348 });
    // The CSS turn (translate(H) rotate(90)) sends board (bx, by) to box (H - by, bx).
    for (const [bx, by] of [[10, 20], [225, 248], [472, 1]]) {
      const back = boxToBoard(348 - by, bx, 348, 473, true);
      expect([back.x, back.y]).toEqual([bx, by]);
    }
    expect(boxToBoard(12, 34, 340, 250, false)).toEqual({ x: 12, y: 34, w: 340, h: 250 });
  });

  /** Owner 2026-12-10: the display's turn and the stored drawing map both ways, exactly. */
  it('the rotation mapping round-trips: board -> box -> board and box -> board -> box', () => {
    const W = 473;
    const H = 348;
    for (const turned of [true, false]) {
      const boxW = turned ? H : W;
      const boxH = turned ? W : H;
      for (const [bx, by] of [[0, 0], [10, 20], [225, 248], [472, 1], [W, H]]) {
        const onBox = boardToBox(bx, by, W, H, turned);
        expect([onBox.w, onBox.h]).toEqual([boxW, boxH]);
        const back = boxToBoard(onBox.x, onBox.y, onBox.w, onBox.h, turned);
        expect([back.x, back.y, back.w, back.h]).toEqual([bx, by, W, H]);
      }
      for (const [x, y] of [[0, 0], [100, 225], [boxW, boxH]]) {
        const onBoard = boxToBoard(x, y, boxW, boxH, turned);
        const again = boardToBox(onBoard.x, onBoard.y, onBoard.w, onBoard.h, turned);
        expect([again.x, again.y]).toEqual([x, y]);
      }
    }
    // Turned: the board's top edge is the box's right side; its left edge the box's top.
    expect(boardToBox(0, 0, W, H, true)).toMatchObject({ x: H, y: 0 });
    expect(boardToBox(W, 0, W, H, true)).toMatchObject({ x: H, y: W });
    expect(boardToBox(0, H, W, H, true)).toMatchObject({ x: 0, y: 0 });
  });

  /** Owner 2026-12-10: what is read stays upright on a turned display; goals keep to the pitch. */
  it('drawn rotation: the coach and the things the coach cannot turn turn back; texts count from the screen', () => {
    for (const type of ['coach', 'cone', 'cone_tall', 'pin', 'pole', 'ball', 'balls', 'marker', 'ring'] as const) {
      expect(keepsUpright(type)).toBe(true);
      expect(objectDrawnRot({ type }, 90)).toBe(-90);
      expect(objectDrawnRot({ type }, 0)).toBe(0);
    }
    for (const type of ['goal', 'goal_small', 'ladder', 'hurdle', 'mannequin'] as const) {
      expect(keepsUpright(type)).toBe(false);
      // Turned with the pitch: the stored turn, whatever the display.
      expect(objectDrawnRot({ type, rot: 30 }, 90)).toBe(30);
      expect(objectDrawnRot({ type }, 90)).toBe(0);
    }
    // On screen = the board's turn + the drawn turn: rot 0 is upright on every display.
    expect(90 + textDrawnRot({}, 90)).toBe(0);
    expect(textDrawnRot({ rot: 45 }, 0)).toBe(45);
    expect(90 + textDrawnRot({ rot: 45 }, 90)).toBe(45);
  });

  it('a text on a turned display: hit along the screen, its turn handle above it on the screen, a drag sets the screen angle', () => {
    const d: DrillDiagram = { ...emptyDiagram('grid'), texts: [{ x: 34, y: 50, text: 'Long label text' }] };
    const W = 300;
    const H = 300;
    const fontPx = Math.max(11, W * 0.042);
    // A tap along the text's screen line: unturned that is board x, turned it is board y.
    const alongBoardY: DiagramPoint = [34, 50 + ((fontPx * 3) / H) * 100];
    expect(hitTest(d, alongBoardY, W, H, 10, 6, 90)).toEqual({ list: 'texts', index: 0 });
    expect(hitTest(d, alongBoardY, W, H, 10, 6, 0)).toBeNull();
    const [unturned] = handlesFor(d, { list: 'texts', index: 0 }, W, H, 12);
    const [turned] = handlesFor(d, { list: 'texts', index: 0 }, W, H, 12, null, 90);
    const cx = (34 / 68) * W;
    const cy = (50 / 100) * H;
    expect(unturned.at[0]).toBeCloseTo(cx, 5);
    expect(unturned.at[1]).toBeLessThan(cy);
    // Turned +90 on the screen: the screen's up is the board's left.
    expect(turned.at[0]).toBeLessThan(cx);
    expect(turned.at[1]).toBeCloseTo(cy, 5);
    // Dragging the handle straight up on the screen (the board's left) keeps the text upright: rot 0.
    let state = initialEditorState(d);
    state = diagramEditorReducer(state, { type: 'select', refs: [{ list: 'texts', index: 0 }] });
    state = diagramEditorReducer(state, { type: 'dragHandle', handle: 'rotate', at: [10, 50], turn: 90 });
    expect(state.diagram.texts[0].rot).toBeUndefined();
    // Unturned, the same drag would have laid it on its side.
    const flat = diagramEditorReducer(diagramEditorReducer(initialEditorState(d), { type: 'select', refs: [{ list: 'texts', index: 0 }] }), {
      type: 'dragHandle',
      handle: 'rotate',
      at: [10, 50],
    });
    expect(flat.diagram.texts[0].rot).toBe(270);
  });

  it('arrow keys move what the user sees on a turned board', () => {
    expect(turnedNudge(1, 0, true)).toEqual([0, -1]); // screen right = up the board
    expect(turnedNudge(0, 1, true)).toEqual([1, 0]); // screen down = right on the board
    expect(turnedNudge(1, 0, false)).toEqual([1, 0]);
  });
});

// ---------------------------------------------------------------------------
// Phases (plan section 13.12 #33)
// ---------------------------------------------------------------------------

/** Two players, a ball (o1) and a turned small goal (o2) with an arrow; frame 2 moves the ball and p1. */
const phased = (): DrillDiagram => ({
  v: 2,
  area: 'grid',
  players: [
    { id: 'p1', x: 10, y: 10, side: 'A' },
    { id: 'p2', x: 50, y: 50, side: 'B', label: '7' },
  ],
  objects: [
    { id: 'o1', type: 'ball', x: 12, y: 12 },
    { id: 'o2', type: 'goal_small', x: 34, y: 95, rot: 350 },
  ],
  arrows: [{ kind: 'pass', from: [12, 12], to: [50, 50] }],
  zones: [],
  texts: [{ x: 5, y: 5, text: 'A' }],
  phases: [
    { at: { o1: { x: 50, y: 50 }, p1: { x: 20, y: 30 }, o2: { x: 34, y: 95, rot: 10 } }, arrows: [{ kind: 'run', from: [20, 30], to: [30, 60] }] },
    // Frame 3 lists only p1: the rest stays where frame 2 put it.
    { at: { p1: { x: 30, y: 60 } }, arrows: [] },
  ],
});

describe('phases: frames of a drill (#33)', () => {
  it('counts frames; a diagram without phases is one frame and is returned unchanged', () => {
    const still = emptyDiagram('grid');
    expect(frameCount(still)).toBe(1);
    expect(hasPhases(still)).toBe(false);
    expect(diagramAtFrame(still, 0)).toBe(still);
    expect(diagramAtFrame(still, 3)).toBe(still);
    expect(frameCount(phased())).toBe(3);
    expect(frameCount(null)).toBe(0);
  });

  it('draws a frame: its positions (carried forward when not listed), its arrows, the shared rest', () => {
    const d = phased();
    const f1 = diagramAtFrame(d, 0);
    expect(f1.phases).toBeUndefined();
    expect(f1.players[0]).toMatchObject({ x: 10, y: 10 });
    expect(f1.arrows).toEqual(d.arrows);
    const f2 = diagramAtFrame(d, 1);
    expect(f2.players[0]).toMatchObject({ id: 'p1', x: 20, y: 30 });
    expect(f2.players[1]).toEqual(d.players[1]);
    expect(f2.objects[0]).toMatchObject({ id: 'o1', x: 50, y: 50 });
    expect(f2.objects[1]).toMatchObject({ rot: 10 });
    expect(f2.arrows).toEqual([{ kind: 'run', from: [20, 30], to: [30, 60] }]);
    expect(f2.texts).toEqual(d.texts);
    const f3 = diagramAtFrame(d, 2);
    expect(f3.players[0]).toMatchObject({ x: 30, y: 60 });
    // The ball stays where frame 2 left it.
    expect(f3.objects[0]).toMatchObject({ x: 50, y: 50 });
    expect(f3.arrows).toEqual([]);
    // Out of range: the nearest frame.
    expect(diagramAtFrame(d, 9).players[0]).toMatchObject({ x: 30, y: 60 });
  });

  it('gives things ids once, keeping unique ones and renaming a duplicate copy', () => {
    const d: DrillDiagram = {
      ...emptyDiagram('grid'),
      players: [{ id: 'o1', x: 1, y: 1, side: 'A' }],
      objects: [
        { type: 'cone', x: 1, y: 1 },
        { id: 'o5', type: 'ball', x: 2, y: 2 },
        { id: 'o5', type: 'ball', x: 3, y: 3 },
      ],
    };
    const ids = withObjectIds(d).objects.map((o) => o.id);
    expect(ids[1]).toBe('o5');
    expect(new Set(ids).size).toBe(3);
    expect(ids).not.toContain('o1'); // a player's id
    const once = withObjectIds(d);
    expect(withObjectIds(once)).toBe(once);
  });

  it('"+" adds a copy of the frame shown after it, without arrows; at most six frames (phase 1)', () => {
    const still: DrillDiagram = { ...emptyDiagram('grid'), players: [{ id: 'p1', x: 10, y: 10, side: 'A' }], objects: [{ type: 'ball', x: 11, y: 11 }], arrows: [{ kind: 'pass', from: [1, 1], to: [5, 5] }] };
    const one = addFrame(still, 0);
    expect(one.ok).toBe(true);
    if (!one.ok) return;
    expect(one.frame).toBe(1);
    expect(frameCount(one.diagram)).toBe(2);
    expect(one.diagram.objects[0].id).toBe('o1');
    expect(diagramAtFrame(one.diagram, 1).players[0]).toMatchObject({ x: 10, y: 10 });
    expect(diagramAtFrame(one.diagram, 1).arrows).toEqual([]);
    // Frame 1 is untouched.
    expect(diagramAtFrame(one.diagram, 0).arrows).toEqual(still.arrows);
    expect(TRAINING_LIMITS.DIAGRAM_FRAMES_MAX).toBe(6);
    let d = one.diagram;
    for (let i = 0; i < 4; i++) {
      const r = addFrame(d, frameCount(d) - 1);
      if (!r.ok) throw new Error('add');
      d = r.diagram;
    }
    expect(frameCount(d)).toBe(TRAINING_LIMITS.DIAGRAM_FRAMES_MAX);
    expect(addFrame(d, 0).ok).toBe(false);
  });

  it('a copy of a middle frame lands right after it', () => {
    const r = addFrame(phased(), 1);
    if (!r.ok) throw new Error('add');
    expect(r.frame).toBe(2);
    expect(diagramAtFrame(r.diagram, 2).players[0]).toMatchObject({ x: 20, y: 30 });
    expect(diagramAtFrame(r.diagram, 3).players[0]).toMatchObject({ x: 30, y: 60 });
  });

  it('deletes a frame (frame 1 too: frame 2 takes its place) and the last one left stays', () => {
    const d = phased();
    const r = removeFrame(d, 0);
    if (!r.ok) throw new Error('remove');
    expect(frameCount(r.diagram)).toBe(2);
    expect(r.diagram.players[0]).toMatchObject({ x: 20, y: 30 });
    expect(r.diagram.arrows).toEqual(d.phases![0].arrows);
    expect(r.frame).toBe(0);
    const middle = removeFrame(d, 1);
    if (!middle.ok) throw new Error('remove');
    // Frame 3 keeps its own picture (positions it inherited from frame 2 included).
    expect(diagramAtFrame(middle.diagram, 1).objects[0]).toMatchObject({ x: 50, y: 50 });
    expect(diagramAtFrame(middle.diagram, 1).players[0]).toMatchObject({ x: 30, y: 60 });
    const last = removeFrame(removeFrame(middle.diagram, 1).ok ? (removeFrame(middle.diagram, 1) as { diagram: DrillDiagram }).diagram : middle.diagram, 0);
    expect(last.ok).toBe(false);
  });

  it('removing down to one frame leaves an ordinary diagram (no phases)', () => {
    const r = removeFrame(removeFrame(phased(), 2).ok ? (removeFrame(phased(), 2) as { diagram: DrillDiagram }).diagram : phased(), 1);
    if (!r.ok) throw new Error('remove');
    expect(r.diagram.phases).toBeUndefined();
    expect(r.diagram.players[0]).toMatchObject({ x: 10, y: 10 });
  });

  it('moves a frame earlier / later (frame 1 included) and refuses past the ends', () => {
    const d = phased();
    const r = moveFrame(d, 1, -1);
    if (!r.ok) throw new Error('move');
    expect(r.frame).toBe(0);
    expect(r.diagram.players[0]).toMatchObject({ x: 20, y: 30 });
    expect(diagramAtFrame(r.diagram, 1).players[0]).toMatchObject({ x: 10, y: 10 });
    expect(diagramAtFrame(r.diagram, 1).arrows).toEqual(d.arrows);
    expect(moveFrame(d, 0, -1).ok).toBe(false);
    expect(moveFrame(d, 2, 1).ok).toBe(false);
  });

  it('folds an edited later frame back: moves to that frame, added / deleted items and colours to all', () => {
    const d = phased();
    const view = diagramAtFrame(d, 1);
    const edited: DrillDiagram = {
      ...view,
      players: [{ ...view.players[0], x: 40, y: 40 }, { ...view.players[1], label: '9' }, { id: 'p3', x: 60, y: 60, side: 'N' }],
      objects: [view.objects[0], { type: 'cone', x: 5, y: 90 }],
      arrows: [],
    };
    const doc = foldFrame(d, 1, edited);
    // Frame 1 keeps p1's spot and its arrows; the new label holds everywhere.
    expect(doc.players[0]).toMatchObject({ x: 10, y: 10 });
    expect(doc.players[1].label).toBe('9');
    expect(doc.arrows).toEqual(d.arrows);
    expect(diagramAtFrame(doc, 1).players[0]).toMatchObject({ x: 40, y: 40 });
    expect(diagramAtFrame(doc, 1).arrows).toEqual([]);
    // The new player stands on the same spot in frame 1 and frame 3; the new cone got an id.
    expect(diagramAtFrame(doc, 0).players[2]).toMatchObject({ id: 'p3', x: 60, y: 60 });
    expect(diagramAtFrame(doc, 2).players[2]).toMatchObject({ x: 60, y: 60 });
    expect(doc.objects).toHaveLength(2);
    // A fresh id: the deleted goal's (o2) is never reused, so its old frame entries cannot move the cone.
    expect(doc.objects[1].id).toBeTruthy();
    expect(doc.objects[1].id).not.toBe('o2');
    // The deleted goal (o2) is gone from every frame.
    expect(doc.phases!.every((f) => !('o2' in f.at))).toBe(true);
  });

  it('folds frame 1: the diagram itself, the later frames kept', () => {
    const d = phased();
    const view = diagramAtFrame(d, 0);
    const doc = foldFrame(d, 0, { ...view, players: [{ ...view.players[0], x: 1, y: 1 }, view.players[1]] });
    expect(doc.players[0]).toMatchObject({ x: 1, y: 1 });
    expect(diagramAtFrame(doc, 1).players[0]).toMatchObject({ x: 20, y: 30 });
    // Without phases a fold is the view itself.
    const still = emptyDiagram('grid');
    expect(foldFrame(still, 0, still)).toBe(still);
  });

  describe('tweenFrames (interpolation)', () => {
    it('starts on the first frame and ends on the second, arrows fully shown', () => {
      const d = phased();
      expect(tweenFrames(d, 0, 1, 0)).toEqual({ diagram: diagramAtFrame(d, 0), arrowOpacity: 1 });
      expect(tweenFrames(d, 0, 1, 1)).toEqual({ diagram: diagramAtFrame(d, 1), arrowOpacity: 1 });
      expect(tweenFrames(d, 0, 1, -2).diagram).toEqual(diagramAtFrame(d, 0));
      expect(tweenFrames(d, 0, 1, 5).diagram).toEqual(diagramAtFrame(d, 1));
    });

    it('moves players and the ball part of the way, eased (symmetric at the middle)', () => {
      const d = phased();
      const mid = tweenFrames(d, 0, 1, 0.5).diagram;
      // p1 10,10 -> 20,30; the ball 12,12 -> 50,50: on the way, on the straight line between.
      const p = mid.players[0];
      expect(p.x).toBeGreaterThan(10);
      expect(p.x).toBeLessThan(20);
      expect((p.y - 10) / (p.x - 10)).toBeCloseTo(2, 1);
      expect(mid.objects[0].x).toBeGreaterThan(12);
      expect(mid.objects[0].x).toBeLessThan(50);
      // Eased (the Pelikirja's standard curve), not linear: half the time is not half the way.
      expect(p.x).not.toBeCloseTo(15, 1);
      // Further along at every later moment.
      const xs = [0.1, 0.3, 0.6, 0.9].map((t) => tweenFrames(d, 0, 1, t).diagram.objects[0].x);
      expect([...xs].sort((a, b) => a - b)).toEqual(xs);
      // Something that does not move stays put.
      expect(mid.players[1]).toEqual(d.players[1]);
    });

    it('turns a thing the short way round (350 -> 10 through 0)', () => {
      const mid = tweenFrames(phased(), 0, 1, 0.5).diagram;
      const rot = mid.objects[1].rot ?? 0;
      // Through 0, never the long way via 180.
      expect(rot < 15 || rot > 345).toBe(true);
    });

    it('fades the old arrows out, then the new ones in', () => {
      const d = phased();
      const a = tweenFrames(d, 0, 1, 0.2);
      expect(a.diagram.arrows).toEqual(d.arrows);
      expect(a.arrowOpacity).toBeCloseTo(0.6);
      const b = tweenFrames(d, 0, 1, 0.8);
      expect(b.diagram.arrows).toEqual(d.phases![0].arrows);
      expect(b.arrowOpacity).toBeCloseTo(0.6);
    });

    it('also runs backwards (a step back) and the transition is about 1.2 s', () => {
      const d = phased();
      expect(tweenFrames(d, 1, 0, 1).diagram).toEqual(diagramAtFrame(d, 0));
      expect(PHASE_TWEEN_MS).toBe(1200);
    });

    describe('following the drawn arrows (not as the crow flies)', () => {
      type Arrow = DrillDiagram['arrows'][number];
      /** p1 from 10,10 to `end`; the ball (o1) from `ball[0]` to `ball[1]`; `arrows` drawn in frame 1. */
      const run = (arrows: Arrow[], end: [number, number] = [10, 50], ball: [[number, number], [number, number]] = [[60, 90], [60, 90]]): DrillDiagram => ({
        v: 2,
        area: 'grid',
        players: [{ id: 'p1', x: 10, y: 10, side: 'A' }],
        objects: [{ id: 'o1', type: 'ball', x: ball[0][0], y: ball[0][1] }],
        arrows,
        zones: [],
        texts: [],
        phases: [{ at: { p1: { x: end[0], y: end[1] }, o1: { x: ball[1][0], y: ball[1][1] } }, arrows: [] }],
      });
      const at = (d: DrillDiagram, t: number, back = false) => {
        const m = tweenFrames(d, back ? 1 : 0, back ? 0 : 1, t).diagram;
        return { p: [m.players[0].x, m.players[0].y] as const, ball: [m.objects[0].x, m.objects[0].y] as const };
      };
      /** The grid's disc radius at the normal size (diagram units across). */
      const DISC = 68 * DISC_SHARE.grid;
      /** The time at which the (asymmetric) standard easing has gone the share `e` of the way. */
      const timeFor = (e: number) => {
        let lo = 0;
        let hi = 1;
        for (let i = 0; i < 40; i++) {
          const m = (lo + hi) / 2;
          if (easeStandard(m) < e) lo = m;
          else hi = m;
        }
        return (lo + hi) / 2;
      };
      const HALF = timeFor(0.5);

      it('a bent run: the player is on the curve halfway, not on the straight line', () => {
        const arrow: Arrow = { kind: 'run', from: [10, 10], to: [10, 50], bend: 0.5 };
        const d = run([arrow]);
        const { p } = at(d, HALF);
        // Half the eased way is half the length (arc-length): the curve's middle.
        const mid = arrowMiddle(arrow, d);
        expect(p[0]).toBeCloseTo(mid[0], 0);
        expect(p[1]).toBeCloseTo(mid[1], 0);
        expect(Math.abs(p[0] - 10)).toBeGreaterThan(5);
        // It starts and ends exactly on its spots.
        expect(at(d, 0.001).p[0]).toBeCloseTo(10, 0);
        expect(at(d, 0.999).p[1]).toBeCloseTo(50, 0);
      });

      it('stays on the drawn curve all the way', () => {
        const arrow: Arrow = { kind: 'run', from: [10, 10], to: [10, 50], bend: 0.5 };
        const d = run([arrow]);
        const k = evenK(d);
        const c = [10 - 0.5 * 40 * k, 30 * k]; // bendControl in even units
        const onCurve = ([x, y]: readonly [number, number]) => {
          // Solve the quadratic's t from y (y is linear in t here, the chord being vertical).
          const tt = (y * k - 10 * k) / (40 * k);
          const u = 1 - tt;
          return Math.abs(u * u * 10 + 2 * u * tt * c[0] + tt * tt * 10 - x);
        };
        for (const t of [0.15, 0.3, 0.7, 0.85]) expect(onCurve(at(d, t).p)).toBeLessThan(0.15);
      });

      it('a route through waypoints: halfway is the (symmetric) waypoint', () => {
        const d = run([{ kind: 'run', from: [10, 10], via: [[30, 30]], to: [10, 50] }]);
        const { p } = at(d, HALF);
        expect(p[0]).toBeCloseTo(30, 0);
        expect(p[1]).toBeCloseTo(30, 0);
      });

      it('no arrow to where the player ends up: the straight line, as before', () => {
        // The run ends elsewhere (40,50): the player never follows an arrow that ends somewhere else.
        const d = run([{ kind: 'run', from: [10, 10], to: [40, 50], bend: 0.5 }]);
        expect(at(d, HALF).p[0]).toBe(10);
        // A pass does not carry a player either.
        expect(at(run([{ kind: 'pass', from: [10, 10], to: [10, 50], bend: 0.5 }]), HALF).p[0]).toBe(10);
      });

      it('a pass: the ball follows the bent pass from the feet to its end', () => {
        const pass: Arrow = { kind: 'pass', from: [10, 10], to: [10, 50], bend: 0.4 };
        // The ball at the feet (beside the disc), passed onto the arrow's end; p1 stays put.
        const d = run([pass], [10, 10], [[12.5, 10], [10, 50]]);
        const { ball, p } = at(d, HALF);
        const mid = arrowMiddle(pass, d);
        // Halfway along the curve, half of its start offset (2.5 across) still applied.
        expect(ball[0]).toBeCloseTo(mid[0] + 1.25, 0);
        expect(ball[1]).toBeCloseTo(mid[1], 0);
        expect(p).toEqual([10, 10]);
        expect(at(d, 0.999).ball[0]).toBeCloseTo(10, 0);
      });

      it('a dribble: the player and the ball at the feet bow the same way together', () => {
        const drib: Arrow = { kind: 'drib', from: [10, 10], to: [10, 50], bend: -0.5 };
        const d = run([drib], [10, 50], [[11, 11], [11, 51]]);
        const { p, ball } = at(d, HALF);
        const mid = arrowMiddle(drib, d);
        expect(p[0]).toBeCloseTo(mid[0], 0);
        expect(p[0]).toBeGreaterThan(15);
        expect(ball[0]).toBeCloseTo(p[0] + 1, 1);
        expect(ball[1]).toBeCloseTo(p[1] + 1, 1);
      });

      it('tolerance: an end within one disc radius of the spot counts, beyond it does not', () => {
        const arrow: Arrow = { kind: 'run', from: [10, 10], to: [10, 50], bend: 0.5 };
        expect(FOLLOW_PLAYER_REACH).toBe(1);
        // The player dropped just inside the disc's reach of the arrow's end: it follows the curve.
        expect(Math.abs(at(run([arrow], [10 + DISC - 0.1, 50]), HALF).p[0] - 10)).toBeGreaterThan(5);
        // Just outside: straight.
        const out = at(run([arrow], [10 + DISC + 0.1, 50]), HALF).p[0];
        expect(out).toBeGreaterThan(10);
        expect(out).toBeLessThan(10 + DISC + 0.1);
        // The start too: an arrow drawn from elsewhere is not this player's.
        expect(at(run([{ ...arrow, from: [10 + DISC + 0.1, 10] }]), HALF).p[0]).toBe(10);
      });

      it('several candidates: the arrow with the nearest ends wins', () => {
        const a1: Arrow = { kind: 'run', from: [10, 10], to: [10, 50], bend: 0.5 };
        const a2: Arrow = { kind: 'run', from: [10, 10], to: [11, 50], bend: -0.5 };
        // Both within reach; p1 ends on a2's end, so it bows a2's way (right), not a1's (left).
        expect(at(run([a1, a2], [11, 50]), HALF).p[0]).toBeGreaterThan(15);
        expect(at(run([a2, a1], [10, 50]), HALF).p[0]).toBeLessThan(5);
      });

      it('a step back retraces the same curve; a jump over frames moves straight', () => {
        const arrow: Arrow = { kind: 'run', from: [10, 10], to: [10, 50], bend: 0.5 };
        const d = run([arrow]);
        const fwd = at(d, 0.3).p;
        // Back from frame 2: at the moment the eased share is 1 - ease(0.3), it stands where it stood at 0.3.
        const back = at(d, timeFor(1 - easeStandard(0.3)), true).p;
        expect(back[0]).toBeCloseTo(fwd[0], 1);
        expect(back[1]).toBeCloseTo(fwd[1], 1);
        const three: DrillDiagram = { ...d, phases: [...d.phases!, { at: { p1: { x: 10, y: 90 } }, arrows: [] }] };
        expect(tweenFrames(three, 0, 2, 0.5).diagram.players[0].x).toBe(10);
      });
    });
  });

  describe('editor reducer with frames', () => {
    const start = (d: DrillDiagram = phased()): DiagramEditorState => ({ ...initialEditorState(d), tool: 'select' });

    it('opens on frame 1; switching frames draws that frame and lets go of the selection', () => {
      let s = start();
      expect(s.frame).toBe(0);
      expect(s.diagram.phases).toBeUndefined();
      s = diagramEditorReducer(s, { type: 'select', refs: [{ list: 'players', index: 0 }] });
      s = diagramEditorReducer(s, { type: 'frame', index: 1 });
      expect(s.frame).toBe(1);
      expect(s.selected).toEqual([]);
      expect(s.diagram.players[0]).toMatchObject({ x: 20, y: 30 });
      expect(s.past).toHaveLength(0);
    });

    it('a move in frame 2 changes only frame 2 and is one undo step', () => {
      let s = diagramEditorReducer(start(), { type: 'frame', index: 1 });
      s = diagramEditorReducer(s, { type: 'dragStart', hit: { list: 'players', index: 0 } });
      s = diagramEditorReducer(s, { type: 'dragMove', dx: 40, dy: 50 });
      s = diagramEditorReducer(s, { type: 'dragEnd' });
      expect(s.diagram.players[0]).toMatchObject({ x: 60, y: 80 });
      expect(s.doc.players[0]).toMatchObject({ x: 10, y: 10 });
      expect(diagramAtFrame(s.doc, 1).players[0]).toMatchObject({ x: 60, y: 80 });
      s = diagramEditorReducer(s, { type: 'undo' });
      expect(diagramAtFrame(s.doc, 1).players[0]).toMatchObject({ x: 20, y: 30 });
      expect(s.frame).toBe(1);
    });

    it('a drag in frame 2 is folded in at its end', () => {
      let s = diagramEditorReducer(start(), { type: 'frame', index: 1 });
      s = diagramEditorReducer(s, { type: 'dragStart', hit: { list: 'objects', index: 0 } });
      s = diagramEditorReducer(s, { type: 'dragMove', dx: -10, dy: 0 });
      expect(s.doc).toEqual(phased()); // nothing stored mid-drag
      s = diagramEditorReducer(s, { type: 'dragEnd' });
      expect(diagramAtFrame(s.doc, 1).objects[0]).toMatchObject({ x: 40, y: 50 });
      expect(s.doc.objects[0]).toMatchObject({ x: 12, y: 12 });
      expect(s.past).toHaveLength(1);
    });

    it('places an item in frame 3: it is in every frame (with an id) and deleting it removes it from all', () => {
      let s = diagramEditorReducer(start(), { type: 'frame', index: 2 });
      s = diagramEditorReducer(s, { type: 'tool', tool: 'cone' });
      s = diagramEditorReducer(s, { type: 'tap', at: [30, 30], hit: null });
      expect(s.doc.objects).toHaveLength(3);
      const id = s.doc.objects[2].id;
      expect(id).toBeTruthy();
      expect(s.diagram.objects[2].id).toBe(id);
      expect(diagramAtFrame(s.doc, 0).objects[2]).toMatchObject({ x: 30, y: 30 });
      s = diagramEditorReducer(s, { type: 'select', refs: [{ list: 'objects', index: 2 }] });
      s = diagramEditorReducer(s, { type: 'deleteSelected' });
      expect(s.doc.objects).toHaveLength(2);
      expect(s.doc.phases!.every((f) => !(id! in f.at))).toBe(true);
    });

    it('add / delete / move frame are undoable steps; clear empties every frame', () => {
      let s = start({ ...emptyDiagram('grid'), players: [{ id: 'p1', x: 10, y: 10, side: 'A' }] });
      s = diagramEditorReducer(s, { type: 'addFrame' });
      expect(frameCount(s.doc)).toBe(2);
      expect(s.frame).toBe(1);
      s = diagramEditorReducer(s, { type: 'moveFrame', dir: -1 });
      expect(s.frame).toBe(0);
      s = diagramEditorReducer(s, { type: 'removeFrame' });
      expect(frameCount(s.doc)).toBe(1);
      s = diagramEditorReducer(s, { type: 'undo' });
      expect(frameCount(s.doc)).toBe(2);
      s = diagramEditorReducer(s, { type: 'clear' });
      expect(frameCount(s.doc)).toBe(1);
      expect(isDiagramEmpty(s.doc)).toBe(true);
      expect(s.frame).toBe(0);
    });

    it('a drill without phases edits exactly as before (the document is the diagram)', () => {
      let s: DiagramEditorState = { ...initialEditorState(null), tool: 'playerA' };
      s = diagramEditorReducer(s, { type: 'tap', at: [10, 10], hit: null });
      expect(s.doc).toBe(s.diagram);
      expect(s.doc.phases).toBeUndefined();
      expect(s.doc.objects.every((o) => o.id === undefined)).toBe(true);
    });
  });
});


// ---------------------------------------------------------------------------
// Route arrows (waypoints) and the pen (owner 2026-12-08: a slalom needs more
// than one bend; free drawing).
// ---------------------------------------------------------------------------

/** The smallest distance from p to the polyline's points. */
const nearestOn = (poly: DiagramPoint[], p: DiagramPoint) => Math.min(...poly.map((q) => Math.hypot(q[0] - p[0], q[1] - p[1])));

describe('route curves', () => {
  const pts: DiagramPoint[] = [
    [10, 90],
    [20, 70],
    [10, 50],
    [20, 30],
    [10, 10],
  ];

  it('the smooth curve passes through every point, one Bézier piece per gap', () => {
    const pieces = smoothBeziers(pts);
    expect(pieces).toHaveLength(4);
    pieces.forEach((b, i) => {
      expect(b[0]).toEqual(pts[i]);
      expect(b[3]).toEqual(pts[i + 1]);
    });
    const poly = smoothPolyline(pts, 1);
    for (const p of pts) expect(nearestOn(poly, p)).toBeLessThan(1e-9);
    // It weaves: it reaches both sides of the middle line x = 15.
    expect(Math.max(...poly.map((p) => p[0]))).toBeGreaterThanOrEqual(20);
    expect(Math.min(...poly.map((p) => p[0]))).toBeLessThanOrEqual(10);
    // A pen stroke's path is the same curve as Béziers.
    expect(smoothPathD(pts).match(/C/g)).toHaveLength(4);
  });

  it('the head lies along the curve at the end (tangent), stopped short of the end', () => {
    const px = pts.map(([x, y]): DiagramPoint => [x * 4, y * 4]);
    for (const kind of ['pass', 'run', 'drib'] as const) {
      const g = routeGeometry(px, kind, 3, 12);
      // 12 px short of the end along the curve, pointing on towards it.
      const end = px[px.length - 1];
      const toEnd: DiagramPoint = [end[0] - g.end[0], end[1] - g.end[1]];
      const len = Math.hypot(...toEnd);
      expect(len).toBeGreaterThan(9);
      expect(len).toBeLessThan(13);
      expect(Math.hypot(...g.dir)).toBeCloseTo(1);
      expect((toEnd[0] * g.dir[0] + toEnd[1] * g.dir[1]) / len).toBeGreaterThan(0.95);
      expect(g.d.startsWith('M40.0 360.0')).toBe(true);
    }
    // A dribble waves along it: many more pieces than a pass.
    expect(routeGeometry(px, 'drib', 3, 12).d.length).toBeGreaterThan(routeGeometry(px, 'pass', 3, 12).d.length);
  });

  /** Owner r13: the shaft stops at the head's base (its round cap never pokes past the tip). */
  it('arrowShaft: the shaft ends at the base of the head, on the head\'s axis, for every kind and path', () => {
    const px = pts.map(([x, y]): DiagramPoint => [x * 4, y * 4]);
    const head = 14;
    const pathEnd = (d: string): DiagramPoint => {
      const n = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
      return [n[n.length - 2], n[n.length - 1]];
    };
    const check = (g: { d: string; end: DiagramPoint; dir: DiagramPoint }) => {
      const sh = arrowShaft(g.d, g.end, g.dir, head);
      const base: DiagramPoint = [g.end[0] - g.dir[0] * head, g.end[1] - g.dir[1] * head];
      const last = pathEnd(sh.d);
      expect(Math.hypot(last[0] - base[0], last[1] - base[1])).toBeLessThan(0.15);
      // Nothing of the shaft lies past the base towards the tip.
      const n = sh.d.match(/-?\d+(\.\d+)?/g)!.map(Number);
      for (let i = 0; i + 1 < n.length; i += 2) {
        const along = (n[i] - base[0]) * g.dir[0] + (n[i + 1] - base[1]) * g.dir[1];
        expect(along).toBeLessThan(0.15);
      }
      expect(sh.len).toBeGreaterThan(0);
      return sh;
    };
    for (const kind of ['pass', 'run', 'drib'] as const) check(routeGeometry(px, kind, 3, 12, head));
    // A straight arrow and a bent one (Pelikirja's quadratic): the same.
    const straight = check({ d: 'M10.0 10.0 L110.0 10.0', end: [110, 10], dir: [1, 0] });
    expect(straight.d).toBe('M10.0 10.0 L96.0 10.0');
    expect(straight.len).toBeCloseTo(86, 0);
    check({ d: 'M10.0 10.0 Q60.0 60.0 110.0 10.0', end: [110, 10], dir: [Math.SQRT1_2, -Math.SQRT1_2] });
    // Too short for a shaft: none (the head alone).
    expect(arrowShaft('M10.0 10.0 L18.0 10.0', [18, 10], [1, 0], head).d).toBe('');
  });

  it('a dribble keeps a straight lead-in at least as long as the head (the wave never runs into it)', () => {
    const px = pts.map(([x, y]): DiagramPoint => [x * 4, y * 4]);
    const head = 20;
    const g = routeGeometry(px, 'drib', 3, 12, head);
    const sh = arrowShaft(g.d, g.end, g.dir, head);
    // The shaft's last piece points along the head.
    const n = sh.d.match(/-?\d+(\.\d+)?/g)!.map(Number);
    const a: DiagramPoint = [n[n.length - 4], n[n.length - 3]];
    const b: DiagramPoint = [n[n.length - 2], n[n.length - 1]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    expect(((b[0] - a[0]) * g.dir[0] + (b[1] - a[1]) * g.dir[1]) / l).toBeGreaterThan(0.99);
  });

  it('dashEndOffset: a dashed shaft ends on a whole dash at the head', () => {
    // dash 4, gap 3 (period 7): a 30 px shaft ends 2 into a period -> offset 2 puts the end at a dash's end.
    expect(dashEndOffset(30, [4, 3])).toBeCloseTo(2);
    expect((30 + dashEndOffset(30, [4, 3])) % 7).toBeCloseTo(4);
    expect(dashEndOffset(30, [])).toBe(0);
  });

  it('pointAlong / polylineLength', () => {
    const line: DiagramPoint[] = [
      [0, 0],
      [10, 0],
      [10, 10],
    ];
    expect(polylineLength(line)).toBe(20);
    expect(pointAlong(line, 15)).toEqual({ p: [10, 5], dir: [0, 1] });
    expect(pointAlong(line, 99).p).toEqual([10, 10]);
  });
});

describe('route arrows: waypoints', () => {
  const straight = { kind: 'drib' as const, from: [34, 90] as DiagramPoint, to: [34, 10] as DiagramPoint };

  it('an old single bend becomes one waypoint on the middle of its curve', () => {
    const bent = { ...straight, bend: 0.3 };
    const v = bendToVia(bent, 'full');
    expect(v.bend).toBeUndefined();
    expect(v.via).toEqual([arrowMiddle(bent, 'full').map((n) => Math.round(n * 10) / 10)]);
    // No bend: unchanged; a bend of 0 is dropped.
    expect(bendToVia(straight, 'full')).toBe(straight);
    expect(bendToVia({ ...straight, bend: 0 }, 'full')).toEqual(straight);
  });

  it('a waypoint goes into the gap nearest to it; moved and removed; the last one out = a plain arrow', () => {
    let r = insertVia(straight, [40, 50], 'full')!;
    expect(r).toEqual({ arrow: { ...straight, via: [[40, 50]] }, index: 0 });
    r = insertVia(r.arrow, [28, 30], 'full')!; // after the first point (nearer the end)
    expect(r.index).toBe(1);
    expect(r.arrow.via).toEqual([
      [40, 50],
      [28, 30],
    ]);
    r = insertVia(r.arrow, [28, 72], 'full')!; // before it
    expect(r.index).toBe(0);
    let a = moveVia(r.arrow, 1, [44, 52]);
    expect(a.via![1]).toEqual([44, 52]);
    a = removeVia(removeVia(removeVia(a, 0), 0), 0);
    expect(a).toEqual(straight);
    expect('via' in a).toBe(false);
  });

  it('adding a waypoint to a bent arrow converts the bend first; at most DIAGRAM_VIA_MAX', () => {
    const r = insertVia({ ...straight, bend: 0.3 }, [34, 20], 'full')!;
    expect(r.arrow.bend).toBeUndefined();
    expect(r.arrow.via).toHaveLength(2);
    let a: DrillDiagramArrow = straight;
    for (let i = 0; i < TRAINING_LIMITS.DIAGRAM_VIA_MAX; i++) a = insertVia(a, [34 + (i % 2 ? 4 : -4), 85 - i * 9], 'full')!.arrow;
    expect(a.via).toHaveLength(TRAINING_LIMITS.DIAGRAM_VIA_MAX);
    expect(insertVia(a, [30, 50], 'full')).toBeNull();
  });

  it('the editor: tap the selected arrow\'s line, drag a waypoint, remove it; each one undo step', () => {
    let s = initialEditorState({ ...emptyDiagram('full'), arrows: [{ ...straight, bend: 0.2 }] });
    const ref = { list: 'arrows' as const, index: 0 };
    s = run(s, { type: 'tool', tool: 'select' }, { type: 'select', refs: [ref] });
    const seen = [s.diagram];
    // A tap on the selected arrow adds a waypoint (the bend became the first one); it stays selected.
    s = diagramEditorReducer(s, { type: 'tap', at: [34, 25], hit: ref });
    expect(s.diagram.arrows[0].bend).toBeUndefined();
    expect(s.diagram.arrows[0].via).toHaveLength(2);
    expect(s.selected).toEqual([ref]);
    seen.push(s.diagram);
    // Drag the new one (index 1: nearer the end).
    s = run(s, { type: 'dragStart' }, { type: 'dragHandle', handle: 'via', index: 1, at: [44, 25] }, { type: 'dragHandle', handle: 'via', index: 1, at: [46, 24] }, { type: 'dragEnd' });
    expect(s.diagram.arrows[0].via![1]).toEqual([46, 24]);
    seen.push(s.diagram);
    // A drag that starts on the line puts a new waypoint in there and moves it with the finger.
    s = run(s, { type: 'dragStart' }, { type: 'dragHandle', handle: 'via', at: [20, 80], insertAt: [34, 82] }, { type: 'dragEnd' });
    expect(s.diagram.arrows[0].via).toHaveLength(3);
    expect(s.diagram.arrows[0].via![0]).toEqual([20, 80]);
    seen.push(s.diagram);
    s = run(s, { type: 'removeVia', index: 0 });
    expect(s.diagram.arrows[0].via).toHaveLength(2);
    seen.push(s.diagram);
    // "Straighten" takes every waypoint away.
    s = run(s, { type: 'setArrow', patch: { bend: 0 } });
    expect(s.diagram.arrows[0]).toEqual(straight);
    for (let i = seen.length - 1; i >= 0; i--) {
      s = run(s, { type: 'undo' });
      expect(s.diagram).toEqual(seen[i]);
    }
  });

  it('tapping the selected arrow with "select several" on still toggles it (no waypoint)', () => {
    let s = initialEditorState({ ...emptyDiagram('full'), arrows: [straight] });
    const ref = { list: 'arrows' as const, index: 0 };
    s = run(s, { type: 'tool', tool: 'select' }, { type: 'multi', on: true }, { type: 'select', refs: [ref] });
    s = diagramEditorReducer(s, { type: 'tap', at: [34, 50], hit: ref });
    expect(s.selected).toEqual([]);
    expect(s.diagram.arrows[0].via).toBeUndefined();
  });

  it('handles: the ends and one per waypoint (no bend handle); the touched one gets an "x"', () => {
    const d: DrillDiagram = { ...emptyDiagram('full'), arrows: [{ ...straight, via: [[40, 60], [28, 30]] }] };
    const ref = { list: 'arrows' as const, index: 0 };
    const hs = handlesFor(d, ref, W, H, 3);
    expect(hs.map((h) => [h.kind, h.index])).toEqual([
      ['from', undefined],
      ['to', undefined],
      ['via', 0],
      ['via', 1],
    ]);
    const withX = handlesFor(d, ref, W, H, 3, 1);
    expect(withX[withX.length - 1]).toMatchObject({ kind: 'viaRemove', index: 1 });
    expect(hitHandle(hs, [40, 60], 3)).toMatchObject({ kind: 'via', index: 0 });
    // An arrow without waypoints keeps its bend handle.
    expect(handlesFor({ ...d, arrows: [straight] }, ref, W, H, 3).map((h) => h.kind)).toEqual(['from', 'to', 'bend']);
  });

  it('hit test follows the route; a group move, the lasso and a copy take the waypoints along', () => {
    const d: DrillDiagram = {
      ...emptyDiagram('full'),
      objects: [{ type: 'pin', x: 34, y: 60 }],
      arrows: [{ ...straight, via: [[44, 60], [24, 40]] }],
    };
    expect(hitTest(d, [44, 60], W, H, 2)).toEqual({ list: 'arrows', index: 0 });
    expect(hitTest(d, [55, 30], W, H, 1)).toBeNull();
    // Off the pin's body and right on the route: the route, not the pin.
    expect(hitTest(d, [41, 60], W, H, 8, 2)).toEqual({ list: 'arrows', index: 0 });
    expect(hitTest(d, [34.5, 60], W, H, 8, 2)).toEqual({ list: 'objects', index: 0 });
    const moved = translateItems(d, [{ list: 'arrows', index: 0 }], 2, -3);
    expect(moved.arrows[0].via).toEqual([
      [46, 57],
      [26, 37],
    ]);
    // The lasso needs the whole route inside it.
    expect(itemsInBox(d, [30, 5], [50, 95])).toEqual([{ list: 'objects', index: 0 }]);
    expect(itemsInBox(d, [20, 5], [50, 95])).toEqual([
      { list: 'arrows', index: 0 },
      { list: 'objects', index: 0 },
    ]);
    const copy = duplicateItems(d, [{ list: 'arrows', index: 0 }]);
    expect(copy.ok && copy.diagram.arrows[1].via).toHaveLength(2);
    expect(copy.ok && copy.diagram.arrows[1].via).not.toBe(d.arrows[0].via);
  });

  /** Owner r17 (review): a goal on a line made bigger near a corner moves in, its posts still on the line. */
  it('a goal on the line grown from small to full-size near a corner stays whole on the line', () => {
    let s = initialEditorState({ ...emptyDiagram('quarter'), objects: [{ type: 'goal', x: 4, y: 0, goalSize: 'small' }] });
    s = run(s, { type: 'select', refs: [{ list: 'objects', index: 0 }] }, { type: 'setObject', patch: { goalSize: 'full' } });
    const o = s.diagram.objects[0];
    expect(o).toMatchObject({ type: 'goal', goalSize: 'full', y: 0 });
    // Its half width (4.6 disc radii, 4 goal depths) inside the corner: the post just on the touchline.
    const halfW = (goalDepthUnits('goal', 'quarter', 1) * (4.6 / 1.15)) / 2;
    expect(o.x - halfW).toBeGreaterThanOrEqual(-0.05);
    expect(o.x - halfW).toBeLessThanOrEqual(0.5);
    expect(o.x).toBeGreaterThan(4);
  });

  /** Owner r17 (review): a copied goal keeps its own size; only a newly placed goal is the 8v8 goal. */
  it('duplicating a goal keeps its size (and a goal without one stays without one)', () => {
    const d: DrillDiagram = {
      ...emptyDiagram('quarter'),
      objects: [{ type: 'goal', x: 34, y: 40, goalSize: 'full' }, { type: 'goal', x: 20, y: 60, goalSize: 'small' }, { type: 'goal', x: 50, y: 60 }],
    };
    const r = duplicateItems(d, [0, 1, 2].map((index) => ({ list: 'objects' as const, index })));
    expect(r.ok && r.diagram.objects.slice(3).map((o) => o.goalSize)).toEqual(['full', 'small', undefined]);
  });

  it('the slalom layout weaves between its pins', () => {
    const r = addFormation(emptyDiagram('grid'), 'slalom');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const route = r.diagram.arrows[0];
    expect(route.via).toHaveLength(6);
    const pins = r.diagram.objects.filter((o) => o.type === 'pin');
    // Each waypoint is beside a pin, alternately left and right of it.
    route.via!.forEach(([x, y], i) => {
      expect(y).toBeCloseTo(pins[i].y, 0);
      expect(Math.sign(x - pins[i].x)).toBe(i % 2 === 0 ? 1 : -1);
    });
    expect(routePoints(route)).toHaveLength(8);
  });
});

describe('phases: route arrows belong to their frame', () => {
  it('a frame\'s arrows keep their waypoints; the tween fades them like other arrows', () => {
    const route = { kind: 'drib' as const, from: [34, 90] as DiagramPoint, to: [34, 10] as DiagramPoint, via: [[40, 60]] as DiagramPoint[] };
    const d: DrillDiagram = {
      ...emptyDiagram('full'),
      players: [{ id: 'p1', x: 34, y: 90, side: 'A' }],
      arrows: [route],
      phases: [{ at: { p1: { x: 34, y: 10 } }, arrows: [{ ...route, via: [[28, 40]] }] }],
    };
    expect(diagramAtFrame(d, 0).arrows[0].via).toEqual([[40, 60]]);
    expect(diagramAtFrame(d, 1).arrows[0].via).toEqual([[28, 40]]);
    const early = tweenFrames(d, 0, 1, 0.25);
    expect(early.diagram.arrows[0].via).toEqual([[40, 60]]);
    expect(early.arrowOpacity).toBeCloseTo(0.5);
    const late = tweenFrames(d, 0, 1, 0.75);
    expect(late.diagram.arrows[0].via).toEqual([[28, 40]]);
    // A waypoint dragged in frame 2 stays in frame 2.
    let s = initialEditorState(d);
    s = run(s, { type: 'frame', index: 1 }, { type: 'tool', tool: 'select' }, { type: 'select', refs: [{ list: 'arrows', index: 0 }] });
    s = run(s, { type: 'dragStart' }, { type: 'dragHandle', handle: 'via', index: 0, at: [20, 40] }, { type: 'dragEnd' });
    expect(s.doc.phases![0].arrows[0].via).toEqual([[20, 40]]);
    expect(s.doc.arrows[0].via).toEqual([[40, 60]]);
  });
});

describe('the pen (Kynä)', () => {
  it('simplifyLine (Ramer-Douglas-Peucker) keeps the ends and the corners, drops the points on a line', () => {
    const line: DiagramPoint[] = [
      [0, 0],
      [1, 0.01],
      [2, -0.01],
      [3, 0],
      [3, 1],
      [3, 2],
      [3, 3],
    ];
    expect(simplifyLine(line, 0.1)).toEqual([
      [0, 0],
      [3, 0],
      [3, 3],
    ]);
    expect(simplifyLine([[1, 1]], 0.1)).toEqual([[1, 1]]);
  });

  it('strokeFromPath: a finger\'s circle becomes a few smooth points on the board; a tap is nothing', () => {
    const raw: DiagramPoint[] = Array.from({ length: 200 }, (_, i) => {
      const a = (i / 199) * Math.PI * 2;
      return [34 + Math.cos(a) * 10 + Math.sin(i * 7) * 0.05, 50 + Math.sin(a) * 10];
    });
    const stroke = strokeFromPath(raw, 'full')!;
    expect(stroke.length).toBeGreaterThan(6);
    expect(stroke.length).toBeLessThan(60);
    for (const [x, y] of stroke) {
      expect(Math.abs(Math.hypot(x - 34, y - 50) - 10)).toBeLessThan(1);
      expect(Math.round(x * 10)).toBe(x * 10);
    }
    expect(strokeFromPath([[10, 10], [10.2, 10.1]], 'full')).toBeNull();
    // Off the board: clamped onto it.
    expect(strokeFromPath([[-5, 50], [80, 50]], 'full')).toEqual([[0, 50], [68, 50]]);
    // Never more than the cap, however long the scribble.
    const scribble: DiagramPoint[] = Array.from({ length: 2000 }, (_, i) => [((i * 37) % 68), ((i * 53) % 100)]);
    expect(strokeFromPath(scribble, 'full')!.length).toBeLessThanOrEqual(TRAINING_LIMITS.DIAGRAM_STROKE_POINTS_MAX);
  });

  it('the editor draws, styles, selects, moves, copies and deletes a stroke (one undo step each)', () => {
    let s = initialEditorState(emptyDiagram('full'));
    s = run(s, { type: 'tool', tool: 'pen' }, { type: 'penStyle', patch: { color: 'yellow', w: 2 } });
    // A tap with the pen leaves nothing.
    s = diagramEditorReducer(s, { type: 'tap', at: [20, 20], hit: null });
    expect(s.diagram.drawings).toBeUndefined();
    s = run(s, { type: 'drawStroke', points: [[10, 10], [20, 12], [30, 10], [40, 14]] });
    expect(s.diagram.drawings).toHaveLength(1);
    expect(s.diagram.drawings![0]).toMatchObject({ color: 'yellow', w: 2 });
    expect(s.tool).toBe('pen');
    expect(isDiagramEmpty(s.diagram)).toBe(false);
    // Picked by a tap on its line.
    const hit = hitTest(s.diagram, [20, 12], W, H, 3);
    expect(hit).toEqual({ list: 'drawings', index: 0 });
    s = run(s, { type: 'tool', tool: 'select' }, { type: 'select', refs: [hit!] }, { type: 'setDrawing', patch: { color: 'red', w: 1 } });
    expect(s.diagram.drawings![0].color).toBe('red');
    expect(s.diagram.drawings![0].w).toBeUndefined();
    expect(s.pen).toEqual({ color: 'red', w: 1 });
    s = run(s, { type: 'nudge', dx: 2, dy: 3 });
    expect(s.diagram.drawings![0].points[0]).toEqual([12, 13]);
    s = run(s, { type: 'duplicate' });
    expect(s.diagram.drawings).toHaveLength(2);
    s = run(s, { type: 'select', refs: [{ list: 'drawings', index: 0 }, { list: 'drawings', index: 1 }] }, { type: 'deleteSelected' });
    // The key goes with the last stroke (a picture without strokes stores none).
    expect(s.diagram.drawings).toBeUndefined();
    expect(isDiagramEmpty(s.diagram)).toBe(true);
    s = run(s, { type: 'undo' });
    expect(s.diagram.drawings).toHaveLength(2);
  });

  it('strokes are shared by every frame (like texts and zones)', () => {
    let s = initialEditorState({ ...emptyDiagram('full'), players: [{ id: 'p1', x: 10, y: 10, side: 'A' }] });
    s = run(s, { type: 'addFrame' }, { type: 'tool', tool: 'pen' }, { type: 'drawStroke', points: [[10, 50], [30, 50], [50, 52]] });
    expect(s.frame).toBe(1);
    expect(s.doc.drawings).toHaveLength(1);
    expect(diagramAtFrame(s.doc, 0).drawings).toHaveLength(1);
    expect(tweenFrames(s.doc, 0, 1, 0.5).diagram.drawings).toHaveLength(1);
  });

  it('a full list of strokes refuses another', () => {
    const many = Array.from({ length: TRAINING_LIMITS.DIAGRAM_DRAWINGS_MAX }, () => ({ points: [[1, 1], [5, 5]] as DiagramPoint[], color: 'white' as const }));
    let s = initialEditorState({ ...emptyDiagram('full'), drawings: many });
    s = run(s, { type: 'tool', tool: 'pen' }, { type: 'drawStroke', points: [[10, 10], [40, 40]] });
    expect(s.full).toBe(true);
    expect(s.diagram.drawings).toHaveLength(TRAINING_LIMITS.DIAGRAM_DRAWINGS_MAX);
  });
});

describe('normalizeDrillDiagram: phases (up to six frames, phase 1)', () => {
  const withPhases = (n: number): DrillDiagram => ({
    ...emptyDiagram('grid'),
    players: [{ id: 'p1', x: 10, y: 10, side: 'A' }],
    phases: Array.from({ length: n }, (_, i) => ({ at: { p1: { x: 10 + i, y: 20 } }, arrows: [] })),
  });

  it('keeps older drills (up to four frames) as they were and allows six', () => {
    for (const n of [1, 3, 5]) {
      const d = withPhases(n);
      expect(normalizeDrillDiagram(JSON.parse(JSON.stringify(d)))).toEqual(d);
    }
    expect(TRAINING_LIMITS.DIAGRAM_FRAMES_MAX).toBe(6);
  });

  it('drops frames past the sixth from the end, keeping the first ones in order', () => {
    const n = normalizeDrillDiagram(JSON.parse(JSON.stringify(withPhases(9))))!;
    expect(frameCount(n)).toBe(6);
    expect(n.phases!.map((f) => f.at.p1.x)).toEqual([10, 11, 12, 13, 14]);
    // Normalising again changes nothing.
    expect(normalizeDrillDiagram(JSON.parse(JSON.stringify(n)))).toEqual(n);
  });
});

describe('normalizeDrillDiagram: waypoints and strokes', () => {
  it('round-trips (JSON) and caps; a waypoint list wins over a bend; unknown fields are dropped', () => {
    const d: DrillDiagram = {
      ...emptyDiagram('half'),
      arrows: [{ kind: 'drib', from: [34, 90], to: [34, 10], via: [[40, 60], [28, 30]], n: 1 }],
      drawings: [{ points: [[10, 10], [20, 20], [30, 12]], color: 'yellow', w: 2 }],
    };
    expect(normalizeDrillDiagram(JSON.parse(JSON.stringify(d)))).toEqual(d);
    const raw = {
      ...d,
      arrows: [
        { kind: 'pass', from: [1, 1], to: [9, 9], bend: 0.4, via: [[5, 2], 'x', [500, -3], [1, 2, 3]], extra: true },
        { kind: 'run', from: [1, 1], to: [9, 9], via: Array.from({ length: 20 }, (_, i) => [i, i]) },
        { kind: 'run', from: [1, 1], to: [9, 9], bend: 0.2, via: [] },
      ],
      drawings: [
        { points: [[1, 1]], color: 'white' }, // one point: not a line
        { points: [[1, 1], [2, 2]], color: 'purple', w: 7, junk: 1 },
        ...Array.from({ length: 40 }, () => ({ points: [[1, 1], [3, 3]], color: 'red' })),
      ],
    };
    const n = normalizeDrillDiagram(raw)!;
    expect(n.arrows[0]).toEqual({ kind: 'pass', from: [1, 1], to: [9, 9], via: [[5, 2], [68, 0]] });
    expect(n.arrows[1].via).toHaveLength(TRAINING_LIMITS.DIAGRAM_VIA_MAX);
    expect(n.arrows[2]).toEqual({ kind: 'run', from: [1, 1], to: [9, 9], bend: 0.2 });
    expect(n.drawings![0]).toEqual({ points: [[1, 1], [2, 2]], color: 'white' });
    expect(n.drawings).toHaveLength(TRAINING_LIMITS.DIAGRAM_DRAWINGS_MAX);
    // A diagram without either stores neither key.
    const plain = normalizeDrillDiagram({ ...emptyDiagram('half'), drawings: [] })!;
    expect('drawings' in plain).toBe(false);
  });
});

describe('sizes: the drawing\'s size for the marks and an item\'s own size', () => {
  const sized = (): DrillDiagram => ({
    ...emptyDiagram('half'),
    players: [{ id: 'p1', x: 20, y: 50, side: 'A' }],
    objects: [
      { type: 'cone', x: 40, y: 50 },
      { type: 'goal', x: 34, y: 90 },
    ],
    texts: [{ x: 34, y: 10, text: 'Aloitus' }],
  });

  it('normalize clamps, rounds and drops NaN / 1; a drawing saved before sizes reads as before', () => {
    const raw = {
      ...sized(),
      itemScale: 9,
      players: [
        { id: 'p1', x: 1, y: 1, side: 'A', scale: 0.1 },
        { id: 'p2', x: 2, y: 2, side: 'B', scale: Number.NaN },
        { id: 'p3', x: 3, y: 3, side: 'B', scale: 1 },
        { id: 'p4', x: 4, y: 4, side: 'B', scale: '2' },
        { id: 'p5', x: 5, y: 5, side: 'B', scale: 1.333 },
      ],
      objects: [
        { type: 'cone', x: 1, y: 1, scale: 7 },
        { type: 'goal', x: 2, y: 2, scale: 1.5 },
      ],
    };
    const n = normalizeDrillDiagram(raw)!;
    expect(n.itemScale).toBe(1.5);
    expect(n.players.map((p) => p.scale)).toEqual([0.5, undefined, undefined, undefined, 1.33]);
    expect(n.players.slice(1, 4).every((p) => !('scale' in p))).toBe(true);
    expect(n.objects.map((o) => o.scale)).toEqual([2.5, 1.5]);
    expect(normalizeDrillDiagram({ ...sized(), itemScale: 0.1 })!.itemScale).toBe(0.5);
    expect('itemScale' in normalizeDrillDiagram({ ...sized(), itemScale: Number.POSITIVE_INFINITY })!).toBe(false);
    // Legacy: no size fields at all, nothing added.
    const legacy = normalizeDrillDiagram(JSON.parse(JSON.stringify(sized())))!;
    expect(legacy).toEqual(sized());
    expect('itemScale' in legacy).toBe(false);
    // Round trip with sizes (JSON, as stored in drills.diagram).
    const withSizes: DrillDiagram = { ...sized(), itemScale: 0.75, players: [{ ...sized().players[0], scale: 2 }] };
    expect(normalizeDrillDiagram(JSON.parse(JSON.stringify(withSizes)))).toEqual(withSizes);
  });

  /** Match style (r6c): the disc's base size depends on the area (boardDiscRadius), so every area starts at Normaali. */
  it('a new drawing starts at the normal size on every area (the full pitch too)', () => {
    for (const area of ['full', 'half', 'quarter', 'grid'] as const) {
      expect(defaultItemScale(area)).toBe(1);
      expect('itemScale' in emptyDiagram(area)).toBe(false);
    }
  });

  it('withItemScale / withOwnScale clamp and leave the key out at 1; steps stop at the ends', () => {
    expect(withItemScale(sized(), 3).itemScale).toBe(1.5);
    expect('itemScale' in withItemScale({ ...sized(), itemScale: 0.5 }, 1)).toBe(false);
    const d = sized();
    expect(withItemScale(d, 1)).toBe(d);
    const cone: DrillDiagram['objects'][number] = { type: 'cone', x: 1, y: 1 };
    expect(withOwnScale(cone, 9).scale).toBe(2.5);
    expect('scale' in withOwnScale({ ...cone, scale: 2 }, 1)).toBe(false);
    expect(stepItemScale(1, 1)).toBe(1.25);
    expect(stepItemScale(1, -1)).toBe(0.75);
    expect(stepItemScale(0.5, -1)).toBe(0.5);
    expect(stepItemScale(2.5, 1)).toBe(2.5);
    // A stored size between the steps goes to the next step.
    expect(stepItemScale(1.33, 1)).toBe(1.5);
    expect(stepItemScale(1.33, -1)).toBe(1.25);
  });

  it('the size control sets the drawing\'s size (one undo step) and keeps positions', () => {
    let s = initialEditorState(sized());
    s = diagramEditorReducer(s, { type: 'itemScale', value: 0.5 });
    expect(s.diagram.itemScale).toBe(0.5);
    expect(s.diagram.players[0]).toEqual(sized().players[0]);
    expect(s.past).toHaveLength(1);
    expect(diagramEditorReducer(s, { type: 'itemScale', value: 0.5 })).toBe(s);
    s = diagramEditorReducer(s, { type: 'undo' });
    expect('itemScale' in s.diagram).toBe(false);
  });

  it('- / + size the selected players, things and (owner r11) texts; repeated taps are one undo step; reset', () => {
    let s = initialEditorState(sized());
    s = diagramEditorReducer(s, { type: 'select', refs: [{ list: 'players', index: 0 }, { list: 'objects', index: 1 }, { list: 'texts', index: 0 }] });
    s = run(s, { type: 'scaleItems', dir: 1 }, { type: 'scaleItems', dir: 1 });
    expect(s.diagram.players[0].scale).toBe(1.5);
    expect(s.diagram.objects[1].scale).toBe(1.5);
    expect(s.diagram.texts[0].scale).toBe(1.5);
    expect(s.diagram.objects[0].scale).toBeUndefined();
    expect(s.diagram.players[0]).toMatchObject({ x: 20, y: 50 });
    expect(s.past).toHaveLength(1);
    s = diagramEditorReducer(s, { type: 'resetScale' });
    expect('scale' in s.diagram.players[0]).toBe(false);
    expect('scale' in s.diagram.objects[1]).toBe(false);
    expect(s.past).toHaveLength(2);
    expect('scale' in s.diagram.texts[0]).toBe(false);
    // Nothing to size (only an arrow selected): no change.
    const t = diagramEditorReducer(s, { type: 'select', refs: [{ list: 'arrows', index: 0 }] });
    expect(diagramEditorReducer(t, { type: 'scaleItems', dir: 1 })).toBe(t);
    // At the smallest step "-" changes nothing.
    let u = diagramEditorReducer(s, { type: 'select', refs: [{ list: 'objects', index: 0 }] });
    u = run(u, { type: 'scaleItems', dir: -1 }, { type: 'scaleItems', dir: -1 });
    expect(u.diagram.objects[0].scale).toBe(0.5);
    expect(diagramEditorReducer(u, { type: 'scaleItems', dir: -1 })).toBe(u);
  });

  it('a duplicate keeps its size', () => {
    let s = initialEditorState({ ...sized(), objects: [{ type: 'cone', x: 40, y: 50, scale: 2 }] });
    s = run(s, { type: 'select', refs: [{ list: 'objects', index: 0 }] }, { type: 'duplicate' });
    expect(s.diagram.objects.map((o) => o.scale)).toEqual([2, 2]);
  });

  it('an empty new drawing stays at normal size in every area (match style); a picked size is kept', () => {
    let s = initialEditorState(null);
    s = diagramEditorReducer(s, { type: 'area', area: 'full' });
    expect('itemScale' in s.diagram).toBe(false);
    s = diagramEditorReducer(s, { type: 'area', area: 'grid' });
    expect('itemScale' in s.diagram).toBe(false);
    // Picked by the coach: kept.
    s = run(s, { type: 'itemScale', value: 1.25 }, { type: 'area', area: 'full' });
    expect(s.diagram.itemScale).toBe(1.25);
    // With content: the look stays.
    let c = initialEditorState(sized());
    c = diagramEditorReducer(c, { type: 'area', area: 'full' });
    expect('itemScale' in c.diagram).toBe(false);
    // Clear keeps the drawing's size.
    c = run(c, { type: 'itemScale', value: 0.5 }, { type: 'clear' });
    expect(c.diagram.itemScale).toBe(0.5);
  });

  it('frames: an item\'s size is the same in every frame (sized in a later frame, too); tweens keep it', () => {
    const base: DrillDiagram = { ...sized(), itemScale: 0.75, objects: [{ id: 'o1', type: 'cone', x: 40, y: 50 }] };
    const added = addFrame(base, 0);
    if (!added.ok) throw new Error('no frame');
    let s = initialEditorState(added.diagram);
    s = run(s, { type: 'frame', index: 1 }, { type: 'select', refs: [{ list: 'objects', index: 0 }] }, { type: 'nudge', dx: 5, dy: 0 }, { type: 'scaleItems', dir: 1 });
    expect(s.doc.objects[0].scale).toBe(1.25);
    expect(s.doc.objects[0].x).toBe(40);
    expect(diagramAtFrame(s.doc, 0).objects[0].scale).toBe(1.25);
    expect(diagramAtFrame(s.doc, 1).objects[0]).toMatchObject({ x: 45, scale: 1.25 });
    expect(diagramAtFrame(s.doc, 1).itemScale).toBe(0.75);
    const mid = tweenFrames(s.doc, 0, 1, 0.5).diagram;
    expect(mid.objects[0].scale).toBe(1.25);
    expect(mid.itemScale).toBe(0.75);
    expect(mid.objects[0].x).toBeGreaterThan(40);
    expect(mid.objects[0].x).toBeLessThan(45);
  });

  it('hit tests and handles follow the sizes; the finger\'s reach stays for small marks', () => {
    // 680 x 500 px board (half pitch): 10 px per unit across, 5 px along.
    const w = 680;
    const h = 500;
    const disc = 20;
    const d: DrillDiagram = { ...emptyDiagram('half'), players: [{ id: 'p1', x: 20, y: 50, side: 'A' }] };
    // 50 px off the centre: outside the normal disc's reach (24 px finger)...
    const off = toDiagramPoint(20 * 10 + 50, 50 * 5, w, h);
    expect(hitTest(d, off, w, h, 24, disc)).toBeNull();
    // ...inside a player at 2.5 x (disc 50 px).
    expect(hitTest({ ...d, players: [{ ...d.players[0], scale: 2.5 }] }, off, w, h, 24, disc)).toEqual({ list: 'players', index: 0 });
    // A tiny player keeps the finger's reach.
    const near = toDiagramPoint(20 * 10 + 20, 50 * 5, w, h);
    expect(hitTest({ ...d, itemScale: 0.5, players: [{ ...d.players[0], scale: 0.5 }] }, near, w, h, 24, disc)).toEqual({ list: 'players', index: 0 });
    // A goal's reach grows with its size (and the drawing's).
    const goal: DrillDiagram = { ...emptyDiagram('half'), objects: [{ type: 'goal', x: 34, y: 50 }] };
    const side = toDiagramPoint(340 + 90, 250, w, h);
    expect(hitTest(goal, side, w, h, 24, disc)).toBeNull();
    expect(hitTest({ ...goal, objects: [{ ...goal.objects[0], scale: 2 }] }, side, w, h, 24, disc)).toEqual({ list: 'objects', index: 0 });
    expect(hitTest({ ...goal, itemScale: 0.5, objects: [{ ...goal.objects[0], scale: 2 }] }, side, w, h, 24, disc)).toBeNull();
    // The rotate handle moves out with a big goal.
    const ref = { list: 'objects' as const, index: 0 };
    const small = handlesFor(goal, ref, w, h, disc)[0].at[1];
    const big = handlesFor({ ...goal, objects: [{ ...goal.objects[0], scale: 2.5 }] }, ref, w, h, disc)[0].at[1];
    expect(big).toBeLessThan(small);
  });
});

describe('turn 90° and mirror a selection (r6d)', () => {
  const both = [
    { list: 'players' as const, index: 0 },
    { list: 'players' as const, index: 1 },
    { list: 'arrows' as const, index: 0 },
  ];
  const turn = (d: DrillDiagram, refs: readonly DiagramItemRef[] = both, how: 'rotate' | 'mirrorX' | 'mirrorY' = 'rotate') => {
    const r = transformSelection(d, refs, how);
    if (!r.ok) throw new Error(r.reason);
    return r.diagram;
  };

  /** @critical a quarter turn clockwise around the box's middle: players and the arrow's ends move together. */
  it('turns the selection 90° clockwise around the middle of its box', () => {
    // A full pitch: one unit across = one unit along, so the turn reads plainly. Box 10..30 x 10..40, middle (20, 25).
    const d = turn(sample());
    expect(d.players.map((p) => [p.x, p.y])).toEqual([
      [35, 15],
      [5, 35],
    ]);
    expect(d.arrows[0]).toEqual({ kind: 'pass', from: [35, 15], to: [5, 35] });
    // What was not selected stays.
    expect(d.objects).toEqual(sample().objects);
    // Four turns bring it back.
    expect(turn(turn(turn(d)))).toEqual(sample());
  });

  it('mirrors across the box\'s middle line, either way; twice is the original', () => {
    const h = turn(sample(), both, 'mirrorX');
    expect(h.players.map((p) => [p.x, p.y])).toEqual([
      [30, 10],
      [10, 40],
    ]);
    expect(h.arrows[0]).toMatchObject({ from: [30, 10], to: [10, 40] });
    const v = turn(sample(), both, 'mirrorY');
    expect(v.players.map((p) => [p.x, p.y])).toEqual([
      [10, 40],
      [30, 10],
    ]);
    expect(turn(h, both, 'mirrorX')).toEqual(sample());
  });

  it('a mirror flips an arrow\'s curve and its waypoints; a turn keeps the curve', () => {
    const d: DrillDiagram = {
      ...sample(),
      arrows: [
        { kind: 'run', from: [10, 10], to: [30, 10], bend: 0.4 },
        { kind: 'drib', from: [10, 20], to: [30, 20], via: [[20, 30]] },
      ],
    };
    const refs = [
      { list: 'arrows' as const, index: 0 },
      { list: 'arrows' as const, index: 1 },
    ];
    const m = turn(d, refs, 'mirrorX');
    expect(m.arrows[0]).toEqual({ kind: 'run', from: [30, 10], to: [10, 10], bend: -0.4 });
    expect(m.arrows[1].via).toEqual([[20, 30]]);
    const r = turn(d, refs);
    expect(r.arrows[0].bend).toBe(0.4);
    // Box 10..30 x 10..30, middle (20, 20): the waypoint (20, 30) turns to (10, 20).
    expect(r.arrows[1].via).toEqual([[10, 20]]);
  });

  it('equipment with a facing turns with it, discs and texts stay upright, boxes swap their sides', () => {
    const d: DrillDiagram = {
      ...emptyDiagram('full'),
      objects: [
        { type: 'goal', x: 20, y: 20 },
        { type: 'cone', x: 40, y: 20 },
        { type: 'mannequin', x: 30, y: 30, rot: 30 },
      ],
      texts: [{ x: 30, y: 40, text: '20 m' }],
      zones: [{ kind: 'rect', x: 20, y: 20, w: 20, h: 10 }],
    };
    const refs = [
      { list: 'objects' as const, index: 0 },
      { list: 'objects' as const, index: 1 },
      { list: 'objects' as const, index: 2 },
      { list: 'texts' as const, index: 0 },
      { list: 'zones' as const, index: 0 },
    ];
    const r = turn(d, refs);
    expect(r.objects[0].rot).toBe(90);
    expect(r.objects[1].rot).toBeUndefined();
    expect(r.objects[2].rot).toBe(120);
    expect(r.texts[0].rot).toBeUndefined();
    // Box 20..40 x 20..40, middle (30, 30): the 20 x 10 box (middle (30, 25)) turns into a 10 x 20 box around (35, 30).
    expect(r.zones[0]).toEqual({ kind: 'rect', x: 30, y: 20, w: 10, h: 20 });
    const m = turn(d, refs, 'mirrorX');
    expect(m.objects[0].rot ?? 0).toBe(0);
    expect(m.objects[2].rot).toBe(330);
    expect(m.zones[0]).toEqual({ kind: 'rect', x: 20, y: 20, w: 20, h: 10 });
  });

  it('a turn that would leave the board shifts the whole group back on, its shape kept', () => {
    const d: DrillDiagram = {
      ...emptyDiagram('full'),
      players: [
        { id: 'a', x: 0, y: 0, side: 'A' },
        { id: 'b', x: 0, y: 40, side: 'A' },
      ],
    };
    const r = turn(d, [
      { list: 'players', index: 0 },
      { list: 'players', index: 1 },
    ]);
    // Turned about (0, 20) they would stand at x = 20 and x = -20: the group moves 20 right.
    expect(r.players.map((p) => [p.x, p.y])).toEqual([
      [40, 20],
      [0, 20],
    ]);
    r.players.forEach((p) => {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(68);
    });
  });

  /** @edge-case a group longer than the board is wide cannot turn: refused, nothing changes, no undo step. */
  it('refuses a turn that cannot fit at all, and an empty selection', () => {
    const d: DrillDiagram = {
      ...emptyDiagram('full'),
      players: [
        { id: 'a', x: 34, y: 0, side: 'A' },
        { id: 'b', x: 34, y: 100, side: 'B' },
      ],
    };
    const refs = [
      { list: 'players' as const, index: 0 },
      { list: 'players' as const, index: 1 },
    ];
    expect(transformSelection(d, refs, 'rotate')).toEqual({ ok: false, reason: 'tooBig' });
    expect(transformSelection(d, [], 'rotate')).toEqual({ ok: false, reason: 'empty' });
    // A mirror always fits.
    expect(transformSelection(d, refs, 'mirrorY').ok).toBe(true);
    let s = run(initialEditorState(d), { type: 'lasso', from: [0, 0], to: [68, 100] });
    const before = s;
    s = run(s, { type: 'transform', how: 'rotate' });
    expect(s).toBe(before);
  });

  /** @critical one action = one undo step. */
  it('the reducer: one undo step per turn or mirror', () => {
    let s = run(initialEditorState(sample()), { type: 'lasso', from: [0, 0], to: [35, 45] });
    s = run(s, { type: 'transform', how: 'rotate' }, { type: 'transform', how: 'mirrorX' });
    expect(s.past).toHaveLength(2);
    expect(s.selected).toHaveLength(3);
    s = run(s, { type: 'undo' });
    expect(s.diagram).toEqual(turn(sample()));
    s = run(s, { type: 'undo' });
    expect(s.diagram).toEqual(sample());
  });

  it('long press on an item: select several starts with that item, a second one adds nothing twice', () => {
    let s = run(initialEditorState(sample()), { type: 'multiAdd', hit: { list: 'players', index: 1 } });
    expect(s.multi).toBe(true);
    expect(s.tool).toBe('select');
    expect(s.selected).toEqual([{ list: 'players', index: 1 }]);
    s = run(s, { type: 'multiAdd', hit: { list: 'players', index: 1 } }, { type: 'multiAdd', hit: { list: 'objects', index: 0 } });
    expect(s.selected).toEqual([
      { list: 'players', index: 1 },
      { list: 'objects', index: 0 },
    ]);
  });
});

/**
 * Owner r6d follow-up: a turn or a mirror takes the selected players' arrows and the ball at their
 * feet along (they used to stay behind). Full pitch: one unit across = one along; a disc ~2.7 units.
 */
describe('turn / mirror: the selected players\' arrows and ball go along', () => {
  const P = (index: number) => ({ list: 'players' as const, index });
  const turnIt = (d: DrillDiagram, refs: readonly DiagramItemRef[], how: 'rotate' | 'mirrorX' | 'mirrorY' = 'rotate') => {
    const r = transformSelection(d, refs, how);
    if (!r.ok) throw new Error(r.reason);
    return r.diagram;
  };

  /** @critical (a) + (c): an arrow from a selected player and the ball at its feet move with it, in the same box. */
  it('an arrow starting on a selected player and the ball at its feet turn with it', () => {
    const d: DrillDiagram = {
      ...emptyDiagram('full'),
      players: [{ id: 'p', x: 20, y: 20, side: 'A' }],
      objects: [
        { type: 'ball', x: 22, y: 22 },
        { type: 'ball', x: 50, y: 50 },
      ],
      arrows: [{ kind: 'drib', from: [20, 20], to: [40, 20] }],
    };
    expect(selectionCompanions(d, [P(0)])).toEqual({
      whole: [
        { list: 'objects', index: 0 },
        { list: 'arrows', index: 0 },
      ],
      ends: [],
    });
    // The box now holds the player, the arrow and the ball: x 20..40, y 20..22, middle (30, 21).
    const r = turnIt(d, [P(0)]);
    expect([r.players[0].x, r.players[0].y]).toEqual([31, 11]);
    expect(r.arrows[0]).toEqual({ kind: 'drib', from: [31, 11], to: [31, 31] });
    expect(r.objects[0]).toMatchObject({ type: 'ball', x: 29, y: 13 });
    // The arrow still starts on the player; a ball far away stays.
    expect(r.arrows[0].from).toEqual([r.players[0].x, r.players[0].y]);
    expect(r.objects[1]).toEqual(d.objects[1]);
    // Mirrored, the same: everything flips across x = 30.
    const m = turnIt(d, [P(0)], 'mirrorX');
    expect(m.players[0]).toMatchObject({ x: 40, y: 20 });
    expect(m.arrows[0]).toMatchObject({ from: [40, 20], to: [20, 20] });
    expect(m.objects[0]).toMatchObject({ x: 38, y: 22 });
  });

  it('(b) an arrow from a selected thing to a selected player goes along whole', () => {
    const d: DrillDiagram = {
      ...emptyDiagram('full'),
      players: [{ id: 'p', x: 50, y: 30, side: 'A' }],
      objects: [{ type: 'cone', x: 50, y: 10 }],
      arrows: [{ kind: 'pass', from: [50, 10], to: [50, 30] }],
    };
    const refs = [P(0), { list: 'objects' as const, index: 0 }];
    expect(selectionCompanions(d, refs).whole).toEqual([{ list: 'arrows', index: 0 }]);
    // Box x 50, y 10..30, middle (50, 20): the cone goes to the right, the player to the left.
    const r = turnIt(d, refs);
    expect(r.objects[0]).toMatchObject({ x: 60, y: 20 });
    expect(r.players[0]).toMatchObject({ x: 40, y: 20 });
    expect(r.arrows[0]).toMatchObject({ from: [60, 20], to: [40, 20] });
  });

  it('an arrow from an unselected player to a selected one: only its end follows (it stays attached)', () => {
    const d: DrillDiagram = {
      ...emptyDiagram('full'),
      players: [
        { id: 'p1', x: 10, y: 20, side: 'A' },
        { id: 'p2', x: 30, y: 20, side: 'A' },
        { id: 'u', x: 60, y: 80, side: 'B' },
      ],
      arrows: [{ kind: 'pass', from: [60, 80], to: [10, 20], bend: 0.3 }],
    };
    expect(selectionCompanions(d, [P(0), P(1)])).toEqual({ whole: [], ends: [0] });
    const m = turnIt(d, [P(0), P(1)], 'mirrorX');
    expect(m.players.map((p) => [p.x, p.y])).toEqual([
      [30, 20],
      [10, 20],
      [60, 80],
    ]);
    // The start stays with the unselected player, the end is on p1 again, the curve is kept.
    expect(m.arrows[0]).toEqual({ kind: 'pass', from: [60, 80], to: [30, 20], bend: 0.3 });
  });

  it('nothing is taken along without a selected player, or from too far away; one undo step for it all', () => {
    const d: DrillDiagram = {
      ...emptyDiagram('full'),
      players: [{ id: 'p', x: 20, y: 20, side: 'A' }],
      objects: [
        { type: 'ball', x: 27, y: 20 },
        { type: 'cone', x: 21, y: 21 },
      ],
      arrows: [{ kind: 'run', from: [27, 20], to: [40, 40] }],
    };
    // 7 units off is past the disc and the ball beside it; a cone is no ball.
    expect(selectionCompanions(d, [P(0)])).toEqual({ whole: [], ends: [] });
    expect(selectionCompanions(d, [{ list: 'objects', index: 1 }])).toEqual({ whole: [], ends: [] });
    const near: DrillDiagram = { ...d, objects: [{ type: 'ball', x: 22, y: 20 }], arrows: [{ kind: 'run', from: [20, 20], to: [40, 40] }] };
    let s = run(initialEditorState(near), { type: 'tap', at: [20, 20], hit: P(0) });
    expect(s.selected).toEqual([P(0)]);
    s = run(s, { type: 'transform', how: 'rotate' });
    expect(s.past).toHaveLength(1);
    expect(s.diagram.arrows[0].from).toEqual([s.diagram.players[0].x, s.diagram.players[0].y]);
    s = run(s, { type: 'undo' });
    expect(s.diagram).toEqual(near);
  });
});

describe('goals on a line (owner 2026-12-12): posts on the line, the net facing out', () => {
  const goalAt = (area: DrillDiagram['area'], x: number, y: number, type: 'goal' | 'goal_small' = 'goal') =>
    placeItem(emptyDiagram(area), type, [x, y]);
  const placed = (area: DrillDiagram['area'], x: number, y: number, type: 'goal' | 'goal_small' = 'goal') => {
    const r = goalAt(area, x, y, type);
    if (!r.ok) throw new Error('not placed');
    return r.diagram.objects[0];
  };

  /** @critical */
  it('snaps onto every kind of line with the net out: end line, touchlines, halfway, the quarter cut, the square edge', () => {
    // The quarter: its goal line on top (rot 0), the touchline left (270), the cut edge right (90), the halfway line below (180).
    expect(placed('quarter', 40, 1.5)).toEqual({ type: 'goal', goalSize: '8v8', x: 40, y: 0 });
    expect(placed('quarter', 1.5, 50)).toEqual({ type: 'goal', goalSize: '8v8', x: 0, y: 50, rot: 270 });
    expect(placed('quarter', 66.5, 50)).toEqual({ type: 'goal', goalSize: '8v8', x: 68, y: 50, rot: 90 });
    expect(placed('quarter', 30, 98.5)).toEqual({ type: 'goal', goalSize: '8v8', x: 30, y: 100, rot: 180 });
    // The half: the goal line, a touchline, the halfway line.
    expect(placed('half', 34, 2)).toEqual({ type: 'goal', goalSize: '8v8', x: 34, y: 0 });
    expect(placed('half', 67, 40)).toEqual({ type: 'goal', goalSize: '8v8', x: 68, y: 40, rot: 90 });
    expect(placed('half', 20, 99)).toEqual({ type: 'goal', goalSize: '8v8', x: 20, y: 100, rot: 180 });
    // The Ruutu square: a small goal on each edge.
    expect(placed('grid', 30, 1, 'goal_small')).toEqual({ type: 'goal_small', x: 30, y: 0 });
    expect(placed('grid', 1, 30, 'goal_small')).toEqual({ type: 'goal_small', x: 0, y: 30, rot: 270 });
    expect(placed('grid', 30, 99, 'goal_small')).toEqual({ type: 'goal_small', x: 30, y: 100, rot: 180 });
    // The full pitch's halfway line: the net toward the side it was put on.
    expect(placed('full', 34, 48.5)).toEqual({ type: 'goal', goalSize: '8v8', x: 34, y: 50 });
    expect(placed('full', 34, 51.5)).toEqual({ type: 'goal', goalSize: '8v8', x: 34, y: 50, rot: 180 });
    expect(goalOnLine(placed('full', 34, 51.5), 'full')).toMatchObject({ edge: 'mid', rot: 180 });
  });

  it('stays where it is in the field: away from the lines, and things other than goals never snap', () => {
    expect(placed('quarter', 34, 50)).toEqual({ type: 'goal', goalSize: '8v8', x: 34, y: 50 });
    expect(placed('half', 34, 8)).toEqual({ type: 'goal', goalSize: '8v8', x: 34, y: 8 });
    expect(placed('grid', 10, 10, 'goal_small')).toEqual({ type: 'goal_small', x: 10, y: 10 });
    // The full pitch has no line at a quarter of its length.
    expect(placed('full', 34, 25)).toEqual({ type: 'goal', goalSize: '8v8', x: 34, y: 25 });
    const cone = placeItem(emptyDiagram('quarter'), 'cone', [34, 0.5]);
    expect(cone.ok && cone.diagram.objects[0]).toEqual({ type: 'cone', x: 34, y: 0.5 });
  });

  it('the snap distance is the goal depth and a quarter more, and grows with the goal size', () => {
    const depth = goalDepthUnits('goal', 'quarter', 1);
    const k = evenK('quarter');
    const reach = (GOAL_SNAP_DEPTHS * depth) / k;
    expect(placed('quarter', 30, reach - 0.1).y).toBe(0);
    expect(placed('quarter', 30, reach + 0.2).y).toBeCloseTo(reach + 0.2, 1);
    // Twice as big: twice as far.
    const big = snapGoalToLine({ type: 'goal', x: 30, y: reach * 1.8, scale: 2 }, 'quarter', 2);
    expect(big.y).toBe(0);
  });

  it('along the line the whole goal stays on it: posts never past a corner', () => {
    const o = placed('quarter', 2, 0.5);
    expect(o.y).toBe(0);
    expect(o.x).toBeGreaterThan(0);
    // A goal put down now is the 8v8 goal (owner r17): its own width, 3.5 disc radii.
    expect(o.x).toBeCloseTo(goalDepthUnits('goal', 'quarter', 1) * (3.5 / 1.15) / 2, 0);
  });

  /** @critical */
  it('a drag onto a line snaps (rot outward) and is one undo step; a drag along the line keeps it facing out', () => {
    let s = initialEditorState({ ...emptyDiagram('quarter'), objects: [{ type: 'goal', x: 34, y: 50 }] });
    const ref = [{ list: 'objects' as const, index: 0 }];
    s = run(s, { type: 'select', refs: ref }, { type: 'dragStart' }, { type: 'dragMove', dx: 31.5, dy: 0 }, { type: 'dragMove', dx: 33, dy: 1 }, { type: 'dragEnd' });
    expect(s.diagram.objects[0]).toEqual({ type: 'goal', x: 68, y: 51, rot: 90 });
    expect(s.past).toHaveLength(1);
    // Turned by hand ("Käännä"), then moved along the same line: it faces out again.
    s = run(s, { type: 'rotate', deg: 90 });
    expect(s.diagram.objects[0].rot).toBe(180);
    expect(goalOnLine(s.diagram.objects[0], 'quarter')).toBeNull();
    s = run(s, { type: 'dragStart' }, { type: 'dragMove', dx: 0, dy: -20 }, { type: 'dragEnd' });
    expect(s.diagram.objects[0]).toEqual({ type: 'goal', x: 68, y: 31, rot: 90 });
    s = run(s, { type: 'undo' }, { type: 'undo' }, { type: 'undo' });
    expect(s.diagram.objects[0]).toEqual({ type: 'goal', x: 34, y: 50 });
  });

  it('snap to the grid first, then onto a line near it', () => {
    let s = initialEditorState({ ...emptyDiagram('half'), objects: [{ type: 'goal', x: 34, y: 50 }] });
    s = run(s, { type: 'snap', on: true }, { type: 'select', refs: [{ list: 'objects', index: 0 }] }, { type: 'dragStart' }, { type: 'dragMove', dx: 0.4, dy: -48.7 }, { type: 'dragEnd' });
    expect(s.diagram.objects[0].y).toBe(0);
    expect(s.diagram.objects[0]).not.toHaveProperty('rot');
  });

  it('in a group, a goal that sat on its line keeps to it; turn and mirror leave it facing out', () => {
    const d: DrillDiagram = {
      ...emptyDiagram('quarter'),
      objects: [{ type: 'goal', x: 34, y: 0 }],
      players: [{ id: 'p1', x: 34, y: 20, side: 'A' }],
    };
    const refs: DiagramItemRef[] = [
      { list: 'objects', index: 0 },
      { list: 'players', index: 0 },
    ];
    let s = run(initialEditorState(d), { type: 'select', refs }, { type: 'dragStart' }, { type: 'dragMove', dx: 10, dy: 0.6 }, { type: 'dragEnd' });
    expect(s.diagram.objects[0]).toEqual({ type: 'goal', x: 44, y: 0 });
    expect(s.diagram.players[0]).toMatchObject({ x: 44, y: 20.6 });
    // Mirrored top to bottom alone: still on its line, the net still out.
    s = run(initialEditorState(d), { type: 'select', refs: [refs[0]] }, { type: 'transform', how: 'mirrorY' });
    expect(s.diagram.objects[0]).toEqual({ type: 'goal', x: 34, y: 0 });
    expect(s.past).toHaveLength(1);
  });

  it('a goal on a line is drawn (and hit) half its depth out, so its posts are on the line; a stored legacy goal at the edge counts', () => {
    const legacy = { type: 'goal' as const, x: 34, y: 0 };
    expect(goalOnLine(legacy, 'quarter')).toMatchObject({ edge: 'top', rot: 0 });
    const r = 10;
    expect(goalDrawnCentre(legacy, 'quarter', [100, 0], r)).toEqual([100, -(1.15 * r) / 2]);
    expect(goalDrawnCentre({ type: 'goal', x: 68, y: 50, rot: 90 }, 'quarter', [200, 50], r)).toEqual([200 + (1.15 * r) / 2, 50]);
    // Facing in: not on the line (drawn round its point).
    expect(goalOnLine({ type: 'goal', x: 34, y: 0, rot: 180 }, 'quarter')).toBeNull();
    expect(goalEdgeReach({ ...emptyDiagram('quarter'), objects: [legacy] })).toEqual({ top: 1.5, bottom: 0, left: 0, right: 0 });
  });
});

describe('"Monista vaihe" (the phase menu, owner 2026-12-13): a copy WITH the arrows', () => {
  const base = (): DrillDiagram => ({
    ...emptyDiagram('half'),
    players: [{ id: 'a1', x: 10, y: 10, side: 'A' }],
    arrows: [{ kind: 'pass', from: [10, 10], to: [30, 10] }],
  });

  /** @critical */
  it('inserts the copy right after the active phase, positions and arrows alike; one undo step', () => {
    let s = initialEditorState(base());
    s = run(s, { type: 'addFrame' }, { type: 'frame', index: 0 }, { type: 'duplicateFrame' });
    expect(s.frame).toBe(1);
    expect(frameCount(s.doc)).toBe(3);
    // The copy (phase 2) has phase 1's arrows; the "+" phase (now 3) still has none.
    expect(diagramAtFrame(s.doc, 1).arrows).toEqual(base().arrows);
    expect(diagramAtFrame(s.doc, 2).arrows).toEqual([]);
    expect(diagramAtFrame(s.doc, 1).players[0]).toMatchObject({ x: 10, y: 10 });
    // A deep copy: the copy's arrow is its own.
    expect(diagramAtFrame(s.doc, 1).arrows[0]).not.toBe(diagramAtFrame(s.doc, 0).arrows[0]);
    s = run(s, { type: 'undo' });
    expect(frameCount(s.doc)).toBe(2);
  });

  it('does nothing at the phase cap', () => {
    let s = initialEditorState(base());
    for (let i = 1; i < TRAINING_LIMITS.DIAGRAM_FRAMES_MAX; i++) s = run(s, { type: 'duplicateFrame' });
    expect(frameCount(s.doc)).toBe(TRAINING_LIMITS.DIAGRAM_FRAMES_MAX);
    const before = s;
    expect(run(s, { type: 'duplicateFrame' })).toBe(before);
  });
});

describe('a goal on a line: its turn handle where it can be reached (owner 2026-12-13)', () => {
  const W = 340;
  const goalOn = (area: DrillDiagram['area'], x: number, y: number) => {
    const r = placeItem(emptyDiagram(area), 'goal', [x, y]);
    if (!r.ok) throw new Error('not placed');
    return r.diagram;
  };
  const inside = (p: DiagramPoint, v: { x0: number; y0: number; x1: number; y1: number }) =>
    p[0] >= v.x0 + 12 && p[0] <= v.x1 - 12 && p[1] >= v.y0 + 12 && p[1] <= v.y1 - 12;

  /** @critical @edge-case */
  it('on each of the four lines the handle is inside the visible board (the field side), at both sizes and zoomed', () => {
    for (const area of ['quarter', 'half', 'full'] as const) {
      const H = W / diagramAspect(area);
      const spots: [number, number][] = [[34, 0.5], [34, 99.5], [0.5, 30], [67.5, 30]];
      for (const [x, y] of spots) {
        const d = goalOn(area, x, y);
        const o = d.objects[0];
        expect([area, x, y, o.x === 0 || o.x === 68 || o.y === 0 || o.y === 100]).toEqual([area, x, y, true]);
        for (const disc of [13, 18]) {
          const whole = { x0: 0, y0: 0, x1: W, y1: H };
          const [h] = handlesFor(d, { list: 'objects', index: 0 }, W, H, disc, null, 0, whole);
          expect([area, x, y, disc, inside(h.at, whole)]).toEqual([area, x, y, disc, true]);
          // Zoomed 2x round the goal: still inside what shows.
          const [gx, gy] = [(o.x / 68) * W, (o.y / 100) * H];
          const zoom = { x0: Math.max(0, gx - W / 4), y0: Math.max(0, gy - H / 4), x1: Math.min(W, gx + W / 4), y1: Math.min(H, gy + H / 4) };
          const [hz] = handlesFor(d, { list: 'objects', index: 0 }, W, H, disc, null, 0, zoom);
          expect([area, x, y, disc, 'zoom', inside(hz.at, zoom)]).toEqual([area, x, y, disc, 'zoom', true]);
        }
      }
    }
  });

  it('a goal on the bottom line: the handle above it; dragging it turns the goal the same way round', () => {
    const d = goalOn('quarter', 34, 99.5);
    expect(d.objects[0].rot).toBe(180);
    const H = W / diagramAspect('quarter');
    const [h] = handlesFor(d, { list: 'objects', index: 0 }, W, H, 15, null, 0, { x0: 0, y0: 0, x1: W, y1: H });
    expect(h.offset).toBe(180);
    expect(h.at[1]).toBeLessThan(H);
    // Dragged straight to where it is: the goal keeps facing down (no flip).
    let s: DiagramEditorState = { ...initialEditorState(d), selected: [{ list: 'objects', index: 0 }] };
    const at = toDiagramPoint(h.at[0], h.at[1], W, H);
    s = diagramEditorReducer(s, { type: 'dragHandle', handle: 'rotate', at, offset: h.offset });
    expect(Math.round(((s.diagram.objects[0].rot ?? 0) + 360) % 360)).toBe(180);
    // A goal in the open keeps its handle in front of it (no offset).
    const open = placeItem(emptyDiagram('quarter'), 'goal', [34, 50]);
    if (!open.ok) throw new Error('not placed');
    const [h2] = handlesFor(open.diagram, { list: 'objects', index: 0 }, W, H, 15, null, 0, { x0: 0, y0: 0, x1: W, y1: H });
    expect(h2.offset).toBeUndefined();
  });
});

describe('smart guides (owner 2026-12-13)', () => {
  const base = (): DrillDiagram => ({
    ...emptyDiagram('grid'),
    players: [
      { id: 'a', x: 20, y: 30, side: 'A' },
      { id: 'b', x: 26, y: 34, side: 'A' },
      { id: 'c', x: 50, y: 70, side: 'B' },
    ],
    texts: [{ x: 10, y: 90, text: 'T' }],
  });
  const input = { landmarks: { xs: [34], ys: [50] }, tol: [1, 1] as [number, number] };
  const dragged = (s: DiagramEditorState, dx: number, dy: number) => run(s, { type: 'dragMove', dx, dy });

  it('the nearest candidate within the distance (binary search), or none', () => {
    const xs = [1, 5, 9, 20];
    expect(nearestWithin(xs, 8.4, 1)).toBe(9);
    expect(nearestWithin(xs, 5.6, 1)).toBe(5);
    expect(nearestWithin(xs, 14, 1)).toBeNull();
    expect(nearestWithin(xs, 0.2, 1)).toBe(1);
    expect(nearestWithin(xs, 20.9, 1)).toBe(20);
    expect(nearestWithin([], 3, 1)).toBeNull();
  });

  it('candidates: the other items\' centres and the landmarks, not the moving items', () => {
    const t = alignTargets(base(), [{ list: 'players', index: 0 }], input)!;
    expect(t.centre).toEqual([20, 30]);
    expect(t.xs).toEqual([10, 26, 34, 50]);
    expect(t.ys).toEqual([34, 50, 70, 90]);
  });

  /** @critical */
  it('pulls onto an item\'s line and a landmark within the distance; lets go past it (nothing kept)', () => {
    const t = alignTargets(base(), [{ list: 'players', index: 0 }], input)!;
    const near = alignDrag(t, 29.4, 10);
    expect(near.guides).toEqual({ x: 50, y: null });
    expect([near.dx, near.dy]).toEqual([expect.closeTo(30, 9), 10]);
    const both = alignDrag(t, 13.5, 19.6);
    expect(both.guides).toEqual({ x: 34, y: 50 });
    expect([both.dx, both.dy]).toEqual([expect.closeTo(14, 9), expect.closeTo(20, 9)]);
    expect(alignDrag(t, 31.5, 10)).toEqual({ dx: 31.5, dy: 10, guides: null });
  });

  it('in the reducer: guides while dragging, gone on release, never in the drill; one undo step', () => {
    let s = run(initialEditorState(base()), { type: 'dragStart', hit: { list: 'players', index: 0 }, align: input });
    s = dragged(s, 29.6, 10);
    expect(s.guides).toEqual({ x: 50, y: null });
    expect(s.diagram.players[0].x).toBeCloseTo(50, 9);
    expect(s.diagram.players[0].y).toBe(40);
    s = dragged(s, 33, 10);
    expect(s.guides).toBeNull();
    s = dragged(s, 30.3, 10);
    s = run(s, { type: 'dragEnd' });
    expect(s.guides).toBeNull();
    expect(s.align).toBeNull();
    expect(s.doc.players[0].x).toBeCloseTo(50, 9);
    expect(JSON.stringify(s.doc)).not.toMatch(/guide|align/);
    expect(s.past).toHaveLength(1);
  });

  it('a group lines up by its box centre', () => {
    let s = run(initialEditorState(base()), { type: 'select', refs: [{ list: 'players', index: 0 }, { list: 'players', index: 1 }] });
    s = run(s, { type: 'dragStart', hit: { list: 'players', index: 0 }, align: input });
    // Centre (23, 32): moved by 10.6 it is at 33.6, pulled to the middle (34).
    s = dragged(s, 10.6, 10);
    expect(s.guides).toEqual({ x: 34, y: null });
    expect(s.diagram.players[0].x).toBeCloseTo(31, 6);
    expect(s.diagram.players[1].x).toBeCloseTo(37, 6);
  });

  it('the grid wins (no guides), and "off" has neither', () => {
    let s = run(initialEditorState(base()), { type: 'snapMode', mode: 'grid' }, { type: 'dragStart', hit: { list: 'players', index: 0 }, align: input });
    expect(s.align).toBeNull();
    s = dragged(s, 29.6, 5);
    expect(s.guides).toBeNull();
    s = run(initialEditorState(base()), { type: 'snapMode', mode: 'off' }, { type: 'dragStart', hit: { list: 'players', index: 0 }, align: input });
    s = dragged(s, 29.6, 5);
    expect(s.guides).toBeNull();
    expect(s.diagram.players[0].x).toBeCloseTo(49.6, 6);
    // The old grid switch maps onto the modes.
    expect(run(initialEditorState(base()), { type: 'snap', on: true }).snapMode).toBe('grid');
    expect(initialEditorState(base()).snapMode).toBe('guides');
  });

  /** Owner r13: a side strip laid flush against a main area, or lined up with its edge. */
  it('moving an area: its edges snap flush or aligned to other areas\' edges and the pitch lines', () => {
    const d: DrillDiagram = {
      ...emptyDiagram('full'),
      zones: [
        { kind: 'rect', x: 10, y: 20, w: 30, h: 40 },
        { kind: 'rect', x: 50, y: 70, w: 8, h: 10 },
        { kind: 'circle', x: 0, y: 0, w: 4, h: 4 },
      ],
    };
    const align = { landmarks: { xs: [], ys: [] }, edges: { xs: [3], ys: [95] }, tol: [1, 1] as [number, number] };
    const t = alignTargets(d, [{ list: 'zones', index: 1 }], align)!;
    // Other areas' edges (the circle's box too) and the pitch lines.
    expect(t.edges?.xs).toEqual([0, 3, 4, 10, 40]);
    expect(t.edges?.ys).toEqual([0, 4, 20, 60, 95]);
    expect(t.edges?.offX).toEqual([-4, 4]);
    // Its left edge (50) moved by -9.4 is at 40.6: flush against the main area's right edge (40);
    // its top (70) moved by -49.6 is at 20.4: in line with the main area's top (20).
    const flush = alignDrag(t, -9.4, -49.6);
    expect(flush.guides).toEqual({ x: 40, y: 20 });
    expect([flush.dx, flush.dy]).toEqual([expect.closeTo(-10, 9), expect.closeTo(-50, 9)]);
    // Its bottom (80) to the pitch line at 95.
    expect(alignDrag(t, 3, 14.6)).toMatchObject({ dy: expect.closeTo(15, 9), guides: { x: null, y: 95 } });
    // In the reducer.
    let s = run(initialEditorState(d), { type: 'dragStart', hit: { list: 'zones', index: 1 }, align });
    s = dragged(s, -9.4, -49.6);
    expect(s.diagram.zones[1].x).toBeCloseTo(40, 9);
    expect(s.diagram.zones[1].y).toBeCloseTo(20, 9);
    // A thing that is not an area lines up by its centre only.
    expect(alignTargets(base(), [{ list: 'players', index: 0 }], align)?.edges?.offX).toEqual([]);
  });

  it('a goal still snaps onto a line with the guides on', () => {
    const d: DrillDiagram = { ...emptyDiagram('quarter'), objects: [{ type: 'goal', x: 34, y: 50 }] };
    let s = run(initialEditorState(d), { type: 'dragStart', hit: { list: 'objects', index: 0 }, align: input });
    s = dragged(s, 0, 49);
    expect(s.diagram.objects[0]).toMatchObject({ y: 100, rot: 180 });
  });

  it('the pitch landmarks: the long centre line, the spots, the boxes\' middles, the halfway line (full); the middle only on Ruutu', () => {
    const soccer = getFieldConfig('soccer');
    const full = pitchLandmarks('full', 340, 525, soccer);
    expect(full.xs).toEqual([170]);
    expect(full.ys).toContain(525 / 2);
    expect(full.ys).toContain(5 + 525 * soccer.penaltySpotDistance);
    expect(full.ys).toContain(525 - 5 - 525 * soccer.penaltySpotDistance);
    expect(full.ys).toContain(5 + (525 * soccer.penaltyArea.height) / 2);
    const half = pitchLandmarks('half', 340, 262, soccer);
    expect(half.ys).toContain(5 + 2 * 262 * soccer.penaltySpotDistance);
    expect(half.ys.every((y) => y > 5 && y < 257)).toBe(true);
    expect(pitchLandmarks('grid', 340, 340, soccer)).toEqual({ xs: [170], ys: [170] });
    expect(pitchLandmarks('quarter', 340, 525, getFieldConfig('futsal')).xs).toEqual([170]);
    // Owner r19: an eighth at the goal end has the quarter's penalty spot (its upper half); at the halfway line, its middles only.
    const goalEnd = pitchLandmarks('eighth', 340, 262, soccer, 0);
    const pitchH = 2 * (2 * 262 - 10) - 10;
    expect(goalEnd.ys).toContain(5 + pitchH * soccer.penaltySpotDistance);
    expect(pitchLandmarks('eighth', 340, 262, soccer, 2)).toEqual({ xs: [170], ys: [131] });
  });
});

/** Owner r19 (2026-12-14): any of the 4 quarters or 8 eighths; the board and the items stay. */
describe('the piece of the pitch in the editor (r19)', () => {
  const withItems = (d: DrillDiagram): DrillDiagram => ({ ...d, players: [{ id: 'p1', x: 10, y: 20, side: 'A' }], objects: [{ type: 'cone', x: 30, y: 40 }] });

  it('a new eighth says its default piece; a new quarter keeps it implicit', () => {
    expect(emptyDiagram('eighth').areaPart).toBe(2);
    expect(emptyDiagram('eighth', 'soccer', 6).areaPart).toBe(6);
    expect(emptyDiagram('quarter')).not.toHaveProperty('areaPart');
    expect(emptyDiagram('quarter', 'soccer', 3).areaPart).toBe(3);
    expect(emptyDiagram('eighth', 'futsal')).not.toHaveProperty('areaPart');
  });

  /** @critical a piece change only changes the markings: one undo step, every item where it was */
  it('areaPart: the items keep their places, one undo step; an out-of-range or the same piece changes nothing', () => {
    const d = withItems(emptyDiagram('eighth'));
    const s0 = initialEditorState(d);
    const s1 = diagramEditorReducer(s0, { type: 'areaPart', part: 5 });
    expect(s1.diagram.areaPart).toBe(5);
    expect(s1.diagram.players).toEqual(d.players);
    expect(s1.diagram.objects).toEqual(d.objects);
    expect(s1.past).toHaveLength(1);
    expect(diagramEditorReducer(s1, { type: 'undo' }).diagram.areaPart).toBe(2);
    expect(diagramEditorReducer(s1, { type: 'areaPart', part: 5 })).toBe(s1);
    expect(diagramEditorReducer(s1, { type: 'areaPart', part: 8 })).toBe(s1);
    // A quarter's piece 0 is not stored (absent = 0).
    const q = diagramEditorReducer(diagramEditorReducer(initialEditorState(emptyDiagram('quarter')), { type: 'areaPart', part: 2 }), { type: 'areaPart', part: 0 });
    expect(q.diagram).not.toHaveProperty('areaPart');
    // No pieces on the half.
    const half = initialEditorState(emptyDiagram('half'));
    expect(diagramEditorReducer(half, { type: 'areaPart', part: 1 })).toBe(half);
  });

  it('the area: quarter <-> eighth keeps the corner; any other area drops the piece; clearing keeps it', () => {
    let s = initialEditorState(emptyDiagram('quarter', 'soccer', 3));
    s = diagramEditorReducer(s, { type: 'area', area: 'eighth' });
    expect(s.diagram.areaPart).toBe(5);
    s = diagramEditorReducer(s, { type: 'area', area: 'quarter' });
    expect(s.diagram.areaPart).toBe(3);
    s = diagramEditorReducer(s, { type: 'area', area: 'full' });
    expect(s.diagram).not.toHaveProperty('areaPart');
    s = diagramEditorReducer(s, { type: 'area', area: 'eighth' });
    expect(s.diagram.areaPart).toBe(2);
    s = diagramEditorReducer(diagramEditorReducer(initialEditorState(withItems(emptyDiagram('eighth', 'soccer', 7))), { type: 'clear' }), { type: 'undo' });
    expect(s.diagram.areaPart).toBe(7);
    const cleared = diagramEditorReducer(initialEditorState(withItems(emptyDiagram('eighth', 'soccer', 7))), { type: 'clear' });
    expect(cleared.diagram.areaPart).toBe(7);
  });

  it('the eighth is stored landscape (34 x 26.25 m) and shown turned, portrait (owner r21); metres across are the quarter\'s', () => {
    expect(diagramAspect('eighth')).toBeCloseTo(34 / 26.25, 6);
    expect(displayTurn('eighth')).toBe(90);
    expect(displayAspect('eighth')).toBeCloseTo(26.25 / 34, 6);
    expect(metresPerPx('eighth', 340, 262)[0]).toBeCloseTo(metresPerPx('quarter', 340, 525)[0], 6);
  });
});

/**
 * Owner r21 (2026-12-14): the eighth is SHOWN portrait, 26.25 m across x 34 m tall, turned like the half
 * pitch (its goal end on the right). Only the display turns; what is stored stays the r19 landscape
 * form. Every earlier form, written down:
 * - r17 / r18 upright (no areaPart; stored x 0 = the halfway line, y 0 = the touchline): normalize turns
 *   it once onto the r19 form (eighthFromUpright, piece 2); the display's turn then shows it EXACTLY as
 *   r17 / r18 did (that view was already portrait, the halfway line on the left).
 * - r19 / r20 landscape (areaPart, the same form as r21): read as stored, no conversion; shown turned.
 * - r21: the r19 form, so reading it again never turns anything (no marker needed).
 */
describe('the eighth shown portrait (owner r21)', () => {
  const W = 340;
  const H = W / diagramAspect('eighth');
  /** Where a stored point shows on the screen box, as fractions of its width and height. */
  const onScreen = (d: AreaSpec, x: number, y: number): [number, number] => {
    const b = boardToBox((x / 68) * W, (y / 100) * H, W, H, displayTurned(d));
    return [Math.round((b.x / b.w) * 1000) / 1000, Math.round((b.y / b.h) * 1000) / 1000];
  };
  const base = { v: 2, players: [], objects: [], arrows: [], zones: [], texts: [] };

  it('every piece is turned, portrait (26.25 wide x 34 tall), with its goal end on the right', () => {
    for (let part = 0; part < 8; part++) {
      const d = { area: 'eighth' as const, areaPart: part };
      expect(displayTurn(d)).toBe(90);
      expect(displayAspect(d)).toBeCloseTo(26.25 / 34, 6);
      // The stored top edge (a goal-end piece's goal line) shows on the right; the bottom (a halfway piece's halfway line) on the left.
      expect(onScreen(d, 34, 0)[0]).toBe(1);
      expect(onScreen(d, 34, 100)[0]).toBe(0);
      // The stored left edge (the touchline of an unmirrored piece) shows at the top, the right edge at the bottom.
      expect(onScreen(d, 0, 50)[1]).toBe(0);
      expect(onScreen(d, 68, 50)[1]).toBe(1);
    }
  });

  /** @critical an r17 / r18 eighth shows exactly where it showed then: one turn on read, the display's turn back */
  it('r17 / r18 upright (no piece): every item shows on the same screen spot as then, facing the same way', () => {
    const old = {
      ...base,
      area: 'eighth',
      players: [{ id: 'p1', x: 10, y: 20, side: 'A' }, { id: 'p2', x: 60, y: 90, side: 'B' }],
      objects: [{ id: 'o1', type: 'goal_small', x: 34, y: 50, rot: 30 }],
      arrows: [{ kind: 'pass', from: [5, 5], to: [40, 70] }],
    };
    const d = normalizeDrillDiagram(old)!;
    expect(d.areaPart).toBe(2);
    // r17 drew it unturned on an upright board: a point showed at (x / 68, y / 100).
    for (const [i, [x, y]] of ([[10, 20], [60, 90]] as const).entries()) {
      const p = d.players[i];
      expect(onScreen(d, p.x, p.y)[0]).toBeCloseTo(x / 68, 2);
      expect(onScreen(d, p.x, p.y)[1]).toBeCloseTo(y / 100, 2);
    }
    expect(onScreen(d, ...d.arrows[0].to)[0]).toBeCloseTo(40 / 68, 2);
    expect(onScreen(d, ...d.arrows[0].to)[1]).toBeCloseTo(70 / 100, 2);
    // Turned 90 degrees less on read, 90 more by the display: as drawn then.
    // (A goal turns with the board: its angle on the screen = its angle on the board + the display's turn.)
    expect((objectDrawnRot(d.objects[0], displayTurn(d)) + displayTurn(d)) % 360).toBe(30);
  });

  it('r19 / r20 landscape (with a piece): read as stored, no conversion; the display turns it once', () => {
    const r19 = { ...base, area: 'eighth', areaPart: 6, players: [{ id: 'p1', x: 10, y: 20, side: 'A' }], arrows: [{ kind: 'run', from: [0, 0], to: [68, 100] }] };
    const d = normalizeDrillDiagram(r19)!;
    expect(d.areaPart).toBe(6);
    expect(d.players[0]).toMatchObject({ x: 10, y: 20 });
    expect(d.arrows[0]).toMatchObject({ from: [0, 0], to: [68, 100] });
    // Board (x, y) shows at screen (1 - y / 100, x / 68).
    expect(onScreen(d, 10, 20)).toEqual([0.8, 0.147]);
  });

  it('r21 is the r19 form: saved and read again it is never turned a second time', () => {
    const r21 = normalizeDrillDiagram({ ...base, area: 'eighth', areaPart: 3, players: [{ id: 'p1', x: 10, y: 20, side: 'A' }] })!;
    expect(normalizeDrillDiagram(JSON.parse(JSON.stringify(r21)))).toEqual(r21);
    expect(normalizeDrillDiagram(JSON.parse(JSON.stringify(normalizeDrillDiagram(r21))))).toEqual(r21);
  });

  it('fills the tall board: a phone-wide box is width-bound, its picture 34 / 26.25 times as tall', () => {
    const fit = fitBoard({ w: 388, h: 900 }, { area: 'eighth', areaPart: 2 }, 340);
    expect(fit.turned).toBe(true);
    expect(fit.boxW).toBe(388);
    expect(fit.boxH / fit.boxW).toBeCloseTo(34 / 26.25, 1);
  });
});

describe('"Kentän viivat" (owner-approved r10, 2026-12-13)', () => {
  it('linesOf: absent or unknown = all; withLines drops the key at all', () => {
    expect(linesOf(emptyDiagram('quarter'))).toBe('all');
    expect(linesOf({ lines: 'sideways' } as unknown as DrillDiagram)).toBe('all');
    expect(linesOf(null)).toBe('all');
    const b = withLines(emptyDiagram('quarter'), 'bounds');
    expect(b.lines).toBe('bounds');
    const back = withLines(b, 'all');
    expect('lines' in back).toBe(false);
    const same = emptyDiagram('quarter');
    expect(withLines(same, 'all')).toBe(same);
  });

  it('survives saving and loading (normalize), an unknown value reads as all, the default is not stored', () => {
    const d = { ...emptyDiagram('quarter'), lines: 'faint' as const };
    expect(normalizeDrillDiagram(JSON.parse(JSON.stringify(d)))?.lines).toBe('faint');
    expect(normalizeDrillDiagram({ ...d, lines: 'bounds' })?.lines).toBe('bounds');
    expect('lines' in (normalizeDrillDiagram({ ...d, lines: 'all' }) ?? {})).toBe(false);
    expect('lines' in (normalizeDrillDiagram({ ...d, lines: 'neon' }) ?? {})).toBe(false);
  });

  it('a copy keeps it: Kopioi / Monista a drill, a drill in a session, a phase duplicated', () => {
    const drill = normalizeDrill(JSON.parse(JSON.stringify(TestFixtures.training.drill({ diagram: { ...emptyDiagram('quarter'), lines: 'bounds' } }))));
    expect(drill?.diagram?.lines).toBe('bounds');
    expect(duplicateDrill(drill!, '(kopio)').diagram?.lines).toBe('bounds');
    expect(drillCopy(drill!).diagram?.lines).toBe('bounds');
    const plain: DrillDiagram = { ...emptyDiagram('quarter'), lines: 'bounds', players: [{ id: 'a', x: 10, y: 10, side: 'A' }] };
    let s = initialEditorState(plain);
    s = run(s, { type: 'addFrame' }, { type: 'duplicateFrame' });
    expect(s.doc.lines).toBe('bounds');
    expect(diagramAtFrame(s.doc, 2).lines).toBe('bounds');
  });

  /** @critical */
  it('the reducer sets it for the whole drill (every phase), one undo step; the same value changes nothing', () => {
    const d: DrillDiagram = { ...emptyDiagram('half'), players: [{ id: 'a', x: 10, y: 10, side: 'A' }] };
    let s = run(initialEditorState(d), { type: 'addFrame' });
    const steps = s.past.length;
    s = run(s, { type: 'lines', value: 'faint' });
    expect(s.past.length).toBe(steps + 1);
    expect(s.doc.lines).toBe('faint');
    expect(diagramAtFrame(s.doc, 0).lines).toBe('faint');
    expect(diagramAtFrame(s.doc, 1).lines).toBe('faint');
    expect(run(s, { type: 'lines', value: 'faint' })).toBe(s);
    s = run(s, { type: 'undo' });
    expect('lines' in s.doc).toBe(false);
  });
});

describe('a text\'s own size (owner r11)', () => {
  it('- / + on a selected text: its scale (one undo step for a run of taps), saved, reset to 100%', () => {
    const d: DrillDiagram = { ...emptyDiagram('half'), texts: [{ x: 30, y: 30, text: 'Maali' }] };
    let s = run(initialEditorState(d), { type: 'select', refs: [{ list: 'texts', index: 0 }] });
    const steps = s.past.length;
    s = run(s, { type: 'scaleItems', dir: 1 }, { type: 'scaleItems', dir: 1 });
    expect(s.diagram.texts[0].scale).toBeGreaterThan(1);
    expect(s.past.length).toBe(steps + 1);
    expect(normalizeDrillDiagram(JSON.parse(JSON.stringify(s.doc)))?.texts[0].scale).toBe(s.diagram.texts[0].scale);
    s = run(s, { type: 'resetScale' });
    expect('scale' in s.diagram.texts[0]).toBe(false);
    s = run(s, { type: 'undo' }, { type: 'undo' });
    expect(s.diagram.texts[0]).toEqual({ x: 30, y: 30, text: 'Maali' });
  });
});

describe('equal spacing (owner r14)', () => {
  /** Three cones in a row 10 apart at y 50, and one cone far off the row. */
  const row: DiagramPoint[] = [
    [10, 50],
    [20, 50.4],
    [30, 49.8],
    [40, 80],
  ];

  it('beside the row: the gap already in it, from the item at the end (either side)', () => {
    const right = spacingSnap(row, [39.3, 51], 0, 2, 1)!;
    expect(right.v).toBeCloseTo(40, 9);
    // Every gap of that size shows a marker: the new one and the two it matches.
    expect(right.marks.map((m) => [m.a, m.b])).toEqual([
      [10, 20],
      [20, 30],
      [30, 40],
    ]);
    expect(right.marks.every((m) => m.axis === 'x')).toBe(true);
    expect(spacingSnap(row, [0.6, 50], 0, 2, 1)?.v).toBeCloseTo(0, 9);
  });

  it('halfway between two neighbours: two equal gaps', () => {
    const pts: DiagramPoint[] = [
      [10, 20],
      [30, 20],
    ];
    const mid = spacingSnap(pts, [20.7, 20], 0, 2, 1)!;
    expect(mid.v).toBe(20);
    expect(mid.marks).toEqual([
      { axis: 'x', a: 10, b: 20, at: 20 },
      { axis: 'x', a: 20, b: 30, at: 20 },
    ]);
  });

  it('nothing when too far from an equal gap, off the row, or with fewer than two items in it', () => {
    expect(spacingSnap(row, [43, 50], 0, 2, 1)).toBeNull();
    // Off the row (more than the band from the cones' centres): no row.
    expect(spacingSnap(row, [40, 56], 0, 2, 1)).toBeNull();
    expect(spacingSnap([[10, 50]], [20, 50], 0, 2, 1)).toBeNull();
    // Items on top of each other are not a gap.
    expect(
      spacingSnap(
        [
          [10, 50],
          [10.2, 50],
        ],
        [10.4, 50],
        0,
        2,
        1,
      ),
    ).toBeNull();
  });

  it('never past the next item: a gap does not reach over a neighbour', () => {
    // Cones at 0, 10 and 14 (gaps 10 and 4): beside the last one, both gaps are offered (24 for the 10 gap).
    const pts: DiagramPoint[] = [
      [0, 0],
      [10, 0],
      [14, 0],
    ];
    expect(spacingSnap(pts, [24.5, 0], 0, 1, 1)?.v).toBe(24);
    // 10 + 10 = 20 lies past 14: not offered as a place beside 10.
    const s = spacingSnap(pts, [19.6, 0], 0, 1, 1);
    expect(s?.v).not.toBe(20);
  });

  it('down the board too (a column)', () => {
    const col: DiagramPoint[] = [
      [30, 10],
      [30.5, 25],
    ];
    const s = spacingSnap(col, [29.8, 39], 1, 2, 1.2)!;
    expect(s.v).toBe(40);
    expect(s.marks.map((m) => m.axis)).toEqual(['y', 'y']);
  });

  const diagramRow = (): DrillDiagram => ({
    ...emptyDiagram('grid'),
    objects: [
      { type: 'cone', x: 10, y: 50 },
      { type: 'cone', x: 20, y: 50 },
      { type: 'cone', x: 50, y: 20 },
    ],
  });
  const input = { landmarks: { xs: [], ys: [] }, tol: [1, 1] as [number, number], band: [2, 2] as [number, number] };

  /** @critical */
  it('in the reducer: a dragged item snaps to the row\'s gap with markers, one undo step, nothing saved of it', () => {
    let s = run(initialEditorState(diagramRow()), { type: 'dragStart', hit: { list: 'objects', index: 2 }, align: input });
    // Dragged from (50, 20) to about (29.4, 50.6): the gap 10 beside the cone at 20 puts it at 30.
    s = run(s, { type: 'dragMove', dx: -20.6, dy: 30.6 });
    expect(s.diagram.objects[2].x).toBeCloseTo(30, 6);
    expect(s.guides?.spacing?.length).toBe(2);
    s = run(s, { type: 'dragEnd' });
    expect(s.guides).toBeNull();
    expect(s.past).toHaveLength(1);
    expect(JSON.stringify(s.doc)).not.toMatch(/spacing|guide/);
  });

  it('Kiinnitys: only with Apuviivat (the grid and off have none); a group has none', () => {
    for (const mode of ['grid', 'off'] as const) {
      let s = run(initialEditorState(diagramRow()), { type: 'snapMode', mode }, { type: 'dragStart', hit: { list: 'objects', index: 2 }, align: input });
      s = run(s, { type: 'dragMove', dx: -20.6, dy: 30.6 });
      expect(s.guides?.spacing).toBeUndefined();
    }
    const t = alignTargets(diagramRow(), [{ list: 'objects', index: 1 }, { list: 'objects', index: 2 }], input)!;
    expect(t.points).toBeUndefined();
  });

  it('a centre line nearer than the gap wins (the item lines up instead)', () => {
    const t = alignTargets(diagramRow(), [{ list: 'objects', index: 2 }], { ...input, landmarks: { xs: [29.5], ys: [] } })!;
    const r = alignDrag(t, -20.4, 30);
    // At 29.6: the landmark 29.5 is 0.1 away, the gap's 30 is 0.4 away.
    expect(r.dx).toBeCloseTo(-20.5, 9);
    expect(r.guides?.x).toBe(29.5);
    expect(r.guides?.spacing).toBeUndefined();
  });
});

describe('Lukitse (owner r14)', () => {
  const d = (): DrillDiagram => ({
    ...emptyDiagram('half'),
    players: [{ id: 'a', x: 20, y: 20, side: 'A' }],
    objects: [{ type: 'goal', x: 34, y: 0 }],
    zones: [{ kind: 'rect', x: 10, y: 40, w: 30, h: 30 }],
    texts: [{ x: 50, y: 50, text: 'T' }],
  });
  const z0 = { list: 'zones', index: 0 } as const;

  it('stored as an optional `locked: true`; anything else, and older data, reads as free', () => {
    const locked = setLocked(d(), [z0, { list: 'texts', index: 0 }, { list: 'players', index: 0 }], true);
    const back = normalizeDrillDiagram(JSON.parse(JSON.stringify(locked)))!;
    expect(back.zones[0].locked).toBe(true);
    expect(back.texts[0].locked).toBe(true);
    expect(back.players[0].locked).toBe(true);
    expect('locked' in back.objects[0]).toBe(false);
    const odd = normalizeDrillDiagram({ ...d(), players: [{ id: 'a', x: 1, y: 1, side: 'A', locked: 'yes' }] })!;
    expect('locked' in odd.players[0]).toBe(false);
    expect(normalizeDrillDiagram(JSON.parse(JSON.stringify(d())))).toEqual(d());
    // Free again: the key is gone (as data saved before the lock).
    expect(setLocked(locked, [z0], false).zones[0]).toEqual(d().zones[0]);
    expect(setLocked(d(), [z0], false)).toEqual(d());
  });

  /** @critical */
  it('a locked item is not dragged, resized, turned or nudged; its handles are gone; one undo step to lock', () => {
    let s = run(initialEditorState(d()), { type: 'select', refs: [z0] }, { type: 'lock', on: true });
    expect(s.past).toHaveLength(1);
    expect(isLocked(s.diagram, z0)).toBe(true);
    expect(handlesFor(s.diagram, z0, 68, 100, 3)).toEqual([]);
    const before = s.diagram.zones[0];
    s = run(s, { type: 'dragStart', hit: z0 }, { type: 'dragMove', dx: 5, dy: 5 }, { type: 'dragEnd' });
    s = run(s, { type: 'dragStart' }, { type: 'dragHandle', handle: 'resize', at: [60, 90], index: 8 }, { type: 'dragEnd' });
    s = run(s, { type: 'rotate', deg: 90 }, { type: 'nudge', dx: 1, dy: 0 }, { type: 'transform', how: 'rotate' });
    expect(s.diagram.zones[0]).toEqual(before);
    expect(s.past).toHaveLength(1);
  });

  it('in a selection with free items, only the free ones move; the toggle locks or frees all of them', () => {
    let s = run(initialEditorState(setLocked(d(), [z0], true)), { type: 'select', refs: [z0, { list: 'players', index: 0 }] });
    s = run(s, { type: 'dragStart', hit: { list: 'players', index: 0 } }, { type: 'dragMove', dx: 4, dy: 0 }, { type: 'dragEnd' });
    expect(s.diagram.players[0].x).toBe(24);
    expect(s.diagram.zones[0].x).toBe(10);
    s = run(s, { type: 'lock', on: true });
    expect(isLocked(s.diagram, { list: 'players', index: 0 })).toBe(true);
    s = run(s, { type: 'lock', on: false });
    expect(isLocked(s.diagram, z0)).toBe(false);
    expect(isLocked(s.diagram, { list: 'players', index: 0 })).toBe(false);
  });

  it('a press finds what is under a locked item (skipLocked), a copy starts free', () => {
    const locked: DrillDiagram = setLocked({ ...d(), players: [], objects: [], texts: [] }, [z0], true);
    // On the area's edge: found, unless locked items are skipped.
    expect(hitTest(locked, [10, 55], W, H, 4)).toEqual(z0);
    expect(hitTest(locked, [10, 55], W, H, 4, undefined, 0, 4, true)).toBeNull();
    const copy = duplicateItems(locked, [z0]);
    expect(copy.ok && copy.diagram.zones[1].locked).toBeUndefined();
  });
});

describe('Tuo eteen / Vie taakse (owner r14)', () => {
  const d = (): DrillDiagram => ({
    ...emptyDiagram('half'),
    players: [
      { id: 'a', x: 20, y: 20, side: 'A' },
      { id: 'b', x: 21, y: 20, side: 'B' },
      { id: 'c', x: 22, y: 20, side: 'A' },
    ],
    zones: [
      { kind: 'rect', x: 10, y: 10, w: 20, h: 20 },
      { kind: 'circle', x: 12, y: 12, w: 20, h: 20 },
    ],
  });

  it('moves the item to the top / bottom of its own layer (the selection follows), others keep their order', () => {
    const front = reorderItems(d(), [{ list: 'players', index: 0 }], 'front');
    expect(front.diagram.players.map((p) => p.id)).toEqual(['b', 'c', 'a']);
    expect(front.refs).toEqual([{ list: 'players', index: 2 }]);
    const back = reorderItems(d(), [{ list: 'players', index: 2 }, { list: 'zones', index: 1 }], 'back');
    expect(back.diagram.players.map((p) => p.id)).toEqual(['c', 'a', 'b']);
    expect(back.diagram.zones[0].kind).toBe('circle');
    expect(back.refs).toEqual([
      { list: 'players', index: 0 },
      { list: 'zones', index: 0 },
    ]);
    // Already on top: nothing changes.
    expect(canReorder(d(), [{ list: 'players', index: 2 }], 'front')).toBe(false);
    expect(canReorder(d(), [{ list: 'players', index: 2 }], 'back')).toBe(true);
  });

  /** @critical */
  it('one undo step, kept in the saved drill; the top one wins a tap on overlapping items', () => {
    const stacked: DrillDiagram = { ...d(), players: d().players.map((p) => ({ ...p, x: 20 })) };
    let s = run(initialEditorState(stacked), { type: 'select', refs: [{ list: 'players', index: 0 }] });
    expect(hitTest(s.diagram, [20, 20], W, H, 4)).toEqual({ list: 'players', index: 2 });
    s = run(s, { type: 'order', how: 'front' });
    // "a" is on top now: a tap on the pile picks it.
    expect(s.diagram.players[hitTest(s.diagram, [20, 20], W, H, 4)!.index].id).toBe('a');
    expect(s.past).toHaveLength(1);
    expect(s.selected).toEqual([{ list: 'players', index: 2 }]);
    expect(normalizeDrillDiagram(JSON.parse(JSON.stringify(s.doc)))!.players.map((p) => p.id)).toEqual(['b', 'c', 'a']);
    expect(run(s, { type: 'order', how: 'front' })).toBe(s);
    s = run(s, { type: 'undo' });
    expect(s.diagram.players.map((p) => p.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('an arrow\'s length in metres (owner r14)', () => {
  it('a straight arrow across a half pitch: the touchlines\' 68 m between the painted lines', () => {
    const [w, h] = [400, 300];
    const m = metresPerPx('half', w, h);
    const px = (p: DiagramPoint): DiagramPoint => [(p[0] / 68) * w, (p[1] / 100) * h];
    const straight = arrowPolyline({ kind: 'pass', from: [0, 50], to: [68, 50] }, px);
    const across = pathMetres(straight, m);
    // From board edge to board edge: a little over the 68 m between the lines (the run-off).
    expect(across).toBeGreaterThan(68);
    expect(across).toBeLessThan(76);
    // A bent arrow is longer than its chord; a route counts along its curve.
    const bent = pathMetres(arrowPolyline({ kind: 'pass', from: [0, 50], to: [68, 50], bend: 0.4 }, px), m);
    expect(bent).toBeGreaterThan(across);
    const route = pathMetres(arrowPolyline({ kind: 'run', from: [10, 50], to: [50, 50], via: [[30, 20]] }, px), m);
    expect(route).toBeGreaterThan(pathMetres(arrowPolyline({ kind: 'run', from: [10, 50], to: [50, 50] }, px), m));
  });
});

describe('the new equipment (owner r14)', () => {
  it('portti, palautusseinä and kulmalippu are things; a gate and a rebounder turn, the flag stays upright', () => {
    for (const type of ['gate', 'rebounder', 'corner_flag'] as const) {
      const placed = placeItem(emptyDiagram('half'), type, [30, 30]);
      expect(placed.ok && placed.diagram.objects[0].type).toBe(type);
    }
    expect(keepsUpright('gate')).toBe(false);
    expect(keepsUpright('rebounder')).toBe(false);
    expect(keepsUpright('corner_flag')).toBe(true);
    expect(countDiagram({ ...emptyDiagram('half'), objects: [{ type: 'gate', x: 1, y: 1 }] }).cones).toBe(2);
  });

  /** @critical */
  it('a gate\'s width: its handle on the cone, stretched about its middle (one undo step), stored and read back', () => {
    const d: DrillDiagram = { ...emptyDiagram('grid'), objects: [{ type: 'gate', x: 34, y: 50, rot: 90 }] };
    const ref = { list: 'objects', index: 0 } as const;
    const hs = handlesFor(d, ref, W, H, 3);
    const stretch = hs.find((h) => h.kind === 'stretch')!;
    // Turned 90: the gate runs down the board; the handle on its lower cone, the default width apart.
    expect(stretch.at[0]).toBeCloseTo(34, 6);
    // A new drawing is on the r16 scale (sizes: 2): the narrower default gap.
    expect(gateDefaultR(d)).toBe(GATE_DEFAULT_R_R16);
    expect(stretch.at[1]).toBeCloseTo(50 + (GATE_DEFAULT_R_R16 * 3) / 2, 6);
    let s = run(initialEditorState(d), { type: 'select', refs: [ref] }, { type: 'dragStart' });
    // 8 units down on a grid board (evenK 0.68): 8 * 0.68 = 5.44 even units, twice that wide.
    s = run(s, { type: 'dragHandle', handle: 'stretch', at: [34, 58] }, { type: 'dragEnd' });
    expect(s.diagram.objects[0].w).toBeCloseTo(10.9, 6);
    expect(s.diagram.objects[0].x).toBe(34);
    expect(s.past).toHaveLength(1);
    const back = normalizeDrillDiagram(JSON.parse(JSON.stringify(s.doc)))!;
    expect(back.objects[0].w).toBeCloseTo(10.9, 6);
    expect(gateHalfPx(back.objects[0], 3, 1)).toBeCloseTo(5.45, 6);
    // Not a gate: no width is kept; a gate never narrower than its least.
    expect('w' in normalizeDrillDiagram({ ...d, objects: [{ type: 'cone', x: 1, y: 1, w: 9 }] })!.objects[0]).toBe(false);
    expect(normalizeDrillDiagram({ ...d, objects: [{ type: 'gate', x: 1, y: 1, w: 0.2 }] })!.objects[0].w).toBe(1.5);
  });

  it('a gate is hit along its whole width, not only at its middle', () => {
    const d: DrillDiagram = { ...emptyDiagram('half'), objects: [{ type: 'gate', x: 34, y: 50, w: 20 }] };
    expect(hitTest(d, [43, 50], W, H, 2, 2)).toEqual({ list: 'objects', index: 0 });
    expect(hitTest({ ...d, objects: [{ type: 'gate', x: 34, y: 50 }] }, [43, 50], W, H, 2, 2)).toBeNull();
  });
});

describe('Ruutu\'s size (owner r14 item 6)', () => {
  const grid = (gridSize?: { w: number; h: number }): DrillDiagram => ({
    ...emptyDiagram('grid'),
    players: [{ id: 'a', x: 34, y: 50, side: 'A' }],
    ...(gridSize ? { gridSize } : {}),
  });

  it('absent = 20 x 20 m: a drill saved before draws exactly as before', () => {
    expect(diagramAspect(grid())).toBe(1);
    expect(diagramAspect('grid')).toBe(1);
    expect(evenK(grid())).toBeCloseTo(0.68, 9);
    expect(metresPerPx(grid(), 400, 400)).toEqual([0.05, 0.05]);
    expect(normalizeDrillDiagram(JSON.parse(JSON.stringify(grid())))).toEqual(grid());
  });

  /** @critical */
  it('the board takes the size\'s shape; metres follow it; a wide one is shown turned like the half pitch', () => {
    const wide = grid({ w: 30, h: 20 });
    expect(diagramAspect(wide)).toBeCloseTo(1.5, 9);
    expect(evenK(wide)).toBeCloseTo(68 / 150, 9);
    expect(displayTurned(wide)).toBe(true);
    // A 600 x 400 px board of 30 x 20 m: 0.05 m a pixel each way.
    const [mx, my] = metresPerPx(wide, 600, 400);
    expect(mx).toBeCloseTo(0.05, 9);
    expect(my).toBeCloseTo(0.05, 9);
    const tall = grid({ w: 10, h: 40 });
    expect(diagramAspect(tall)).toBeCloseTo(0.25, 9);
    expect(displayTurned(tall)).toBe(false);
    // Only Ruutu reads it.
    expect(diagramAspect({ ...wide, area: 'half' })).toBe(diagramAspect('half'));
  });

  it('stored as whole metres within 5..60, the default left out; the normalizer keeps valid sizes only', () => {
    expect(withGridSize(grid(), { w: 30, h: 20 }).gridSize).toEqual({ w: 30, h: 20 });
    expect(withGridSize(grid(), { w: 2, h: 99.6 }).gridSize).toEqual({ w: 5, h: 60 });
    expect(withGridSize(grid(), { w: 12.4, h: 12.6 }).gridSize).toEqual({ w: 12, h: 13 });
    expect('gridSize' in withGridSize(grid({ w: 30, h: 20 }), { w: 20, h: 20 })).toBe(false);
    expect(withGridSize(grid(), { w: 20, h: 20 })).toEqual(grid());
    expect(withGridSize(grid(), { w: Number.NaN, h: 10 })).toEqual(grid());
    const read = (gridSize: unknown) => normalizeDrillDiagram({ ...grid(), gridSize });
    expect(read({ w: 30, h: 20 })?.gridSize).toEqual({ w: 30, h: 20 });
    expect(read({ w: 100, h: 1 })?.gridSize).toEqual({ w: 60, h: 5 });
    expect(read({ w: 20, h: 20 })).not.toHaveProperty('gridSize');
    expect(read({ w: 'x', h: 20 })).not.toHaveProperty('gridSize');
    expect(read('30x20')).not.toHaveProperty('gridSize');
  });

  it('in the reducer: one undo step for the whole drill (every phase); the items keep their places', () => {
    let s = run(initialEditorState(grid()), { type: 'addFrame' });
    const steps = s.past.length;
    s = run(s, { type: 'gridSize', size: { w: 30, h: 20 } });
    expect(s.past.length).toBe(steps + 1);
    expect(diagramAtFrame(s.doc, 0).gridSize).toEqual({ w: 30, h: 20 });
    expect(diagramAtFrame(s.doc, 1).gridSize).toEqual({ w: 30, h: 20 });
    expect(s.diagram.players[0]).toMatchObject({ x: 34, y: 50 });
    expect(run(s, { type: 'gridSize', size: { w: 30, h: 20 } })).toBe(s);
    s = run(s, { type: 'undo' });
    expect('gridSize' in s.doc).toBe(false);
  });
});

/** Owner r16 (2026-12-14): the smaller default sizes, the colours and the arrow shaft on a U-turn. */
describe('r16: sizes, colours and route shafts', () => {
  /** @critical a drawing saved before r16 draws exactly as before; a new one is on the r16 scale. */
  it('sizes: 2 marks the r16 scale; without it every factor is 1 and the gate is as wide as before', () => {
    const fresh = emptyDiagram('half');
    expect(fresh.sizes).toBe(DIAGRAM_SIZES_CURRENT);
    const legacy: DrillDiagram = { ...fresh, sizes: undefined };
    for (const kind of Object.keys(DRAW_FACTOR) as (keyof typeof DRAW_FACTOR)[]) {
      expect(drawFactor(legacy, kind)).toBe(1);
      expect(drawFactor(fresh, kind)).toBe(DRAW_FACTOR[kind]);
    }
    expect(drawFactor(fresh, 'player')).toBe(0.8);
    expect(drawFactor(fresh, 'goal')).toBe(1);
    expect(gateDefaultR(legacy)).toBe(GATE_DEFAULT_R);
    expect(gateHalfPx({}, 10, 1, gateDefaultR(fresh))).toBe((GATE_DEFAULT_R_R16 * 10) / 2);
    // Stored and read back; an unknown marker is dropped (draws as before).
    const back = normalizeDrillDiagram(JSON.parse(JSON.stringify(fresh)))!;
    expect(back.sizes).toBe(2);
    expect('sizes' in normalizeDrillDiagram({ ...fresh, sizes: 7 as unknown as 2 })!).toBe(false);
    expect('sizes' in normalizeDrillDiagram({ ...fresh, sizes: undefined })!).toBe(false);
  });

  it('a hit still reaches an item at its base radius (taps do not shrink with the drawing)', () => {
    const d: DrillDiagram = { ...emptyDiagram('half'), players: [{ id: 'a', x: 34, y: 50, side: 'A' }] };
    const legacy: DrillDiagram = { ...d, sizes: undefined };
    for (const at of [[35.5, 50], [34, 52]] as [number, number][]) {
      expect(hitTest(d, at, W, H, 2, 2)).toEqual(hitTest(legacy, at, W, H, 2, 2));
    }
  });

  it('the neutral never wears a team colour: yellow, then orange, green, purple', () => {
    expect(teamHex({}, 'N')).toBe(NEUTRAL);
    expect(NEUTRAL).toBe(COLOR_HEX.gold);
    expect(teamHex({ teams: { A: 'gold' } }, 'N')).toBe(COLOR_HEX.orange);
    expect(teamHex({ teams: { A: 'gold', B: 'orange' } }, 'N')).toBe(COLOR_HEX.green);
    expect(teamHex({ teams: { A: 'green', B: 'orange' } }, 'N')).toBe(NEUTRAL);
  });

  it('the contrast edge: navy on a light disc, white on a dark one', () => {
    expect(contrastEdge('#f4f6f9')).not.toBe('#ffffff');
    expect(contrastEdge(COLOR_HEX.gold)).not.toBe('#ffffff');
    expect(contrastEdge(COLOR_HEX.blue)).toBe('#ffffff');
    expect(contrastEdge(COLOR_HEX.sky)).toBe('#ffffff');
  });

  /** @critical owner r16 "bug?": a slalom route that turns back drew its shaft straight through the cones. */
  it('an arrow shaft keeps every bend of a route that turns back before its head', () => {
    // Right, down, back left, down, right again: the head points right at (10, 20).
    const route = 'M0 0 L10 0 L10 10 L0 10 L0 20 L10 20';
    const { d, len } = arrowShaft(route, [10, 20], [1, 0], 3);
    expect(d).toMatch(/10(\.0+)? 10(\.0+)?/);
    expect(d).toMatch(/0(\.0+)? 20(\.0+)?/);
    expect(len).toBeGreaterThan(45);
  });
});

describe('futsal surfaces and the bench (owner r18)', () => {
  const futsal = (area: DrillDiagram['area'], extra: Partial<DrillDiagram> = {}): DrillDiagram => ({ ...emptyDiagram(area, 'futsal'), ...extra });

  it('the futsal court has its true proportions: by default 25 x 38 m, the half court 25 x 19 m (turned like the half pitch)', () => {
    expect(diagramAspect({ area: 'full', court: 'futsal' })).toBeCloseTo(25 / 38, 5);
    expect(diagramAspect({ area: 'half', court: 'futsal' })).toBeCloseTo(25 / 19, 5);
    expect(displayTurned({ area: 'half', court: 'futsal' })).toBe(true);
    expect(displayTurned({ area: 'full', court: 'futsal' })).toBe(false);
    // A 40 x 20 m court's half is a square: not turned.
    expect(displayTurned({ area: 'half', court: 'futsal', courtSize: { w: 20, h: 40 } })).toBe(false);
    expect(diagramAspect('half')).toBeGreaterThan(1.05);
  });

  it('metres on futsal: 25 m across the default court, Ruutu by its own size', () => {
    expect(areaWidthMetres({ area: 'full', court: 'futsal' })).toBe(25);
    expect(areaWidthMetres({ area: 'half', court: 'futsal' })).toBe(25);
    expect(areaWidthMetres({ area: 'grid', gridSize: { w: 15, h: 15 }, court: 'futsal' })).toBe(15);
    const [mx, my] = metresPerPx({ area: 'full', court: 'futsal' }, 200, 400);
    // 25 m across and 38 m along the drawn lines (inside the line margin).
    expect(mx).toBeCloseTo(25 / (200 - 2 * TRAINING_LINE_MARGIN), 5);
    expect(my).toBeCloseTo(38 / (400 - 2 * TRAINING_LINE_MARGIN), 5);
  });

  /** @edge-case a futsal drawing stored with a quarter or an eighth (futsal never offers them) reads as its half court. */
  it('a futsal quarter or eighth is shown as the half court; normalize keeps the court', () => {
    expect(areaOf({ area: 'quarter', court: 'futsal' })).toBe('half');
    expect(areaOf({ area: 'eighth', court: 'futsal' })).toBe('half');
    expect(areaOf({ area: 'quarter' })).toBe('quarter');
    const d = normalizeDrillDiagram({ ...emptyDiagram('eighth'), court: 'futsal' })!;
    expect(d).toMatchObject({ area: 'half', court: 'futsal' });
    expect(normalizeDrillDiagram({ ...emptyDiagram('half'), court: 'hockey' })).not.toHaveProperty('court');
  });

  it('withCourt: onto futsal the area maps and goals become 3 x 2 m; back to football the court goes', () => {
    const soccer: DrillDiagram = { ...emptyDiagram('quarter'), objects: [{ type: 'goal', x: 34, y: 0, goalSize: 'full' }] };
    const onFutsal = withCourt(soccer, 'futsal');
    expect(onFutsal).toMatchObject({ area: 'half', court: 'futsal' });
    expect(onFutsal.objects[0].goalSize).toBe('small');
    const back = withCourt(onFutsal, 'soccer');
    expect(back).not.toHaveProperty('court');
    expect(withCourt(soccer, 'soccer')).toBe(soccer);
  });

  it('a goal on futsal is drawn 3 m wide to scale; a new goal there is the small one', () => {
    const spec = { area: 'full' as const, court: 'futsal' as const };
    const full = goalShapeOf({ type: 'goal', goalSize: 'full' }, spec);
    const small = goalShapeOf({ type: 'goal', goalSize: 'small' }, spec);
    expect(full.width).toBeCloseTo(small.width, 5);
    expect(newGoalSize('futsal')).toBe('small');
    expect(newGoalSize('soccer')).toBe('8v8');
    const r = placeItem(futsal('half'), 'goal', [34, 0]);
    expect(r.ok && r.diagram.objects[0].goalSize).toBe('small');
  });

  it('a new bench is about 3 m long, rotatable and stretchable like the gate', () => {
    const r = placeItem(futsal('half'), 'bench', [34, 50]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const bench = r.diagram.objects[0];
    expect(bench.type).toBe('bench');
    // 3 m of the 25 m (default) court = 8.16 units.
    expect(bench.w).toBeCloseTo(8.2, 1);
    expect(isStretchObject('bench')).toBe(true);
    expect(isStretchObject('gate')).toBe(true);
    expect(isStretchObject('cone')).toBe(false);
    // On a football half (68 m across) 3 m is 3 units.
    const onPitch = placeItem(emptyDiagram('half'), 'bench', [34, 50]);
    expect(onPitch.ok && onPitch.diagram.objects[0].w).toBeCloseTo(3, 1);
    // The length survives a save.
    expect(normalizeDrillDiagram(r.diagram)!.objects[0].w).toBeCloseTo(8.2, 1);
  });

  it('the editor\'s sport change moves the whole drawing to the court and lets go of its undo steps', () => {
    let s = initialEditorState(emptyDiagram('eighth'));
    s = diagramEditorReducer(s, { type: 'area', area: 'quarter' });
    expect(s.past.length).toBeGreaterThan(0);
    s = diagramEditorReducer(s, { type: 'court', court: 'futsal' });
    expect(s.doc).toMatchObject({ area: 'half', court: 'futsal' });
    expect(s.past).toEqual([]);
    expect(diagramEditorReducer(s, { type: 'area', area: 'quarter' }).doc.area).not.toBe('quarter');
    // Clearing keeps the court.
    expect(diagramEditorReducer(s, { type: 'clear' }).doc.court).toBe('futsal');
  });

  /** @edge-case a "Laji" flip by mistake loses nothing: back again with nothing drawn, the drawing is as it was. */
  it('flipping the sport and straight back gives the drawing back whole (area, goal sizes)', () => {
    const soccer: DrillDiagram = { ...emptyDiagram('eighth'), objects: [{ type: 'goal', x: 34, y: 0, goalSize: 'full' }] };
    let s = initialEditorState(soccer);
    s = diagramEditorReducer(s, { type: 'court', court: 'futsal' });
    expect(s.doc).toMatchObject({ area: 'half', court: 'futsal' });
    expect(s.doc.objects[0].goalSize).toBe('small');
    s = diagramEditorReducer(s, { type: 'court', court: 'soccer' });
    expect(s.doc).toBe(soccer);
    expect(s.courtFlip).toBeUndefined();
    // And again: a fresh flip, remembered anew.
    s = diagramEditorReducer(s, { type: 'court', court: 'futsal' });
    expect(s.courtFlip?.before).toBe(soccer);
    expect(diagramEditorReducer(s, { type: 'court', court: 'soccer' }).doc).toBe(soccer);
    // Loading another drawing forgets the flip.
    expect(diagramEditorReducer(s, { type: 'reset', diagram: emptyDiagram('half') }).courtFlip).toBeUndefined();
    // Something drawn on futsal first: back to football keeps what is there (no older drawing comes back).
    let t = diagramEditorReducer(initialEditorState(soccer), { type: 'court', court: 'futsal' });
    t = diagramEditorReducer({ ...t, tool: 'cone' }, { type: 'tap', at: [20, 20], hit: null } as never);
    t = diagramEditorReducer(t, { type: 'court', court: 'soccer' });
    expect(t.doc).not.toBe(soccer);
    expect(t.doc).not.toHaveProperty('court');
    expect(t.doc.area).toBe('half');
  });
});

describe('the futsal court size (owner r20)', () => {
  const court = (extra: Partial<DrillDiagram> = {}): DrillDiagram => ({ ...emptyDiagram('full', 'futsal'), ...extra });

  it('absent is the default 25 x 38 m; a stored size is read whole, a bad one is the default', () => {
    expect(courtSizeOf(court())).toEqual(FUTSAL_COURT_DEFAULT);
    expect(courtSizeOf(court({ courtSize: { w: 20, h: 40 } }))).toEqual({ w: 20, h: 40 });
    // The small hall is the one width under the rules' 16 m.
    expect(courtSizeOf(court({ courtSize: { w: 15, h: 30 } }))).toEqual({ w: 15, h: 30 });
    expect(courtSizeOf(court({ courtSize: { w: 'x', h: 30 } as unknown as GridSize }))).toEqual(FUTSAL_COURT_DEFAULT);
    // Out of bounds clamps.
    expect(courtSizeOf(court({ courtSize: { w: 99, h: 10 } }))).toEqual({ w: 25, h: 25 });
  });

  it('withCourtSize: a ready size as it is, the coach\'s own within the rules, the key left out at the default', () => {
    const small = withCourtSize(court(), { w: 15, h: 30 });
    expect(small.courtSize).toEqual({ w: 15, h: 30 });
    // An own size under the rules' width clamps to 16 m; over the length to 42 m; whole metres.
    expect(withCourtSize(court(), { w: 15, h: 30.4 }).courtSize).toEqual({ w: 16, h: 30 });
    expect(withCourtSize(court(), { w: 22, h: 50 }).courtSize).toEqual({ w: 22, h: 42 });
    expect(withCourtSize(small, FUTSAL_COURT_DEFAULT)).not.toHaveProperty('courtSize');
    const d = court();
    expect(withCourtSize(d, FUTSAL_COURT_DEFAULT)).toBe(d);
    expect(withCourtSize(d, { w: Number.NaN, h: 30 })).toBe(d);
    for (const p of FUTSAL_COURT_PRESETS) expect(courtSizeOf(withCourtSize(d, p))).toEqual(p);
  });

  it('the board, the metres and the half court follow the size', () => {
    const spec = { area: 'full' as const, court: 'futsal' as const, courtSize: { w: 20, h: 40 } };
    expect(diagramAspect(spec)).toBeCloseTo(0.5, 5);
    expect(areaWidthMetres(spec)).toBe(20);
    expect(diagramAspect({ ...spec, area: 'half' })).toBeCloseTo(1, 5);
    const [mx, my] = metresPerPx(spec, 200, 400);
    expect(mx).toBeCloseTo(20 / (200 - 2 * TRAINING_LINE_MARGIN), 5);
    expect(my).toBeCloseTo(40 / (400 - 2 * TRAINING_LINE_MARGIN), 5);
    // A soccer drawing ignores a stray size.
    expect(diagramAspect({ area: 'full', courtSize: { w: 20, h: 40 } })).toBe(diagramAspect('full'));
  });

  it('normalize keeps a size only on futsal and not at the default; back on football it goes', () => {
    expect(normalizeDrillDiagram(court({ courtSize: { w: 20, h: 40 } }))).toMatchObject({ courtSize: { w: 20, h: 40 } });
    expect(normalizeDrillDiagram(court({ courtSize: { w: 25, h: 38 } }))).not.toHaveProperty('courtSize');
    expect(normalizeDrillDiagram({ ...emptyDiagram('full'), courtSize: { w: 20, h: 40 } })).not.toHaveProperty('courtSize');
    expect(withCourt(court({ courtSize: { w: 20, h: 40 } }), 'soccer')).not.toHaveProperty('courtSize');
  });

  /** @edge-case malformed sizes read as the default; a stored small-hall width (15) is kept, under it clamps. */
  it('normalize: a malformed size is dropped, 15 m wide is kept, out of range clamps', () => {
    for (const bad of [{ w: '20', h: 40 }, { w: Number.NaN, h: 40 }, { w: 20 }, 'big', null]) {
      expect(normalizeDrillDiagram({ ...court(), courtSize: bad as unknown as GridSize })).not.toHaveProperty('courtSize');
    }
    expect(normalizeDrillDiagram(court({ courtSize: { w: 15, h: 33 } }))).toMatchObject({ courtSize: { w: 15, h: 33 } });
    // A stored width clamps to the stored floor, 15 m (the small hall: FUTSAL_COURT_STORED_W_MIN), not
    // to the 16 m minimum of a coach's own size (withCourtSize): a saved small hall must read back.
    expect(normalizeDrillDiagram(court({ courtSize: { w: 9, h: 50 } }))).toMatchObject({ courtSize: { w: 15, h: 42 } });
  });

  it('the editor sets it in one undo step; clearing the drawing keeps the hall\'s size', () => {
    const start = initialEditorState(court({ players: [{ id: 'p1', x: 10, y: 10, side: 'A' }] }), 'futsal');
    const sized = diagramEditorReducer(start, { type: 'courtSize', size: { w: 20, h: 40 } });
    expect(sized.diagram.courtSize).toEqual({ w: 20, h: 40 });
    expect(sized.diagram.players[0]).toMatchObject({ x: 10, y: 10 });
    expect(sized.past).toHaveLength(start.past.length + 1);
    expect(diagramEditorReducer(sized, { type: 'courtSize', size: { w: 20, h: 40 } })).toBe(sized);
    const cleared = diagramEditorReducer(sized, { type: 'clear' });
    expect(cleared.diagram.players).toHaveLength(0);
    expect(cleared.diagram.courtSize).toEqual({ w: 20, h: 40 });
    expect(diagramEditorReducer(sized, { type: 'undo' }).diagram).not.toHaveProperty('courtSize');
  });
});

/** Owner 2026-12-30: an arrow's end on a player or the ball is attached to it, and goes along when it moves. */
describe('arrow ends on players and the ball', () => {
  const P = (index: number) => ({ list: 'players' as const, index });
  const O = (index: number) => ({ list: 'objects' as const, index });
  const A = (index: number) => ({ list: 'arrows' as const, index });
  /** A pass from A (20, 30) to B (40, 60), a loose run beside them, and a ball. */
  const two = (over: Partial<DrillDiagram> = {}): DrillDiagram => ({
    ...emptyDiagram('grid'),
    players: [
      { id: 'a', x: 20, y: 30, side: 'A' },
      { id: 'b', x: 40, y: 60, side: 'A' },
    ],
    objects: [{ id: 'ball', type: 'ball', x: 55, y: 20 }],
    arrows: [{ kind: 'pass', from: [20, 30], to: [40, 60] }],
    ...over,
  });
  const start = (d: DrillDiagram, snapMode: 'off' | 'guides' | 'grid' = 'off') => run(initialEditorState(d), { type: 'snapMode', mode: snapMode });
  const dragged = (d: DrillDiagram, hit: ReturnType<typeof P> | ReturnType<typeof O>, dx: number, dy: number) =>
    run(start(d), { type: 'dragStart', hit }, { type: 'dragMove', dx, dy }, { type: 'dragEnd' });

  /** @critical */
  it('moving a player takes the end on it along, and only that end; one undo brings both back', () => {
    const d = two();
    const a = dragged(d, P(0), 5, -10);
    expect(a.diagram.players[0]).toMatchObject({ x: 25, y: 20 });
    expect(a.diagram.arrows[0]).toEqual({ kind: 'pass', from: [25, 20], to: [40, 60] });
    expect(a.past).toHaveLength(1);
    expect(run(a, { type: 'undo' }).diagram).toEqual(d);
    expect(dragged(d, P(1), 3, 3).diagram.arrows[0]).toMatchObject({ from: [20, 30], to: [43, 63] });
  });

  it('the ball takes its arrows too; a cone does not', () => {
    const d = two({
      objects: [
        { id: 'ball', type: 'ball', x: 55, y: 20 },
        { id: 'c', type: 'cone', x: 10, y: 80 },
      ],
      arrows: [{ kind: 'pass', from: [55, 20], to: [10, 80] }],
    });
    expect(dragged(d, O(0), -5, 5).diagram.arrows[0]).toMatchObject({ from: [50, 25], to: [10, 80] });
    expect(dragged(d, O(1), 5, 5).diagram.arrows[0]).toEqual(d.arrows[0]);
  });

  it('a cancelled drag brings everything back', () => {
    const d = two();
    const s = run(start(d), { type: 'dragStart', hit: P(0) }, { type: 'dragMove', dx: 5, dy: 5 }, { type: 'dragCancel' });
    expect(s.diagram).toEqual(d);
    expect(s.past).toHaveLength(0);
  });

  it('both ends moved alike: the route goes along; one end moved: the route stays; the bend is kept', () => {
    const d = two({ arrows: [{ kind: 'run', from: [20, 30], to: [40, 60], via: [[35, 40]] }, { kind: 'pass', from: [20, 30], to: [40, 60], bend: 0.3 }] });
    const both = run(start(d), { type: 'select', refs: [P(0), P(1)] }, { type: 'dragStart', hit: P(0) }, { type: 'dragMove', dx: 4, dy: 2 }, { type: 'dragEnd' });
    expect(both.diagram.arrows).toEqual([
      { kind: 'run', from: [24, 32], to: [44, 62], via: [[39, 42]] },
      { kind: 'pass', from: [24, 32], to: [44, 62], bend: 0.3 },
    ]);
    const one = dragged(d, P(0), 4, 2);
    expect(one.diagram.arrows[0]).toMatchObject({ from: [24, 32], to: [40, 60], via: [[35, 40]] });
    expect(one.diagram.arrows[1].bend).toBe(0.3);
  });

  it('a selected arrow moves as a whole, once', () => {
    const s = run(start(two()), { type: 'select', refs: [P(0), A(0)] }, { type: 'dragStart', hit: P(0) }, { type: 'dragMove', dx: 4, dy: 2 }, { type: 'dragEnd' });
    expect(s.diagram.arrows[0]).toMatchObject({ from: [24, 32], to: [44, 62] });
  });

  it('follows in the grid and with the guides, at the edge, by arrow keys and when lined up', () => {
    const at = (d: DrillDiagram) => [d.players[0].x, d.players[0].y];
    for (const mode of ['grid', 'guides'] as const) {
      const s = run(start(two(), mode), { type: 'dragStart', hit: P(0), align: { landmarks: { xs: [34], ys: [] }, tol: [2, 2] } }, { type: 'dragMove', dx: 13, dy: 7.3 }, { type: 'dragEnd' });
      expect(at(s.diagram)).not.toEqual([33, 37.3]);
      expect(s.diagram.arrows[0].from).toEqual(at(s.diagram));
    }
    const edge = dragged(two(), P(0), -50, 0).diagram;
    expect(edge.arrows[0].from).toEqual([0, 30]);
    const keys = run(start(two()), { type: 'select', refs: [P(0)] }, { type: 'nudge', dx: 1, dy: 0.7 }, { type: 'nudge', dx: 1, dy: 0.7 });
    expect(keys.diagram.arrows[0].from).toEqual(at(keys.diagram));
    expect(run(keys, { type: 'undo' }).diagram).toEqual(two());
    const row = run(start(two()), { type: 'select', refs: [P(0), P(1), A(0)] }, { type: 'align', how: 'row' });
    expect(row.diagram.players[0].y).toBe(row.diagram.players[1].y);
    expect(row.diagram.arrows[0].from).toEqual(at(row.diagram));
    expect(row.diagram.arrows[0].to).toEqual([row.diagram.players[1].x, row.diagram.players[1].y]);
  });

  it('a loose end is never picked up on the way, by a drag or by arrow keys', () => {
    const loose: DrillDiagram['arrows'] = [{ kind: 'run', from: [28, 30], to: [36, 30] }];
    const s = run(start(two({ arrows: loose })), { type: 'dragStart', hit: P(0) }, { type: 'dragMove', dx: 8, dy: 0 }, { type: 'dragMove', dx: 16, dy: 0 }, { type: 'dragMove', dx: 25, dy: 0 }, { type: 'dragEnd' });
    expect(s.diagram.arrows).toEqual(loose);
    const step = { type: 'nudge', dx: 4, dy: 0 } as const;
    expect(run(start(two({ arrows: loose })), { type: 'select', refs: [P(0)] }, step, step, step, step).diagram.arrows).toEqual(loose);
  });

  /** The ready-made drills' arrows start and end beside the discs, not on the middle. @critical */
  it('an end touching the disc follows by the same amount (its offset kept); on the middle allows one rounding step; further off is loose', () => {
    const near = (x: number) => dragged(two({ arrows: [{ kind: 'pass', from: [x, 30.1], to: [40, 80] }] }), P(0), 5, 0).diagram.arrows[0].from;
    expect(near(20.1)).toEqual([25, 30]);
    expect(near(20.2)).toEqual([25.2, 30.1]);
    // The grid's disc radius is 68 * 0.0402 = 2.73 units; the reach is 1.8 of them (4.92).
    expect(near(24.9)).toEqual([29.9, 30.1]);
    expect(near(25)).toEqual([25, 30.1]);
  });

  it('touching two players: the nearest one\'s; on a middle beats touching', () => {
    const players = (bx: number): DrillDiagram['players'] => [
      { id: 'a', x: 20, y: 30, side: 'A' },
      { id: 'b', x: bx, y: 30, side: 'A' },
    ];
    const d = two({ players: players(26), arrows: [{ kind: 'run', from: [22, 30], to: [20, 80] }] });
    expect(dragged(d, P(1), 5, 0).diagram.arrows).toEqual(d.arrows);
    expect(dragged(d, P(0), 0, -5).diagram.arrows[0].from).toEqual([22, 25]);
    // On the ball's middle, beside a player: the ball's, so it goes where the ball goes.
    const onBall = two({ objects: [{ id: 'ball', type: 'ball', x: 23, y: 30 }], arrows: [{ kind: 'pass', from: [23, 30], to: [20, 80] }] });
    expect(dragged(onBall, P(0), 0, -5).diagram.arrows[0].from).toEqual([23, 25]);
    expect(dragged(onBall, O(0), 5, 0).diagram.arrows[0].from).toEqual([28, 30]);
  });

  it('a dribble drawn from the ball at a player\'s feet is the player\'s; one from a lone ball is the ball\'s', () => {
    // The start is out of the player's own reach (6 units off) but on the ball at their feet.
    const feet = two({ objects: [{ id: 'ball', type: 'ball', x: 24.5, y: 30 }], arrows: [{ kind: 'drib', from: [26, 30], to: [20, 90] }] });
    const s = dragged(feet, P(0), 0, -5).diagram;
    expect(s.arrows[0]).toMatchObject({ from: [26, 25], to: [20, 90] });
    expect(s.objects[0]).toMatchObject({ x: 24.5, y: 25 });
    expect(dragged(feet, O(0), 5, 0).diagram.arrows).toEqual(feet.arrows);
    const lone = two({ arrows: [{ kind: 'drib', from: [56.5, 20], to: [20, 90] }] });
    expect(dragged(lone, O(0), -5, 0).diagram.arrows[0].from).toEqual([51.5, 20]);
  });

  /** @critical */
  it('the starter drills: every one has arrows that follow, and each end follows a player it is drawn beside', () => {
    let ends = 0;
    let linked = 0;
    for (const drill of getStarterDrills('fi')) {
      if (!drill.diagram) continue;
      const d = diagramAtFrame(drill.diagram, 0);
      ends += d.arrows.length * 2;
      const links = arrowEndLinks(d, [...d.players.map((_, i) => P(i)), ...d.objects.map((_, i) => O(i))]);
      linked += links.length;
      if (d.arrows.length) expect(links.length).toBeGreaterThan(0);
      const [l] = links;
      if (!l || l.list !== 'players') continue;
      const p = d.players[l.index];
      const before = d.arrows[l.arrow][l.end];
      const after = dragged(d, P(l.index), p.x > 34 ? -3 : 3, 0).diagram;
      const q = after.arrows[l.arrow][l.end];
      expect([q[0] - after.players[l.index].x, q[1] - after.players[l.index].y].map((n) => n.toFixed(1))).toEqual([before[0] - p.x, before[1] - p.y].map((n) => n.toFixed(1)));
    }
    expect(linked / ends).toBeGreaterThan(0.6);
  });

  it('on one spot: the player before the ball, and the player on top of two', () => {
    const d = two({
      players: [
        { id: 'a', x: 20, y: 30, side: 'A' },
        { id: 'b', x: 20, y: 30, side: 'B' },
      ],
      objects: [{ id: 'ball', type: 'ball', x: 20, y: 30 }],
    });
    expect(dragged(d, O(0), 5, 0).diagram.arrows[0]).toEqual(d.arrows[0]);
    expect(dragged(d, P(0), 5, 0).diagram.arrows[0]).toEqual(d.arrows[0]);
    expect(dragged(d, P(1), 5, 0).diagram.arrows[0].from).toEqual([25, 30]);
  });

  it('a player dropped exactly on the one at the other end: the arrow stays rather than vanish', () => {
    expect(dragged(two(), P(0), 20, 30).diagram.arrows[0]).toEqual(two().arrows[0]);
  });

  it('locks: a locked arrow follows its player; a locked player stays, with its end', () => {
    expect(dragged(two({ arrows: [{ ...two().arrows[0], locked: true }] }), P(0), 5, 0).diagram.arrows[0]).toMatchObject({ from: [25, 30], locked: true });
    const d = two();
    d.players[0].locked = true;
    const s = run(start(d), { type: 'select', refs: [P(0), P(1)] }, { type: 'dragStart', hit: P(1) }, { type: 'dragMove', dx: 5, dy: 0 }, { type: 'dragEnd' });
    expect(s.diagram.arrows[0]).toMatchObject({ from: [20, 30], to: [45, 60] });
  });

  it('a handle over a player or the ball puts the end on its middle, past the grid; further off it is loose', () => {
    const s = run(start(two(), 'grid'), { type: 'select', refs: [A(0)] }, { type: 'dragStart' }, { type: 'dragHandle', handle: 'to', at: [54, 21], snap: [55, 20] });
    expect(s.diagram.arrows[0].to).toEqual([55, 20]);
    const off = run(s, { type: 'dragHandle', handle: 'to', at: [51, 33] }, { type: 'dragEnd' });
    expect(off.diagram.arrows[0].to).toEqual(snapToGrid([51, 33], off.diagram));
    expect(run(off, { type: 'undo' }).diagram).toEqual(two());
  });

  it('arrowSnapTarget: the nearest player or ball in reach, a player before a ball on its spot, never the one ruled out', () => {
    const d = two({ objects: [{ id: 'ball', type: 'ball', x: 40, y: 60 }, { id: 'c', type: 'cone', x: 5, y: 5 }, { id: 'o', type: 'ball', x: 23, y: 30 }] });
    const near = (at: [number, number], not?: [number, number]) => arrowSnapTarget(d, at, 680, 1000, 22, not);
    expect(near([21, 30])).toEqual([20, 30]);
    expect(near([22.4, 30])).toEqual([23, 30]);
    expect(near([5, 5])).toBeNull();
    expect(near([40, 63])).toBeNull();
    expect(near([40, 61], [40, 60])).toBeNull();
  });

  /** Owner 2027-01-01: the ball comes along with the player who has it - the nearest one at whose feet it lies. */
  describe('the ball at a player\'s feet', () => {
    const ballAt = (x: number, y: number, over: Partial<DrillDiagram> = {}) => two({ objects: [{ id: 'ball', type: 'ball', x, y }], ...over });
    const at = (d: DrillDiagram) => [d.objects[0].x, d.objects[0].y];

    /** @critical */
    it('comes along with the player and their pass; one undo brings all back', () => {
      const d = ballAt(23.2, 31);
      const s = dragged(d, P(0), 5, -10);
      expect(s.diagram.players[0]).toMatchObject({ x: 25, y: 20 });
      expect(at(s.diagram)).toEqual([28.2, 21]);
      expect(s.diagram.arrows[0]).toMatchObject({ from: [25, 20], to: [40, 60] });
      expect(s.past).toHaveLength(1);
      expect(run(s, { type: 'undo' }).diagram).toEqual(d);
      expect(run(start(d), { type: 'dragStart', hit: P(0) }, { type: 'dragMove', dx: 5, dy: 5 }, { type: 'dragCancel' }).diagram).toEqual(d);
    });

    it('moves alone when it is the one dragged, and is then left where it was put', () => {
      const d = ballAt(23.2, 31);
      const s = dragged(d, O(0), 10, 10);
      expect(at(s.diagram)).toEqual([33.2, 41]);
      expect(s.diagram.players).toEqual(d.players);
      expect(s.diagram.arrows).toEqual(d.arrows);
      const later = run(s, { type: 'dragStart', hit: P(0) }, { type: 'dragMove', dx: 5, dy: 0 }, { type: 'dragEnd' });
      expect(at(later.diagram)).toEqual([33.2, 41]);
    });

    it('among several players it is the nearest one\'s only, and the top one\'s when as near', () => {
      const between = (bx: number) =>
        ballAt(23, 30, {
          players: [
            { id: 'a', x: 20, y: 30, side: 'A' },
            { id: 'b', x: bx, y: 30, side: 'B' },
          ],
        });
      expect(at(dragged(between(27), P(1), 5, 5).diagram)).toEqual([23, 30]);
      expect(at(dragged(between(27), P(0), 0, 5).diagram)).toEqual([23, 35]);
      expect(at(dragged(between(26), P(0), 0, 5).diagram)).toEqual([23, 30]);
      expect(at(dragged(between(26), P(1), 0, 5).diagram)).toEqual([23, 35]);
    });

    it('a ball passed on the way is never picked up, by a drag or by arrow keys', () => {
      const d = ballAt(30, 30);
      const s = run(start(d), { type: 'dragStart', hit: P(0) }, { type: 'dragMove', dx: 8, dy: 0 }, { type: 'dragMove', dx: 20, dy: 0 }, { type: 'dragEnd' });
      expect(at(s.diagram)).toEqual([30, 30]);
      const step = { type: 'nudge', dx: 4, dy: 0 } as const;
      expect(at(run(start(d), { type: 'select', refs: [P(0)] }, step, step, step, step).diagram)).toEqual([30, 30]);
    });

    it('arrow keys and lining up take it along, as one undo step', () => {
      const d = ballAt(23.2, 31);
      const step = { type: 'nudge', dx: 1, dy: 0 } as const;
      const keys = run(start(d), { type: 'select', refs: [P(0)] }, step, step, step);
      expect(at(keys.diagram)).toEqual([26.2, 31]);
      expect(run(keys, { type: 'undo' }).diagram).toEqual(d);
      const row = run(start(d), { type: 'select', refs: [P(0), P(1)] }, { type: 'align', how: 'row' });
      const a = row.diagram.players[0];
      expect(a.y).not.toBe(30);
      expect(at(row.diagram)[1] - a.y).toBeCloseTo(1, 5);
      expect(run(row, { type: 'undo' }).diagram).toEqual(d);
    });

    it('stays when locked, when out of reach, and when wholly under the disc (so that it is found)', () => {
      const locked = ballAt(23.2, 31);
      locked.objects[0].locked = true;
      expect(at(dragged(locked, P(0), 5, 5).diagram)).toEqual([23.2, 31]);
      expect(at(dragged(ballAt(25.5, 30), P(0), 5, 5).diagram)).toEqual([25.5, 30]);
      expect(at(dragged(ballAt(20, 30), P(0), 5, 5).diagram)).toEqual([20, 30]);
      const cone = two({ objects: [{ id: 'c', type: 'cone', x: 23.2, y: 31 }] });
      expect(at(dragged(cone, P(0), 5, 5).diagram)).toEqual([23.2, 31]);
    });

    it('selected with its player it moves once; at the edge the player still reaches it and the ball stays on the board', () => {
      const d = ballAt(17, 30);
      const s = run(start(d), { type: 'select', refs: [P(0), O(0)] }, { type: 'dragStart', hit: P(0) }, { type: 'dragMove', dx: 4, dy: 2 }, { type: 'dragEnd' });
      expect(at(s.diagram)).toEqual([21, 32]);
      const edge = dragged(d, P(0), -50, 0).diagram;
      expect(edge.players[0].x).toBe(0);
      expect(at(edge)).toEqual([0, 30]);
    });

    it('is no guide line for its own player', () => {
      const d = ballAt(23.2, 31, { arrows: [] });
      const s = run(start(d, 'guides'), { type: 'dragStart', hit: P(0), align: { landmarks: { xs: [], ys: [] }, tol: [2, 2] } }, { type: 'dragMove', dx: 3, dy: 0 }, { type: 'dragEnd' });
      expect(s.diagram.players[0].x).toBe(23);
      expect(at(s.diagram)).toEqual([26.2, 31]);
    });

    it('a pass that carries the ball to the next phase starts where its player now stands', () => {
      const d = ballAt(23.2, 31, {
        arrows: [{ kind: 'pass', from: [20, 30], to: [40, 60], bend: 0.3 }],
        phases: [{ at: { a: { x: 20, y: 30 }, b: { x: 40, y: 60 }, ball: { x: 38, y: 58 } }, arrows: [] }],
      });
      const s = dragged(d, P(0), -6, 4).doc;
      expect(s.arrows[0]).toMatchObject({ from: [14, 34], to: [40, 60] });
      expect([s.objects[0].x, s.objects[0].y]).toEqual([17.2, 35]);
      expect(s.phases?.[0].at.ball).toMatchObject({ x: 38, y: 58 });
    });
  });

  it('copying and deleting a player leave the arrows as they are', () => {
    const s = run(start(two()), { type: 'select', refs: [P(0)] });
    expect(run(s, { type: 'duplicate' }).diagram.arrows).toEqual(two().arrows);
    expect(run(s, { type: 'deleteSelected' }).diagram.arrows).toEqual(two().arrows);
  });

  describe('phases', () => {
    /** A runs (a curve) to B's spot, B runs on from there; phase 2 has them there, with A's pass to B. */
    const phased = (): DrillDiagram =>
      two({
        arrows: [
          { kind: 'run', from: [20, 30], to: [40, 60], bend: 0.4 },
          { kind: 'run', from: [40, 60], to: [60, 90] },
        ],
        phases: [
          { at: { a: { x: 40, y: 60 }, b: { x: 60, y: 90 }, ball: { x: 55, y: 20 } }, arrows: [{ kind: 'pass', from: [40, 60], to: [60, 90] }] },
        ],
      });
    /** How far off the straight line the first player is halfway (a followed curve bows out). */
    const bow = (d: DrillDiagram) => {
      const from = d.players[0];
      const to = diagramAtFrame(d, 1).players[0];
      const p = tweenFrames(d, 0, 1, 0.4).diagram.players[0];
      const k = evenK(d);
      const [ux, uy, vx, vy] = [to.x - from.x, (to.y - from.y) * k, p.x - from.x, (p.y - from.y) * k];
      return Math.abs(ux * vy - uy * vx) / Math.hypot(ux, uy);
    };

    it('only the shown phase\'s arrows go along', () => {
      const s = run(start(phased()), { type: 'frame', index: 1 }, { type: 'dragStart', hit: P(0) }, { type: 'dragMove', dx: 10, dy: 0 }, { type: 'dragEnd' });
      expect(s.doc.phases?.[0].arrows[0]).toMatchObject({ from: [50, 60], to: [60, 90] });
      expect(s.doc.arrows).toEqual(phased().arrows);
    });

    it('the runner moved in phase 1: the run starts on them, so they still run its curve', () => {
      const d = dragged(phased(), P(0), -10, 10).doc;
      expect(d.arrows[0]).toMatchObject({ from: [10, 40], to: [40, 60] });
      expect(bow(d)).toBeGreaterThan(1);
    });

    /** @critical */
    it('the player standing where someone runs to moved in phase 1: that run still ends where the runner goes', () => {
      expect(bow(phased())).toBeGreaterThan(1);
      const d = dragged(phased(), P(1), 15, 0).doc;
      expect(d.arrows[0].to).toEqual([40, 60]);
      expect(d.arrows[1].from).toEqual([55, 60]);
      expect(bow(d)).toBeCloseTo(bow(phased()), 5);
    });
  });
});
