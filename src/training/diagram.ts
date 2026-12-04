/**
 * Drill diagram editing as pure functions (no React): what the select-and-place
 * editor (DrillDiagramEditor) does to a `DrillDiagram`, so it can be tested on
 * its own and reused by the session editor later.
 *
 * Coordinates are the Pelikirja convention (src/playbook/types.ts): x 0..68
 * across the drawn area, y 0..100 along it, whatever the area (full pitch,
 * half, grid). Plan: training-planner-plan.md, sections 4.1 and 5.
 *
 * Interaction (never drag): pick a tool, tap the board.
 * - A placing tool (player A / B, cone, small goal, ball) puts one item where
 *   the board is tapped and stays active, so six players are six taps.
 * - An arrow tool takes two taps: the start, then the end. A tap on a player
 *   snaps that end onto the player.
 * - The select tool: tap an item to select it, then tap where it goes, or
 *   delete it. Tapping the same item again lets go of it.
 */

import { PITCH_LENGTH, PITCH_WIDTH } from '@/playbook/types';
import {
  DRILL_DIAGRAM_VERSION,
  TRAINING_LIMITS,
  type DrillDiagram,
  type DrillDiagramArea,
  type DrillDiagramArrow,
  type DrillDiagramObject,
  type DrillDiagramPlayer,
} from './types';

export type DiagramPoint = [number, number];

export const DIAGRAM_TOOLS = [
  'select',
  'playerA',
  'playerB',
  'cone',
  'goal_small',
  'ball',
  'pass',
  'run',
  'drib',
] as const;
export type DiagramTool = (typeof DIAGRAM_TOOLS)[number];

export type ArrowTool = DrillDiagramArrow['kind'];
export const isArrowTool = (tool: DiagramTool): tool is ArrowTool =>
  tool === 'pass' || tool === 'run' || tool === 'drib';

/** A placed item, by list and index (indexes change on delete: drop a ref after any change). */
export type DiagramItemRef =
  | { list: 'players'; index: number }
  | { list: 'objects'; index: number }
  | { list: 'arrows'; index: number };

export const emptyDiagram = (area: DrillDiagramArea = 'half'): DrillDiagram => ({
  v: DRILL_DIAGRAM_VERSION,
  area,
  players: [],
  objects: [],
  arrows: [],
  zones: [],
});

export const isDiagramEmpty = (d: DrillDiagram | null | undefined): boolean =>
  !d || (d.players.length === 0 && d.objects.length === 0 && d.arrows.length === 0 && d.zones.length === 0);

