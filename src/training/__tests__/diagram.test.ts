import {
  DIAGRAM_UNDO_MAX,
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
    expect(s.selected).toEqual({ list: 'players', index: 0 });
    s = tap(s, 11, 11);
    expect(s.selected).toBeNull();
    s = tap(s, 10, 10);
    s = tap(s, 40, 70);
    expect(s.diagram.players[0]).toMatchObject({ x: 40, y: 70 });
    expect(s.selected).toBeNull();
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
    const s = tap(initialEditorState(full), 30, 30);
    expect(s.full).toBe(true);
    expect(s.diagram).toBe(full);
    expect(diagramEditorReducer(s, { type: 'tool', tool: 'cone' }).full).toBe(false);
  });
});
