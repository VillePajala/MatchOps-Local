import { boxToBoard, fitBoard, shouldTurnBoard, turnedNudge } from '../DiagramFullscreen';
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
  snapToGrid,
  translateItems,
  zoneCorner,
  addArrow,
  clampPoint,
  countDiagram,
  diagramAspect,
  diagramEditorReducer,
  emptyDiagram,
  hitTest,
  initialEditorState,
  isDiagramEmpty,
  moveItem,
  placeItem,
  removeItem,
  snapToPlayer,
  toDiagramPoint,
  type DiagramEditorState,
  PHASE_TWEEN_MS,
  addFrame,
  diagramAtFrame,
  foldFrame,
  frameCount,
  hasPhases,
  moveFrame,
  removeFrame,
  tweenFrames,
  withObjectIds,
} from '../diagram';
import { TRAINING_LIMITS, normalizeDrillDiagram, type DrillDiagram } from '../types';

/** A 68 x 100 px board: one pixel = one diagram unit, so distances read easily. */
const W = 68;
const H = 100;

const tap = (state: DiagramEditorState, x: number, y: number) => {
  const at = toDiagramPoint(x, y, W, H);
  return diagramEditorReducer(state, {
    type: 'tap',
    at,
    hit: state.tool === 'select' ? hitTest(state.diagram, at, W, H, 5) : null,
    snap: ['pass', 'run', 'drib'].includes(state.tool) ? snapToPlayer(state.diagram, at, W, H, 5) : undefined,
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

  it('two taps on the same spot make no zero-length arrow', () => {
    let s = initialEditorState(null);
    s = diagramEditorReducer(s, { type: 'tool', tool: 'pass' });
    s = tap(s, 20, 20);
    s = tap(s, 20, 20);
    expect(s.diagram.arrows).toHaveLength(0);
    expect(s.arrowStart).toEqual([20, 20]);
  });

  it('select: tap an item, tap a spot to move it; tap it again to let go', () => {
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
    s = tap(s, 40, 70);
    expect(s.diagram.players[0]).toMatchObject({ x: 40, y: 70 });
    // It stays selected, so it can be moved again or turned.
    expect(s.selected).toEqual([{ list: 'players', index: 0 }]);
    s = diagramEditorReducer(s, { type: 'undo' });
    expect(s.diagram.players[0]).toMatchObject({ x: 10, y: 10 });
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
    expect(handlesFor(d, { list: 'zones', index: 0 }, 68, 100, 10).map((h) => h.kind)).toEqual(['resize', 'rotate']);
    expect(handlesFor(d, { list: 'zones', index: 1 }, 68, 100, 10).map((h) => h.kind)).toEqual(['from', 'to']);
    const arrow = handlesFor(d, { list: 'arrows', index: 0 }, 68, 100, 10);
    expect(arrow.map((h) => h.kind)).toEqual(['from', 'to', 'bend']);
    expect(hitHandle(arrow, [20, 10], 5)?.kind).toBe('bend');
    expect(handlesFor(d, { list: 'players', index: 0 }, 68, 100, 10)).toEqual([]);
    // The rotate handle sits above the box (y down on screen).
    const rotate = handlesFor(d, { list: 'zones', index: 0 }, 68, 100, 10)[1];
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
 * #23 (owner 2026-12-06): the full screen board takes the largest size between
 * the bar and the tools; its display turns 90 degrees where the area's long side
 * then lies along the screen's. The stored drawing never changes.
 */
describe('full screen board sizing (fitBoard)', () => {
  const HALF = diagramAspect('half'); // 1.36: wider than long
  const FULL = diagramAspect('full'); // 0.68: longer than wide
  const GRID = diagramAspect('grid'); // 1
  // 360 x 740 portrait: 348 across, 610 between the bar and the tool row.
  const portrait = { w: 348, h: 610 };
  // 740 x 360 landscape: 524 beside the tool column, 298 under the bar.
  const landscape = { w: 524, h: 298 };

  it('portrait, half pitch: turned, using the height (upright it was 348 x 256, about a third of the screen)', () => {
    const fit = fitBoard(portrait, HALF, 300, { landscape: false });
    expect(fit.turned).toBe(true);
    expect(fit.width).toBe(473); // the board's own width runs down the screen
    expect(fit.height).toBe(348);
    expect({ w: fit.boxW, h: fit.boxH }).toEqual({ w: fit.height, h: fit.width });
    expect(fit.boxW).toBeLessThanOrEqual(portrait.w);
    expect(fit.boxH).toBeLessThanOrEqual(portrait.h);
    expect(fit.boxW * fit.boxH).toBeGreaterThan(348 * 256 * 1.8);
  });

  it('portrait, full pitch: upright, filling the width', () => {
    const fit = fitBoard(portrait, FULL, 300, { landscape: false });
    expect(fit).toMatchObject({ turned: false, width: 348, boxW: 348 });
    expect(fit.boxH).toBeLessThanOrEqual(portrait.h);
  });

  it('landscape, full pitch: turned, filling the height', () => {
    const fit = fitBoard(landscape, FULL, 300, { landscape: true });
    expect(fit.turned).toBe(true);
    expect(fit.width).toBe(298);
    expect(fit.boxH).toBe(298);
    expect(fit.boxW).toBe(438);
    expect(fit.boxW).toBeLessThanOrEqual(landscape.w);
  });

  it('landscape, half pitch: upright, filling the height', () => {
    const fit = fitBoard(landscape, HALF, 300, { landscape: true });
    expect(fit).toMatchObject({ turned: false, width: Math.floor(298 * HALF), boxH: 298 });
  });

  it('a square board never turns; no turning without the option or a measured slot', () => {
    expect(fitBoard(portrait, GRID, 300, { landscape: false })).toMatchObject({ turned: false, width: 348, height: 348 });
    expect(fitBoard(landscape, GRID, 300, { landscape: true })).toMatchObject({ turned: false, width: 298, height: 298 });
    expect(fitBoard(portrait, HALF, 300).turned).toBe(false);
    expect(fitBoard({ w: 0, h: 0 }, HALF, 300, { landscape: false })).toMatchObject({ turned: false, width: 300 });
    expect(shouldTurnBoard(1.02, false)).toBe(false);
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

  it('"+" adds a copy of the frame shown after it, without arrows; at most four frames', () => {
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
    let d = one.diagram;
    for (let i = 0; i < 2; i++) {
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
      s = diagramEditorReducer(s, { type: 'select', refs: [{ list: 'players', index: 0 }] });
      s = diagramEditorReducer(s, { type: 'tap', at: [60, 80], hit: null });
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