/** Width : height of the drawn area, so discs stay round and a half pitch is wider than long. */
export function diagramAspect(area: DrillDiagramArea): number {
  switch (area) {
    case 'full':
      return PITCH_WIDTH / PITCH_LENGTH;
    case 'half':
      return PITCH_WIDTH / (PITCH_LENGTH / 2);
    case 'quarter':
    case 'grid':
      return 1;
  }
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** A point clamped onto the board and rounded to 0.1 (keeps stored JSON small). */
export function clampPoint([x, y]: DiagramPoint): DiagramPoint {
  return [round1(Math.min(PITCH_WIDTH, Math.max(0, x))), round1(Math.min(PITCH_LENGTH, Math.max(0, y)))];
}

/** Board pixels -> diagram coordinates. */
export function toDiagramPoint(px: number, py: number, width: number, height: number): DiagramPoint {
  if (width <= 0 || height <= 0) return [PITCH_WIDTH / 2, PITCH_LENGTH / 2];
  return clampPoint([(px / width) * PITCH_WIDTH, (py / height) * PITCH_LENGTH]);
}

function nextPlayerId(players: DrillDiagramPlayer[]): string {
  let n = players.length + 1;
  const taken = new Set(players.map((p) => p.id));
  while (taken.has(`p${n}`)) n += 1;
  return `p${n}`;
}

export type PlaceResult =
  | { ok: true; diagram: DrillDiagram }
  | { ok: false; reason: 'full' };

/** Puts one item of a placing tool at the point. Lists are capped (TRAINING_LIMITS.DIAGRAM_ITEMS_MAX). */
export function placeItem(diagram: DrillDiagram, tool: Exclude<DiagramTool, 'select' | ArrowTool>, at: DiagramPoint): PlaceResult {
  const [x, y] = clampPoint(at);
  const cap = TRAINING_LIMITS.DIAGRAM_ITEMS_MAX;
  if (tool === 'playerA' || tool === 'playerB') {
    if (diagram.players.length >= cap) return { ok: false, reason: 'full' };
    const player: DrillDiagramPlayer = { id: nextPlayerId(diagram.players), x, y, side: tool === 'playerA' ? 'A' : 'B' };
    return { ok: true, diagram: { ...diagram, players: [...diagram.players, player] } };
  }
  if (diagram.objects.length >= cap) return { ok: false, reason: 'full' };
  const object: DrillDiagramObject = { type: tool, x, y };
  return { ok: true, diagram: { ...diagram, objects: [...diagram.objects, object] } };
}

export function addArrow(diagram: DrillDiagram, kind: ArrowTool, from: DiagramPoint, to: DiagramPoint): PlaceResult {
  if (diagram.arrows.length >= TRAINING_LIMITS.DIAGRAM_ITEMS_MAX) return { ok: false, reason: 'full' };
  const arrow: DrillDiagramArrow = { kind, from: clampPoint(from), to: clampPoint(to) };
  return { ok: true, diagram: { ...diagram, arrows: [...diagram.arrows, arrow] } };
}

export function removeItem(diagram: DrillDiagram, ref: DiagramItemRef): DrillDiagram {
  switch (ref.list) {
    case 'players':
      return { ...diagram, players: diagram.players.filter((_, i) => i !== ref.index) };
    case 'objects':
      return { ...diagram, objects: diagram.objects.filter((_, i) => i !== ref.index) };
    case 'arrows':
      return { ...diagram, arrows: diagram.arrows.filter((_, i) => i !== ref.index) };
  }
}

/** Moves an item to the point. An arrow keeps its length and direction: its start goes to the point. */
export function moveItem(diagram: DrillDiagram, ref: DiagramItemRef, to: DiagramPoint): DrillDiagram {
  const [x, y] = clampPoint(to);
  switch (ref.list) {
    case 'players':
      return { ...diagram, players: diagram.players.map((p, i) => (i === ref.index ? { ...p, x, y } : p)) };
    case 'objects':
      return { ...diagram, objects: diagram.objects.map((o, i) => (i === ref.index ? { ...o, x, y } : o)) };
    case 'arrows':
      return {
        ...diagram,
        arrows: diagram.arrows.map((a, i) => {
          if (i !== ref.index) return a;
          const dx = a.to[0] - a.from[0];
          const dy = a.to[1] - a.from[1];
          return { ...a, from: [x, y], to: clampPoint([x + dx, y + dy]) };
        }),
      };
  }
}

/** Everything placed removed; the area stays. */
export const clearDiagram = (diagram: DrillDiagram): DrillDiagram => emptyDiagram(diagram.area);

export const setDiagramArea = (diagram: DrillDiagram, area: DrillDiagramArea): DrillDiagram => ({ ...diagram, area });

/** Distance from p to the segment a-b, all in pixels. */
function distToSegment(p: DiagramPoint, a: DiagramPoint, b: DiagramPoint): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/**
 * The item under a tap, measured in board pixels (so the tap target is the
 * same size whatever the area). Players and objects win over arrows; the last
 * drawn (topmost) wins among equals.
 */
export function hitTest(
  diagram: DrillDiagram,
  at: DiagramPoint,
  width: number,
  height: number,
  radiusPx: number,
): DiagramItemRef | null {
  const sx = width / PITCH_WIDTH;
  const sy = height / PITCH_LENGTH;
  const px = (p: DiagramPoint): DiagramPoint => [p[0] * sx, p[1] * sy];
  const tap = px(at);
  const nearest = (refs: { ref: DiagramItemRef; d: number }[]): DiagramItemRef | null => {
    let found: { ref: DiagramItemRef; d: number } | undefined;
    for (const c of refs) if (c.d <= radiusPx && (!found || c.d <= found.d)) found = c;
    return found?.ref ?? null;
  };
  const discs = nearest([
    ...diagram.objects.map((o, index) => ({ ref: { list: 'objects', index } as DiagramItemRef, d: dist(px([o.x, o.y]), tap) })),
    ...diagram.players.map((p, index) => ({ ref: { list: 'players', index } as DiagramItemRef, d: dist(px([p.x, p.y]), tap) })),
  ]);
  if (discs) return discs;
  return nearest(
    diagram.arrows.map((a, index) => ({ ref: { list: 'arrows', index } as DiagramItemRef, d: distToSegment(tap, px(a.from), px(a.to)) })),
  );
}

const dist = (a: DiagramPoint, b: DiagramPoint): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** The position of a player near the tap (an arrow end snaps onto it), else the tap itself. */
export function snapToPlayer(
  diagram: DrillDiagram,
  at: DiagramPoint,
  width: number,
  height: number,
  radiusPx: number,
): DiagramPoint {
  const ref = hitTest({ ...diagram, objects: [], arrows: [] }, at, width, height, radiusPx);
  if (ref?.list !== 'players') return at;
  const p = diagram.players[ref.index];
  return [p.x, p.y];
}

export const sameRef = (a: DiagramItemRef | null, b: DiagramItemRef | null): boolean =>
  !!a && !!b && a.list === b.list && a.index === b.index;

export interface DiagramCounts {
  playersA: number;
  playersB: number;
  cones: number;
  goals: number;
  balls: number;
  arrows: number;
}

export function countDiagram(d: DrillDiagram | null | undefined): DiagramCounts {
  const counts: DiagramCounts = { playersA: 0, playersB: 0, cones: 0, goals: 0, balls: 0, arrows: 0 };
  if (!d) return counts;
  for (const p of d.players) {
    if (p.side === 'A') counts.playersA += 1;
    else if (p.side === 'B') counts.playersB += 1;
  }
  for (const o of d.objects) {
    if (o.type === 'cone') counts.cones += 1;
    else if (o.type === 'goal_small') counts.goals += 1;
    else counts.balls += 1;
  }
  counts.arrows = d.arrows.length;
  return counts;
}

// ---------------------------------------------------------------------------
// Editor state (reducer): the diagram, its undo history, the tool, the
// selection and a pending arrow start. Pure so the hook stays thin.
// ---------------------------------------------------------------------------

/** Undo steps kept; older ones drop off. */
export const DIAGRAM_UNDO_MAX = 50;

export interface DiagramEditorState {
  diagram: DrillDiagram;
  past: DrillDiagram[];
  tool: DiagramTool;
  selected: DiagramItemRef | null;
  /** An arrow tool's first tap, waiting for the second. */
  arrowStart: DiagramPoint | null;
  /** The last tap could not place (a list is full). */
  full: boolean;
}

export type DiagramEditorAction =
  | { type: 'tool'; tool: DiagramTool }
  /** A tap on the board. `hit` = the item under it (hitTest), `snap` = the arrow-end point (snapToPlayer). */
  | { type: 'tap'; at: DiagramPoint; hit: DiagramItemRef | null; snap?: DiagramPoint }
  | { type: 'deleteSelected' }
  | { type: 'undo' }
  | { type: 'clear' }
  | { type: 'area'; area: DrillDiagramArea }
  | { type: 'reset'; diagram: DrillDiagram };

export const initialEditorState = (diagram: DrillDiagram | null | undefined): DiagramEditorState => ({
  diagram: diagram ?? emptyDiagram(),
  past: [],
  tool: 'playerA',
  selected: null,
  arrowStart: null,
  full: false,
});

function commit(state: DiagramEditorState, diagram: DrillDiagram): DiagramEditorState {
  if (diagram === state.diagram) return state;
  return {
    ...state,
    diagram,
    past: [...state.past, state.diagram].slice(-DIAGRAM_UNDO_MAX),
    selected: null,
    arrowStart: null,
    full: false,
  };
}

export function diagramEditorReducer(state: DiagramEditorState, action: DiagramEditorAction): DiagramEditorState {
  switch (action.type) {
    case 'tool':
      return { ...state, tool: action.tool, selected: null, arrowStart: null, full: false };
    case 'tap': {
      const { tool } = state;
      if (tool === 'select') {
        if (action.hit) {
          // Tap the selected item again to let go of it.
          return { ...state, selected: sameRef(action.hit, state.selected) ? null : action.hit, full: false };
        }
        if (state.selected) return commit(state, moveItem(state.diagram, state.selected, action.at));
        return state;
      }
      if (isArrowTool(tool)) {
        const end = action.snap ?? action.at;
        if (!state.arrowStart) return { ...state, arrowStart: clampPoint(end), full: false };
        const start = state.arrowStart;
        if (start[0] === clampPoint(end)[0] && start[1] === clampPoint(end)[1]) {
          // Same spot twice: no zero-length arrow; the start stays.
          return state;
        }
        const result = addArrow(state.diagram, tool, start, end);
        return result.ok ? commit(state, result.diagram) : { ...state, arrowStart: null, full: true };
      }
      const result = placeItem(state.diagram, tool, action.at);
      return result.ok ? commit(state, result.diagram) : { ...state, full: true };
    }
    case 'deleteSelected':
      return state.selected ? commit(state, removeItem(state.diagram, state.selected)) : state;
    case 'undo': {
      if (state.past.length === 0) return { ...state, arrowStart: null };
      const previous = state.past[state.past.length - 1];
      return { ...state, diagram: previous, past: state.past.slice(0, -1), selected: null, arrowStart: null, full: false };
    }
    case 'clear':
      return isDiagramEmpty(state.diagram) ? state : commit(state, clearDiagram(state.diagram));
    case 'area':
      return action.area === state.diagram.area ? state : commit(state, setDiagramArea(state.diagram, action.area));
    case 'reset':
      return initialEditorState(action.diagram);
  }
}
