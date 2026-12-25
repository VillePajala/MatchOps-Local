/**
 * Drill diagram editing as pure functions (no React): what the diagram editor
 * (DrillDiagramEditor) does to a `DrillDiagram`, so it can be tested on its
 * own. Plan: training-planner-plan.md, sections 4.1, 5 and 13 #17.
 *
 * Coordinates are the Pelikirja convention (src/playbook/types.ts): x 0..68
 * across the drawn area, y 0..100 along it, whatever the area (full pitch,
 * half, grid). Lengths and angles are worked out in "even" units (y scaled
 * by `evenK(area)`) so a rotation or a curve looks the same as on screen.
 *
 * Interaction (owner 2026-12-06: dragging is an exception to the app's
 * select-and-place, which stays as an option):
 * - A placing tool (players, things, text, zones) puts one item where the
 *   board is tapped and stays on, so six players are six taps. A zone tool
 *   also draws its box by dragging.
 * - An arrow tool: drag from the start to the end, or tap the start, then the
 *   end. An end on a player snaps onto the player.
 * - With any tool, pressing an item and moving the finger drags it (and the
 *   rest of the selection with it). Handles on a selected item rotate it,
 *   bend an arrow, move an arrow's ends or resize a zone.
 * - A selected arrow is a route: a tap or a drag on its line adds a waypoint
 *   (`via`, the old single bend becomes the first one); its handles move them.
 * - The pen draws a free stroke (`drawings`), simplified when the finger lifts.
 * - The select tool: tap an item to select it, then tap where it goes, or
 *   use the actions (delete, duplicate, rotate ...). Dragging on empty grass
 *   selects everything inside the box; "select several" adds with taps.
 * Every change is one undo step (a drag is one step, not one per frame).
 */

import { bendControl, easeStandard, quadPoint, stepEnd, type EndArrow } from '@/playbook/motion';
import { DISC_RADIUS_RATIO, OPP_DISC_SCALE, PITCH_LENGTH, PITCH_WIDTH, type ArrowKind } from '@/playbook/types';
import type { GameType } from '@/types/game';
import {
  DIAGRAM_ITEM_SCALE_MAX,
  DIAGRAM_ITEM_SCALE_MIN,
  DIAGRAM_SIZE_MAX,
  DIAGRAM_SIZE_MIN,
  DIAGRAM_SIZES_CURRENT,
  DRILL_DIAGRAM_VERSION,
  DRILL_OBJECT_TYPES,
  TRAINING_LIMITS,
  type DiagramColor,
  type DiagramStepNote,
  type DrillDiagram,
  type DrillDiagramArea,
  type DrillDiagramArrow,
  type DrillDiagramDrawing,
  type DrillDiagramFrame,
  type DrillDiagramObject,
  type DrillDiagramPlayer,
  type DrillDiagramText,
  type DrillDiagramZone,
  type DrillFramePosition,
  type DrillObjectType,
  type GoalSize,
  GATE_W_MIN,
  type PenColor,
  type PenWidth,
  type ZoneShade,
  PITCH_LINES_STYLES,
  linesOf,
  type PitchLinesStyle,
  type AreaSpec,
  type GridSize,
  GRID_SIZE_DEFAULT,
  gridSide,
  gridSizeOf,
  gridSizeOfSpec,
  courtSizeOfSpec,
  courtSizeOf,
  futsalCourtLength,
  futsalCourtWidth,
  FUTSAL_COURT_DEFAULT,
  FUTSAL_COURT_PRESETS,
  areaOf,
  areaOnCourt,
  courtOf,
  courtOfSpec,
  withCourt,
  ROTATABLE_OBJECTS,
  areaPartAcross,
  areaPartField,
  areaPartOf,
  validAreaPart,
} from './types';

export type DiagramPoint = [number, number];

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

export const PLAYER_TOOLS = ['playerA', 'playerB', 'playerN', 'gkA', 'gkB'] as const;
export type PlayerTool = (typeof PLAYER_TOOLS)[number];
export const ARROW_TOOLS = ['pass', 'run', 'drib'] as const;
/** The concept mode's arrows besides those (Issue #1270 PR 4): a long ball, a press, a shot. */
export const CONCEPT_ARROW_TOOLS = ['long', 'press', 'shot'] as const;
export type ArrowTool = DrillDiagramArrow['kind'];
export const ZONE_TOOLS = ['zone_rect', 'zone_circle', 'zone_line'] as const;
export type ZoneTool = (typeof ZONE_TOOLS)[number];

/**
 * `highlight` (concept mode only, Issue #1270 PR 4): a press on a player puts its highlight ring on
 * or off in the step shown.
 */
export type DiagramTool = 'select' | PlayerTool | DrillObjectType | ArrowTool | ZoneTool | 'text' | 'pen' | 'highlight';

export const DIAGRAM_TOOLS: readonly DiagramTool[] = [
  'select',
  ...PLAYER_TOOLS,
  ...DRILL_OBJECT_TYPES,
  ...ARROW_TOOLS,
  ...ZONE_TOOLS,
  'text',
  'pen',
];

export const isArrowTool = (tool: DiagramTool): tool is ArrowTool =>
  (ARROW_TOOLS as readonly string[]).includes(tool) || (CONCEPT_ARROW_TOOLS as readonly string[]).includes(tool);

/** A long ball's curve when it is drawn (the Pelikirja's default bend for a long pass, resolveStep). */
export const LONG_BALL_BEND = 0.18;
export const isZoneTool = (tool: DiagramTool): tool is ZoneTool => (ZONE_TOOLS as readonly string[]).includes(tool);
export const isPlayerTool = (tool: DiagramTool): tool is PlayerTool => (PLAYER_TOOLS as readonly string[]).includes(tool);
export const isObjectTool = (tool: DiagramTool): tool is DrillObjectType =>
  (DRILL_OBJECT_TYPES as readonly string[]).includes(tool);

/** Things that point somewhere and can be turned (defined in types.ts: the old eighth's turn needs them too). */
export { ROTATABLE_OBJECTS };

/**
 * Orientation (Treenit phase 1, E; round 2). The stored drawing has ONE
 * orientation. Every surface shows it turned by `displayTurn(area)` (degrees
 * clockwise: the half pitch lies along the portrait phone, goal on the right),
 * and what the coach reads stays upright on the screen:
 * - a thing the coach cannot turn (the coach, cones, poles, balls...) is
 *   drawn turned back by `turn`;
 * - a text's own turn is measured from the screen's up, so a text is
 *   upright on the screen at rot 0 in every view;
 * - a thing the coach turns (goals, ladders, hurdles, mannequins) belongs to
 *   the pitch's lines and turns with the pitch (a goal stays on its line).
 */
export const keepsUpright = (type: DrillObjectType): boolean => !ROTATABLE_OBJECTS.includes(type);

/** The angle (degrees clockwise) a thing is drawn at on the board, the display turned `turn`. */
export const objectDrawnRot = (o: { type: DrillObjectType; rot?: number }, turn = 0): number =>
  keepsUpright(o.type) ? (o.rot ?? 0) - turn : (o.rot ?? 0);

/** The angle a text is drawn at on the board, the display turned `turn` (rot 0 = upright on the screen). */
export const textDrawnRot = (t: { rot?: number }, turn = 0): number => (t.rot ?? 0) - turn;
/** Things whose colour the coach picks (a marker comes in many colours). */
export const COLOURED_OBJECTS: readonly DrillObjectType[] = ['marker', 'cone', 'cone_tall', 'pin', 'pole', 'mannequin', 'ring', 'hurdle', 'gate', 'corner_flag'];

/**
 * A gate's width at its default (portti, owner r14): from one cone's middle to the other's, in disc
 * radii at its size. A gate stretched with its handle stores its own width (`w`, even units).
 */
export const GATE_DEFAULT_R = 3.2;

/** The r16 default gate width (owner r16, 2026-12-14): the cones stay cone-sized, the gap narrows. */
export const GATE_DEFAULT_R_R16 = 2.4;

/** A drawing's default gate width in disc radii: the r16 scale (`sizes: 2`) or the one before it. */
export const gateDefaultR = (d: Pick<DrillDiagram, 'sizes'> | null | undefined): number =>
  d?.sizes === DIAGRAM_SIZES_CURRENT ? GATE_DEFAULT_R_R16 : GATE_DEFAULT_R;

/**
 * The bench (penkki, owner r18): a gym bench, put down about BENCH_NEW_M long (its `w` set in this
 * area's metres, placeItem); one without a stored length (an AI draft) BENCH_DEFAULT_R disc radii.
 */
export const BENCH_NEW_M = 3;
export const BENCH_DEFAULT_R = 4;

/** The things stretched by a handle (owner r14 gate, r18 bench): their width / length is `w`. */
export const STRETCH_OBJECTS: readonly DrillObjectType[] = ['gate', 'bench'];
export const isStretchObject = (type: DrillObjectType): boolean => STRETCH_OBJECTS.includes(type);

/** Half a gate's width or a bench's length on a board (px), with the drawing's default for one without `w`. */
export const stretchHalfPx = (o: Pick<DrillDiagramObject, 'type' | 'w'>, sizePx: number, sx: number, d: Pick<DrillDiagram, 'sizes'> | null | undefined): number =>
  gateHalfPx(o, sizePx, sx, o.type === 'bench' ? BENCH_DEFAULT_R : gateDefaultR(d));

/**
 * Half a gate's width on a board, in px: `sizePx` = its disc radius drawn at its size, `sx` = px per
 * x unit, `defaultR` = the drawing's default width in disc radii (gateDefaultR).
 */
export const gateHalfPx = (o: Pick<DrillDiagramObject, 'w'>, sizePx: number, sx: number, defaultR = GATE_DEFAULT_R): number =>
  o.w !== undefined ? (o.w * sx) / 2 : (defaultR * sizePx) / 2;

/** What a draw factor is for: a thing by its type, a player disc or a text. */
export type DrawKind = DrillObjectType | 'player' | 'text';

/**
 * The r16 default sizes (owner-approved 2026-12-14, r16-batch/sizes.md): each mark's drawn size as a
 * multiple of the size before r16. Only a drawing with `sizes: 2` draws at these; one without draws
 * as before (factor 1). Players, the coach and the mannequin 0.8-0.85 (the owner's main point); the
 * big goal stays (it lines up with the painted goal); small kit below the players and above a cone;
 * the cone stays the smallest thing that is still seen. A gate's cones keep their size, its default
 * gap narrows instead (gateDefaultR). Tap targets do not follow: hit tests keep the base radius.
 */
export const DRAW_FACTOR: Record<DrawKind, number> = {
  player: 0.8,
  coach: 0.8,
  mannequin: 0.85,
  goal: 1,
  goal_small: 0.8,
  rebounder: 0.7,
  gate: 1,
  bench: 1,
  ladder: 0.7,
  hurdle: 0.65,
  ring: 0.65,
  balls: 0.8,
  cone_tall: 0.7,
  corner_flag: 0.75,
  pin: 0.8,
  marker: 0.6,
  cone: 1,
  pole: 0.85,
  ball: 0.8,
  text: 0.9,
};

/** How much smaller (or not) this drawing draws a kind of mark by default: DRAW_FACTOR on the r16 scale, else 1. */
export const drawFactor = (d: Pick<DrillDiagram, 'sizes'> | null | undefined, kind: DrawKind): number =>
  d?.sizes === DIAGRAM_SIZES_CURRENT ? DRAW_FACTOR[kind] : 1;

// ---------------------------------------------------------------------------
// Items and geometry
// ---------------------------------------------------------------------------

export type DiagramList = 'players' | 'objects' | 'arrows' | 'zones' | 'texts' | 'drawings';
/** A placed item, by list and index (indexes change on delete: drop a ref after any removal). */
export interface DiagramItemRef {
  list: DiagramList;
  index: number;
}

// ---------------------------------------------------------------------------
// Sizes ("Merkkien koko"): the drawing's own size for every mark, and a
// player's or a thing's own size on top of it. Positions never change.
// ---------------------------------------------------------------------------

/** The drawing-wide sizes offered (`DrillDiagram.itemScale`): very small, small, normal, large. */
export const DIAGRAM_SIZE_STEPS = [0.5, 0.75, 1, 1.25] as const;

/** A player's or a thing's own sizes, stepped with - / + (DIAGRAM_ITEM_SCALE_MIN..MAX). */
export const ITEM_SCALE_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5] as const;

/**
 * The size a NEW drawing on this area starts with: the normal size everywhere
 * (match style, owner-approved r6c: the disc's base size already depends on the
 * area - boardDiscRadius - so a full pitch's Normaali is a 32 px disc on the
 * phone, a half pitch's 36 px). A saved drawing keeps its own size (absent = 1).
 */
export const defaultItemScale = (_area: DrillDiagramArea): number => 1;

/** The drawing's size for every mark (absent = 1). */
export const itemScaleOf = (d: Pick<DrillDiagram, 'itemScale'>): number => d.itemScale ?? 1;

/** An item's own size (absent = 1). */
export const ownScale = (item: { scale?: number }): number => item.scale ?? 1;

/** The drawing's size set: clamped, the key left out at 1 (as a drawing saved before sizes has it). */
export function withItemScale(d: DrillDiagram, value: number): DrillDiagram {
  const k = Number.isFinite(value) ? Math.round(Math.min(DIAGRAM_SIZE_MAX, Math.max(DIAGRAM_SIZE_MIN, value)) * 100) / 100 : 1;
  if (k === itemScaleOf(d)) return d;
  if (k !== 1) return { ...d, itemScale: k };
  const { itemScale: _k, ...rest } = d;
  return rest;
}

/** Ruutu's size set (whole metres within the bounds; the key left out at 20 x 20 m, as a drill saved before it). */
export function withGridSize(d: DrillDiagram, size: GridSize): DrillDiagram {
  const w = gridSide(size.w);
  const h = gridSide(size.h);
  if (w === null || h === null) return d;
  const now = gridSizeOf(d);
  const isDefault = w === GRID_SIZE_DEFAULT.w && h === GRID_SIZE_DEFAULT.h;
  if (w === now.w && h === now.h && (!isDefault || d.gridSize === undefined)) return d;
  if (!isDefault) return { ...d, gridSize: { w, h } };
  const { gridSize: _g, ...rest } = d;
  return rest;
}

/** The drill's lines style set: the key left out at `all` (as a drill saved before the style has it). */
export function withLines(d: DrillDiagram, value: PitchLinesStyle): DrillDiagram {
  const next = (PITCH_LINES_STYLES as readonly string[]).includes(value) ? value : 'all';
  if (next === linesOf(d) && (next !== 'all' || d.lines === undefined)) return d;
  if (next !== 'all') return { ...d, lines: next };
  const { lines: _l, ...rest } = d;
  return rest;
}

/** An item with its own size set (clamped; the key left out at 1). */
export function withOwnScale<I extends { scale?: number }>(item: I, value: number): I {
  const k = Number.isFinite(value) ? Math.round(Math.min(DIAGRAM_ITEM_SCALE_MAX, Math.max(DIAGRAM_ITEM_SCALE_MIN, value)) * 100) / 100 : 1;
  const { scale: _s, ...rest } = item;
  return (k === 1 ? rest : { ...rest, scale: k }) as I;
}

/** The next own size up (+1) or down (-1) from `current`, or `current` at the end of the steps. */
export function stepItemScale(current: number, dir: -1 | 1): number {
  const steps = ITEM_SCALE_STEPS as readonly number[];
  if (dir > 0) return steps.find((s) => s > current + 1e-6) ?? current;
  return [...steps].reverse().find((s) => s < current - 1e-6) ?? current;
}

export const emptyDiagram = (area: DrillDiagramArea = 'half', court: GameType = 'soccer', part?: number): DrillDiagram => {
  const k = defaultItemScale(area);
  const on = areaOnCourt(area, court);
  return {
    v: DRILL_DIAGRAM_VERSION,
    area: on,
    // The piece of the pitch (owner r19): an eighth always says which.
    ...areaPartField(on, part),
    players: [],
    objects: [],
    arrows: [],
    zones: [],
    texts: [],
    ...(k !== 1 ? { itemScale: k } : {}),
    // A new drawing uses the r16 default sizes (owner r16).
    sizes: DIAGRAM_SIZES_CURRENT,
    ...(court === 'futsal' ? { court: 'futsal' as const } : {}),
  };
};

export const isDiagramEmpty = (d: DrillDiagram | null | undefined): boolean =>
  !d ||
  (d.players.length === 0 &&
    d.objects.length === 0 &&
    d.arrows.length === 0 &&
    d.zones.length === 0 &&
    (d.texts ?? []).length === 0 &&
    (d.drawings ?? []).length === 0);

/** The pen strokes set (the key left out when there are none, as a stored diagram without strokes has it). */
export function withDrawings(d: DrillDiagram, drawings: DrillDiagramDrawing[]): DrillDiagram {
  if (drawings.length > 0) return { ...d, drawings };
  if (d.drawings === undefined) return d;
  const { drawings: _d, ...rest } = d;
  return rest;
}

/** The quarter (owner 2026-12-12, option A): a true quarter of a full pitch - half its width, half its length - in metres. */
export const QUARTER_WIDTH_M = 34;
export const QUARTER_LENGTH_M = 52.5;
/**
 * The eighth (owner r17; r19, r21 2026-12-14): a quarter cut across - 34 m across x 26.25 m along.
 * STORED landscape (r19, unchanged since): the upper or lower half of the quarter's own picture (the
 * touchline at the side, the goal line at the top or the halfway line at the bottom: areaPartView).
 * SHOWN portrait (owner r21): turned like the half pitch (displayTurned), 26.25 m across x 34 m tall,
 * its goal end on the RIGHT - the halfway line on the left of a halfway eighth, the goal line on the
 * right of a goal-end one, the touchline at the top (a mirrored piece: at the bottom). The turn is the
 * display's only, so the stored drawing, its metres, snapping and guides are the r19 ones and nothing
 * stored is converted (the r17 upright eighth: types.ts eighthFromUpright, which with this turn shows
 * it exactly as r17 / r18 did). The same geometry is written out in trainingPitch.ts (drawEighthPitch,
 * metresPerPx), sketchImage.ts (the AI sketch's lines), the AI prompt text in aiSketch.ts (units per
 * metre) and types.ts eighthFromUpright (the r17 upright eighth): change them together.
 */
export const EIGHTH_WIDTH_M = QUARTER_WIDTH_M;
export const EIGHTH_LENGTH_M = QUARTER_LENGTH_M / 2;

/**
 * The futsal court (owner r18; its size settable r20, 2026-12-14): the drawing's courtSize, by default
 * 25 m across x 38 m along (FUTSAL_COURT_DEFAULT); its half court the same width and half the length
 * (25 x 19 m, wider than long, so shown turned like the half pitch; a square half is not turned).
 * trainingPitch.ts (metresPerPx, the net, trainingFieldConfig: the lines) reads the same size.
 *
 * The size set (owner r20). A coach's own size is clamped to the rules' limits in whole metres. A
 * ready size is kept as it is, because the small hall's 15 m width is under those limits. The key is
 * left out at the default 25 x 38 m.
 */
export function withCourtSize(d: DrillDiagram, size: GridSize): DrillDiagram {
  const ready = FUTSAL_COURT_PRESETS.some((p) => p.w === size.w && p.h === size.h);
  const w = ready ? size.w : futsalCourtWidth(size.w);
  const h = ready ? size.h : futsalCourtLength(size.h);
  if (w === null || h === null) return d;
  const now = courtSizeOf(d);
  const isDefault = w === FUTSAL_COURT_DEFAULT.w && h === FUTSAL_COURT_DEFAULT.h;
  if (w === now.w && h === now.h && (!isDefault || d.courtSize === undefined)) return d;
  if (!isDefault) return { ...d, courtSize: { w, h } };
  const { courtSize: _s, ...rest } = d;
  return rest;
}

/** How wide the drawn area is in metres (x 0..68 across it): the real pitch or court, Ruutu its size. */
export function areaWidthMetres(spec: AreaSpec): number {
  const futsal = courtOfSpec(spec) === 'futsal';
  switch (areaOf(spec)) {
    case 'full':
    case 'half':
      return futsal ? courtSizeOfSpec(spec).w : 68;
    case 'quarter':
      return QUARTER_WIDTH_M;
    case 'eighth':
      return EIGHTH_WIDTH_M;
    case 'grid':
      return gridSizeOfSpec(spec).w;
  }
}

/** A length in metres as even units (x units) on this area. */
export const metresToUnits = (metres: number, spec: AreaSpec): number => (metres * PITCH_WIDTH) / areaWidthMetres(spec);

/** Width : height of the drawn area, so discs stay round and a half pitch is wider than long; Ruutu by its size. */
export function diagramAspect(spec: AreaSpec): number {
  const futsal = courtOfSpec(spec) === 'futsal';
  switch (areaOf(spec)) {
    case 'full':
      return futsal ? courtSizeOfSpec(spec).w / courtSizeOfSpec(spec).h : PITCH_WIDTH / PITCH_LENGTH;
    case 'half':
      // The futsal half court (owner r20): the court's width x half its length (25 x 19 m by default).
      return futsal ? courtSizeOfSpec(spec).w / (courtSizeOfSpec(spec).h / 2) : PITCH_WIDTH / (PITCH_LENGTH / 2);
    case 'quarter':
      // A true quarter of a full pitch, 34 m across x 52.5 m along (portrait, its goal end at the top, never turned).
      return QUARTER_WIDTH_M / QUARTER_LENGTH_M;
    case 'eighth':
      // 34 m across x 26.25 m along (stored landscape; shown turned, portrait: displayTurned).
      return EIGHTH_WIDTH_M / EIGHTH_LENGTH_M;
    case 'grid': {
      const g = gridSizeOfSpec(spec);
      return g.w / g.h;
    }
  }
}

/**
 * The ONE display transform (owner round 2, 2026-12-10). The installed app is
 * locked to portrait, so every surface shows a drawing the same way: a board
 * wider than long (the half pitch) turned 90 degrees clockwise - its goal on
 * the RIGHT - and every other board as stored. The form preview, the full
 * screen, the cards, the picker's thumbnails, the share images and the PDF all
 * ask this, so the field never changes direction between them. The stored
 * drawing keeps its one canonical orientation; what is read stays upright
 * (objectDrawnRot / textDrawnRot with this turn).
 * The eighth is turned too (owner r21, 2026-12-14; r19 showed it unturned, landscape): portrait, it
 * fits the phone better, and it turns the same way as the half pitch - its goal end on the right.
 */
export const displayTurned = (spec: AreaSpec): boolean => diagramAspect(spec) > 1.05;

/** The display's turn in degrees clockwise (0 or 90). */
export const displayTurn = (spec: AreaSpec): 0 | 90 => (displayTurned(spec) ? 90 : 0);

/** The width : height of the picture as shown (the turned half pitch is taller than wide). */
export const displayAspect = (spec: AreaSpec): number =>
  displayTurned(spec) ? 1 / diagramAspect(spec) : diagramAspect(spec);

/** One y unit in x units on screen (full 1, half 0.5, grid 0.68, quarter 1.05): turns diagram units into even ones. */
export const evenK = (spec: AreaSpec): number => PITCH_WIDTH / (diagramAspect(spec) * PITCH_LENGTH);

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

/** The light grid's step: 4 units across, the same distance on screen along. */
export const GRID_STEP_X = 4;
export const gridStepY = (spec: AreaSpec): number => GRID_STEP_X / evenK(spec);

/** A point on the nearest grid crossing. */
export function snapToGrid([x, y]: DiagramPoint, spec: AreaSpec): DiagramPoint {
  const sy = gridStepY(spec);
  return clampPoint([Math.round(x / GRID_STEP_X) * GRID_STEP_X, Math.round(y / sy) * sy]);
}

const normDeg = (deg: number): number => ((Math.round(deg) % 360) + 360) % 360;
const withRot = <T extends { rot?: number }>(item: T, deg: number): T => {
  const { rot: _old, ...rest } = item;
  const rot = normDeg(deg);
  return (rot === 0 ? rest : { ...rest, rot }) as T;
};

/** The centre of a zone box, or the middle of a line. */
export function zoneCentre(z: DrillDiagramZone): DiagramPoint {
  return z.kind === 'line' ? [(z.x + z.x2) / 2, (z.y + z.y2) / 2] : [z.x + z.w / 2, z.y + z.h / 2];
}

/** The middle of the box round the points. */
function boxMiddle(points: readonly DiagramPoint[]): DiagramPoint {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

/** Where an item "is": what a tap-to-move puts on the tapped spot. An arrow moves by its start, a pen stroke by its middle. */
export function itemAnchor(d: DrillDiagram, ref: DiagramItemRef): DiagramPoint {
  switch (ref.list) {
    case 'drawings':
      return boxMiddle((d.drawings ?? [])[ref.index].points);
    case 'players': {
      const p = d.players[ref.index];
      return [p.x, p.y];
    }
    case 'objects': {
      const o = d.objects[ref.index];
      return [o.x, o.y];
    }
    case 'texts': {
      const t = d.texts[ref.index];
      return [t.x, t.y];
    }
    case 'arrows':
      return d.arrows[ref.index].from;
    case 'zones':
      return zoneCentre(d.zones[ref.index]);
  }
}

/** The points an item covers (for keeping a moved group on the board and for the lasso). */
function itemPoints(d: DrillDiagram, ref: DiagramItemRef): DiagramPoint[] {
  switch (ref.list) {
    case 'arrows':
      return routePoints(d.arrows[ref.index]);
    case 'drawings':
      return (d.drawings ?? [])[ref.index].points;
    case 'zones': {
      const z = d.zones[ref.index];
      return z.kind === 'line'
        ? [
            [z.x, z.y],
            [z.x2, z.y2],
          ]
        : [
            [z.x, z.y],
            [z.x + z.w, z.y + z.h],
          ];
    }
    default:
      return [itemAnchor(d, ref)];
  }
}

/** Refs that point at an existing item, without duplicates. */
export function validRefs(d: DrillDiagram, refs: readonly DiagramItemRef[]): DiagramItemRef[] {
  const seen = new Set<string>();
  return refs.filter((r) => {
    const key = `${r.list}:${r.index}`;
    if (seen.has(key) || r.index < 0 || r.index >= (d[r.list] ?? []).length) return false;
    seen.add(key);
    return true;
  });
}

export const sameRef = (a: DiagramItemRef | null | undefined, b: DiagramItemRef | null | undefined): boolean =>
  !!a && !!b && a.list === b.list && a.index === b.index;
export const hasRef = (refs: readonly DiagramItemRef[], ref: DiagramItemRef): boolean => refs.some((r) => sameRef(r, ref));

/** The item a ref points at (undefined when it is gone). */
const itemAt = (d: DrillDiagram, ref: DiagramItemRef): { locked?: true } | undefined => (d[ref.list] ?? [])[ref.index];

/** Lukitse (owner r14): the item is locked (it is not dragged, resized or turned). */
export const isLocked = (d: DrillDiagram, ref: DiagramItemRef): boolean => itemAt(d, ref)?.locked === true;

/** The refs whose items are not locked (what a drag, a nudge, a turn or a size step may change). */
export const unlockedRefs = (d: DrillDiagram, refs: readonly DiagramItemRef[]): DiagramItemRef[] => refs.filter((r) => !isLocked(d, r));

/** Every item of the refs locked (`on`) or let free; the same diagram when nothing changes. */
export function setLocked(d: DrillDiagram, refs: readonly DiagramItemRef[], on: boolean): DrillDiagram {
  const valid = validRefs(d, refs).filter((r) => isLocked(d, r) !== on);
  if (valid.length === 0) return d;
  const pick = (list: DiagramList) => new Set(valid.filter((r) => r.list === list).map((r) => r.index));
  const lock = <I extends { locked?: true }>(item: I): I => {
    const { locked: _l, ...rest } = item;
    return (on ? { ...rest, locked: true } : rest) as I;
  };
  const each = <I extends { locked?: true }>(items: I[], list: DiagramList): I[] => {
    const set = pick(list);
    return set.size ? items.map((item, i) => (set.has(i) ? lock(item) : item)) : items;
  };
  return withDrawings(
    {
      ...d,
      players: each(d.players, 'players'),
      objects: each(d.objects, 'objects'),
      arrows: each(d.arrows, 'arrows'),
      zones: each(d.zones, 'zones'),
      texts: each(d.texts, 'texts'),
    },
    each(d.drawings ?? [], 'drawings'),
  );
}

/**
 * Draw order (owner r14, "Tuo eteen" / "Vie taakse"). The layers are fixed and drawn bottom to top:
 * areas (zones), pen strokes, arrows, things, players, texts - an area never covers a player. Within
 * a layer the list's order is the draw order (the last on top; a tap on two overlapping items picks
 * the top one). `front` moves the selected items of each layer to its top, keeping their own order;
 * `back` to its bottom. Returns the diagram and the selection's new refs; the same diagram (and the
 * refs as they were) when nothing moves.
 */
export type OrderHow = 'front' | 'back';
export function reorderItems(d: DrillDiagram, refs: readonly DiagramItemRef[], how: OrderHow): { diagram: DrillDiagram; refs: DiagramItemRef[] } {
  const valid = validRefs(d, refs);
  const moved = new Map<string, number>();
  let changed = false;
  const order = <I>(items: I[], list: DiagramList): I[] => {
    const set = new Set(valid.filter((r) => r.list === list).map((r) => r.index));
    if (set.size === 0) return items;
    const idx = items.map((_, i) => i);
    const picked = idx.filter((i) => set.has(i));
    const rest = idx.filter((i) => !set.has(i));
    const next = how === 'front' ? [...rest, ...picked] : [...picked, ...rest];
    if (next.some((old, i) => old !== i)) changed = true;
    next.forEach((old, i) => {
      if (set.has(old)) moved.set(`${list}:${old}`, i);
    });
    return next.map((old) => items[old]);
  };
  const diagram = withDrawings(
    {
      ...d,
      players: order(d.players, 'players'),
      objects: order(d.objects, 'objects'),
      arrows: order(d.arrows, 'arrows'),
      zones: order(d.zones, 'zones'),
      texts: order(d.texts, 'texts'),
    },
    order(d.drawings ?? [], 'drawings'),
  );
  if (!changed) return { diagram: d, refs: [...refs] };
  return { diagram, refs: valid.map((r) => ({ list: r.list, index: moved.get(`${r.list}:${r.index}`) ?? r.index })) };
}

/** "Tuo eteen" / "Vie taakse" would change something for these items. */
export const canReorder = (d: DrillDiagram, refs: readonly DiagramItemRef[], how: OrderHow): boolean =>
  reorderItems(d, refs, how).diagram !== d;

export const isRotatable = (d: DrillDiagram, ref: DiagramItemRef): boolean => {
  if (ref.list === 'texts') return true;
  if (ref.list === 'objects') return ROTATABLE_OBJECTS.includes(d.objects[ref.index]?.type);
  if (ref.list === 'zones') return d.zones[ref.index]?.kind !== 'line';
  return false;
};

// ---------------------------------------------------------------------------
// Placing
// ---------------------------------------------------------------------------

function nextPlayerId(players: DrillDiagramPlayer[]): string {
  let n = players.length + 1;
  const taken = new Set(players.map((p) => p.id));
  while (taken.has(`p${n}`)) n += 1;
  return `p${n}`;
}

export type PlaceResult =
  | { ok: true; diagram: DrillDiagram; ref: DiagramItemRef }
  | { ok: false; reason: 'full' };

const CAP = TRAINING_LIMITS.DIAGRAM_ITEMS_MAX;

/** The zone a zone tool puts down with one tap: a box about a third of the board wide, or a line. */
function defaultZone(tool: ZoneTool, [x, y]: DiagramPoint, area: AreaSpec): DrillDiagramZone {
  const w = 20;
  const h = round1(20 / evenK(area));
  if (tool === 'zone_line') {
    return { kind: 'line', x: round1(Math.max(0, x - w / 2)), y, x2: round1(Math.min(PITCH_WIDTH, x + w / 2)), y2: y };
  }
  const left = round1(Math.min(PITCH_WIDTH - w, Math.max(0, x - w / 2)));
  const top = round1(Math.min(PITCH_LENGTH - h, Math.max(0, y - h / 2)));
  return { kind: tool === 'zone_rect' ? 'rect' : 'circle', x: left, y: top, w, h };
}

export interface PlaceOptions {
  /** The colour for a coloured thing (the last one picked). */
  color?: DiagramColor;
  /** A new text's words. */
  text?: string;
}

/** The words a new text starts with (the coach types over them). */
export const NEW_TEXT = 'Teksti';

/** Puts one item of a placing tool at the point. Lists are capped (TRAINING_LIMITS.DIAGRAM_ITEMS_MAX). */
export function placeItem(
  diagram: DrillDiagram,
  tool: Exclude<DiagramTool, 'select' | ArrowTool | 'pen' | 'highlight'>,
  at: DiagramPoint,
  opts: PlaceOptions = {},
): PlaceResult {
  const [x, y] = clampPoint(at);
  if (isPlayerTool(tool)) {
    if (diagram.players.length >= CAP) return { ok: false, reason: 'full' };
    const side = tool === 'playerA' || tool === 'gkA' ? 'A' : tool === 'playerB' || tool === 'gkB' ? 'B' : 'N';
    const player: DrillDiagramPlayer = { id: nextPlayerId(diagram.players), x, y, side, ...(tool.startsWith('gk') ? { gk: true as const } : {}) };
    return { ok: true, diagram: { ...diagram, players: [...diagram.players, player] }, ref: { list: 'players', index: diagram.players.length } };
  }
  if (tool === 'text') {
    if (diagram.texts.length >= CAP) return { ok: false, reason: 'full' };
    const text: DrillDiagramText = { x, y, text: (opts.text ?? '').trim().slice(0, TRAINING_LIMITS.DIAGRAM_TEXT_MAX) || NEW_TEXT };
    return { ok: true, diagram: { ...diagram, texts: [...diagram.texts, text] }, ref: { list: 'texts', index: diagram.texts.length } };
  }
  if (isZoneTool(tool)) {
    if (diagram.zones.length >= CAP) return { ok: false, reason: 'full' };
    const zone = defaultZone(tool, [x, y], diagram);
    return { ok: true, diagram: { ...diagram, zones: [...diagram.zones, zone] }, ref: { list: 'zones', index: diagram.zones.length } };
  }
  if (diagram.objects.length >= CAP) return { ok: false, reason: 'full' };
  const object: DrillDiagramObject = {
    type: tool,
    x,
    y,
    ...(opts.color && COLOURED_OBJECTS.includes(tool) ? { color: opts.color } : {}),
    // A goal put down now is the portable 8v8 goal (owner r17; on futsal the 3 x 2 m goal); the coach picks another size in its panel.
    ...(tool === 'goal' ? { goalSize: newGoalSize(courtOf(diagram)) } : {}),
    // A bench is put down about 3 m long in this area's metres (owner r18).
    ...(tool === 'bench' ? { w: benchNewWidth(diagram) } : {}),
  };
  // A goal put down near a line sits on it, its net facing out (snapGoalToLine).
  const placed = snapGoalToLine(object, diagram, itemScaleOf(diagram));
  return { ok: true, diagram: { ...diagram, objects: [...diagram.objects, placed] }, ref: { list: 'objects', index: diagram.objects.length } };
}

export function addArrow(diagram: DrillDiagram, kind: ArrowTool, from: DiagramPoint, to: DiagramPoint): PlaceResult {
  if (diagram.arrows.length >= CAP) return { ok: false, reason: 'full' };
  // A long ball is drawn curved, as the Pelikirja draws one (concept mode; a drill has no long ball).
  const arrow: DrillDiagramArrow = { kind, from: clampPoint(from), to: clampPoint(to), ...(kind === 'long' ? { bend: LONG_BALL_BEND } : {}) };
  return { ok: true, diagram: { ...diagram, arrows: [...diagram.arrows, arrow] }, ref: { list: 'arrows', index: diagram.arrows.length } };
}

/** A zone drawn by dragging from one corner to the other (a line: from one end to the other). */
export function addZone(diagram: DrillDiagram, tool: ZoneTool, a: DiagramPoint, b: DiagramPoint): PlaceResult {
  if (diagram.zones.length >= CAP) return { ok: false, reason: 'full' };
  const [x1, y1] = clampPoint(a);
  const [x2, y2] = clampPoint(b);
  let zone: DrillDiagramZone;
  if (tool === 'zone_line') {
    if (x1 === x2 && y1 === y2) return placeItem(diagram, tool, a);
    zone = { kind: 'line', x: x1, y: y1, x2, y2 };
  } else {
    const w = round1(Math.max(2, Math.abs(x2 - x1)));
    const h = round1(Math.max(2, Math.abs(y2 - y1)));
    zone = { kind: tool === 'zone_rect' ? 'rect' : 'circle', x: Math.min(x1, x2), y: Math.min(y1, y2), w, h };
  }
  return { ok: true, diagram: { ...diagram, zones: [...diagram.zones, zone] }, ref: { list: 'zones', index: diagram.zones.length } };
}

// ---------------------------------------------------------------------------
// Editing items
// ---------------------------------------------------------------------------

export function removeItems(diagram: DrillDiagram, refs: readonly DiagramItemRef[]): DrillDiagram {
  const keep = <T>(items: T[], list: DiagramList): T[] => {
    const gone = new Set(refs.filter((r) => r.list === list).map((r) => r.index));
    return gone.size ? items.filter((_, i) => !gone.has(i)) : items;
  };
  return withDrawings(
    {
      ...diagram,
      players: keep(diagram.players, 'players'),
      objects: keep(diagram.objects, 'objects'),
      arrows: keep(diagram.arrows, 'arrows'),
      zones: keep(diagram.zones, 'zones'),
      texts: keep(diagram.texts, 'texts'),
    },
    keep(diagram.drawings ?? [], 'drawings'),
  );
}

export const removeItem = (diagram: DrillDiagram, ref: DiagramItemRef): DrillDiagram => removeItems(diagram, [ref]);

const shift = ([x, y]: DiagramPoint, dx: number, dy: number): DiagramPoint => [round1(x + dx), round1(y + dy)];

/** Moves the items by (dx, dy) as they are, no edge check. */
function shiftItems(d: DrillDiagram, refs: readonly DiagramItemRef[], dx: number, dy: number): DrillDiagram {
  const pick = (list: DiagramList) => new Set(refs.filter((r) => r.list === list).map((r) => r.index));
  const P = pick('players');
  const O = pick('objects');
  const A = pick('arrows');
  const Z = pick('zones');
  const T = pick('texts');
  const D = pick('drawings');
  const mv = <I extends { x: number; y: number }>(item: I): I => ({ ...item, x: round1(item.x + dx), y: round1(item.y + dy) });
  const moved: DrillDiagram = D.size
    ? { ...d, drawings: (d.drawings ?? []).map((s, i) => (D.has(i) ? { ...s, points: s.points.map((p) => shift(p, dx, dy)) } : s)) }
    : d;
  return {
    ...moved,
    players: P.size ? d.players.map((p, i) => (P.has(i) ? mv(p) : p)) : d.players,
    objects: O.size ? d.objects.map((o, i) => (O.has(i) ? mv(o) : o)) : d.objects,
    texts: T.size ? d.texts.map((t, i) => (T.has(i) ? mv(t) : t)) : d.texts,
    arrows: A.size
      ? d.arrows.map((a, i) =>
          A.has(i)
            ? { ...a, from: shift(a.from, dx, dy), to: shift(a.to, dx, dy), ...(a.via ? { via: a.via.map((p) => shift(p, dx, dy)) } : {}) }
            : a,
        )
      : d.arrows,
    zones: Z.size
      ? d.zones.map((z, i) => {
          if (!Z.has(i)) return z;
          return z.kind === 'line' ? { ...mv(z), x2: round1(z.x2 + dx), y2: round1(z.y2 + dy) } : mv(z);
        })
      : d.zones,
  };
}

function bounds(d: DrillDiagram, refs: readonly DiagramItemRef[]) {
  const pts = refs.flatMap((r) => itemPoints(d, r));
  return {
    minX: Math.min(...pts.map((p) => p[0])),
    maxX: Math.max(...pts.map((p) => p[0])),
    minY: Math.min(...pts.map((p) => p[1])),
    maxY: Math.max(...pts.map((p) => p[1])),
  };
}

/**
 * Moves items by (dx, dy), together: the step is cut so every one of them
 * stays on the board (a group pushed against the edge keeps its shape).
 */
export function translateItems(diagram: DrillDiagram, refs: readonly DiagramItemRef[], dx: number, dy: number): DrillDiagram {
  const valid = validRefs(diagram, refs);
  if (valid.length === 0 || (dx === 0 && dy === 0)) return diagram;
  const b = bounds(diagram, valid);
  const ddx = Math.min(PITCH_WIDTH - b.maxX, Math.max(-b.minX, dx));
  const ddy = Math.min(PITCH_LENGTH - b.maxY, Math.max(-b.minY, dy));
  if (ddx === 0 && ddy === 0) return diagram;
  return shiftItems(diagram, valid, ddx, ddy);
}

/** The middle of a group of items (a single item: its anchor). */
export function groupAnchor(diagram: DrillDiagram, refs: readonly DiagramItemRef[]): DiagramPoint | null {
  const valid = validRefs(diagram, refs);
  if (valid.length === 0) return null;
  if (valid.length === 1) return itemAnchor(diagram, valid[0]);
  const b = bounds(diagram, valid);
  return [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];
}

/** Moves items so their anchor lands on the point (select-and-tap). An arrow keeps its length and direction. */
export function moveItemsTo(diagram: DrillDiagram, refs: readonly DiagramItemRef[], to: DiagramPoint): DrillDiagram {
  const anchor = groupAnchor(diagram, refs);
  if (!anchor) return diagram;
  const [x, y] = clampPoint(to);
  return translateItems(diagram, refs, x - anchor[0], y - anchor[1]);
}

export const moveItem = (diagram: DrillDiagram, ref: DiagramItemRef, to: DiagramPoint): DrillDiagram => moveItemsTo(diagram, [ref], to);

export function rotationOf(d: DrillDiagram, ref: DiagramItemRef): number {
  if (ref.list === 'objects') return d.objects[ref.index]?.rot ?? 0;
  if (ref.list === 'texts') return d.texts[ref.index]?.rot ?? 0;
  if (ref.list === 'zones') {
    const z = d.zones[ref.index];
    return z && z.kind !== 'line' ? z.rot ?? 0 : 0;
  }
  return 0;
}

export function setRotation(d: DrillDiagram, ref: DiagramItemRef, deg: number): DrillDiagram {
  if (!isRotatable(d, ref)) return d;
  if (ref.list === 'objects') return { ...d, objects: d.objects.map((o, i) => (i === ref.index ? withRot(o, deg) : o)) };
  if (ref.list === 'texts') return { ...d, texts: d.texts.map((t, i) => (i === ref.index ? withRot(t, deg) : t)) };
  return { ...d, zones: d.zones.map((z, i) => (i === ref.index && z.kind !== 'line' ? withRot(z, deg) : z)) };
}

/** Turns the rotatable ones among the items by `deg` degrees (clockwise). */
export function rotateItems(diagram: DrillDiagram, refs: readonly DiagramItemRef[], deg: number): DrillDiagram {
  const valid = validRefs(diagram, refs).filter((r) => isRotatable(diagram, r));
  return valid.reduce((d, r) => setRotation(d, r, rotationOf(d, r) + deg), diagram);
}

/** The angle (degrees clockwise from "up") from the centre to the point, on screen; to `stepDeg`. */
export function angleTo(centre: DiagramPoint, at: DiagramPoint, area: AreaSpec, stepDeg = 15): number {
  const k = evenK(area);
  const dx = at[0] - centre[0];
  const dy = (at[1] - centre[1]) * k;
  if (dx === 0 && dy === 0) return 0;
  const deg = (Math.atan2(dx, -dy) * 180) / Math.PI;
  return normDeg(Math.round(deg / stepDeg) * stepDeg);
}

/** The bend that puts the middle of the arrow's curve at the point (0 near the straight line). */
export function bendFor(arrow: Pick<DrillDiagramArrow, 'from' | 'to'>, at: DiagramPoint, area: AreaSpec): number {
  const k = evenK(area);
  const dx = arrow.to[0] - arrow.from[0];
  const dy = (arrow.to[1] - arrow.from[1]) * k;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return 0;
  const mx = (arrow.from[0] + arrow.to[0]) / 2;
  const my = ((arrow.from[1] + arrow.to[1]) / 2) * k;
  // Pelikirja bendControl: c = mid + bend * (-dy, dx); the curve's middle sits halfway to c.
  const off = (at[0] - mx) * -dy + (at[1] * k - my) * dx;
  const bend = Math.max(-1, Math.min(1, (2 * off) / len2));
  return Math.abs(bend) < 0.05 ? 0 : Math.round(bend * 100) / 100;
}

/** Where the middle of the arrow's curve is (its bend handle). */
export function arrowMiddle(a: DrillDiagramArrow, area: AreaSpec): DiagramPoint {
  const k = evenK(area);
  const bend = a.bend ?? 0;
  const dx = a.to[0] - a.from[0];
  const dy = (a.to[1] - a.from[1]) * k;
  const mx = (a.from[0] + a.to[0]) / 2 - (bend * dy) / 2;
  const my = ((a.from[1] + a.to[1]) / 2) * k + (bend * dx) / 2;
  return [mx, my / k];
}

/** A box zone's corner handle dragged to the point: the box resized about its centre (rotation kept). */
export function resizeZoneTo(z: DrillDiagramZone, at: DiagramPoint, area: AreaSpec): DrillDiagramZone {
  if (z.kind === 'line') return z;
  const k = evenK(area);
  const [cx, cy] = zoneCentre(z);
  const rad = ((z.rot ?? 0) * Math.PI) / 180;
  const ex = at[0] - cx;
  const ey = (at[1] - cy) * k;
  // Into the box's own frame (undo its rotation).
  const lx = ex * Math.cos(rad) + ey * Math.sin(rad);
  const ly = -ex * Math.sin(rad) + ey * Math.cos(rad);
  const w = round1(Math.min(PITCH_WIDTH, Math.max(2, 2 * Math.abs(lx))));
  const h = round1(Math.min(PITCH_LENGTH, Math.max(2, (2 * Math.abs(ly)) / k)));
  return { ...z, x: round1(cx - w / 2), y: round1(cy - h / 2), w, h };
}

/** A box zone's lower-right corner (its resize handle), turned with the box. */
export function zoneCorner(z: DrillDiagramZone, area: AreaSpec): DiagramPoint {
  if (z.kind === 'line') return [z.x2, z.y2];
  const k = evenK(area);
  const [cx, cy] = zoneCentre(z);
  const rad = ((z.rot ?? 0) * Math.PI) / 180;
  const lx = z.w / 2;
  const ly = (z.h / 2) * k;
  const ex = lx * Math.cos(rad) - ly * Math.sin(rad);
  const ey = lx * Math.sin(rad) + ly * Math.cos(rad);
  return [cx + ex, cy + ey / k];
}

/** The smallest a box gets when one of its sides is dragged (diagram units, each way). */
export const ZONE_MIN_SIZE = 2;

/**
 * A box's eight resize handles (owner r13), as its own (sx, sy): -1 the left / top side, 1 the right /
 * bottom, 0 the middle - the four corners and the four edge middles. A handle's `index` is
 * resizeSideIndex(sx, sy) (0..8 without the middle, 4).
 */
export const RESIZE_SIDES: readonly (readonly [number, number])[] = [
  [-1, -1],
  [-1, 0],
  [-1, 1],
  [0, -1],
  [0, 1],
  [1, -1],
  [1, 0],
  [1, 1],
];
export const resizeSideIndex = (sx: number, sy: number): number => (sx + 1) * 3 + (sy + 1);
export function resizeSideOf(index: number | undefined): [number, number] | null {
  if (index === undefined || !Number.isInteger(index) || index < 0 || index > 8 || index === 4) return null;
  return [Math.floor(index / 3) - 1, (index % 3) - 1];
}

/** A box's or a circle's box on the screen's axes (diagram units), when it is turned a whole quarter; else null. */
export function zoneBounds(z: DrillDiagramZone, area: AreaSpec): { x0: number; y0: number; x1: number; y1: number } | null {
  if (z.kind === 'line') return null;
  const rot = normDeg(z.rot ?? 0);
  if (rot % 90 !== 0) return null;
  const k = evenK(area);
  const [cx, cy] = zoneCentre(z);
  const across = rot % 180 === 0;
  // Turned a quarter, the box's own width runs down the screen (in y units: w / k) and its height across (h * k).
  const hx = across ? z.w / 2 : (z.h * k) / 2;
  const hy = across ? z.h / 2 : z.w / 2 / k;
  return { x0: cx - hx, y0: cy - hy, x1: cx + hx, y1: cy + hy };
}

/** Where the dragged edges may snap (diagram units): sorted lines on each axis and the distance. */
export interface EdgeSnap {
  xs: readonly number[];
  ys: readonly number[];
  tol: [number, number];
}

/**
 * A box's side or corner handle dragged to `at` (owner r13): that side follows the finger and the
 * opposite side stays where it is (a corner: both of its sides), never smaller than ZONE_MIN_SIZE and
 * never turned inside out. Works in the box's own (turned) frame. With `snap`, a box square to the
 * screen (turned a whole quarter or not at all) has its dragged edge pulled onto a line within the
 * distance - another area's edge or a pitch line - and the guides say which.
 */
export function resizeZoneSide(
  z: DrillDiagramZone,
  side: readonly [number, number],
  at: DiagramPoint,
  area: AreaSpec,
  snap: EdgeSnap | null = null,
): { zone: DrillDiagramZone; guides: AlignGuides | null } {
  if (z.kind === 'line') return { zone: z, guides: null };
  const [sx, sy] = side;
  const k = evenK(area);
  const [cx, cy] = zoneCentre(z);
  const rad = ((z.rot ?? 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  // The finger in the box's own frame (even units: y scaled as on the screen).
  const ex = at[0] - cx;
  const ey = (at[1] - cy) * k;
  const lx = ex * cos + ey * sin;
  const ly = -ex * sin + ey * cos;
  const hw = z.w / 2;
  const hh = (z.h * k) / 2;
  const span = (s: number, l: number, half: number, min: number, max: number): [number, number] => {
    if (s === 0) return [0, half * 2];
    // The fixed side at -s * half; the moving one where the finger is (at least `min` from it).
    const size = Math.min(max, Math.max(min, s * l + half));
    return [s * (size / 2 - half), size];
  };
  const [ox, w] = span(sx, lx, hw, ZONE_MIN_SIZE, PITCH_WIDTH);
  const [oy, hEven] = span(sy, ly, hh, ZONE_MIN_SIZE * k, PITCH_LENGTH * k);
  // The new centre: moved in the box's own frame, back onto the screen's axes.
  const ncx = cx + ox * cos - oy * sin;
  const ncy = cy + (ox * sin + oy * cos) / k;
  const h = hEven / k;
  let zone: DrillDiagramZone = { ...z, x: ncx - w / 2, y: ncy - h / 2, w, h };
  let guides: AlignGuides | null = null;
  const b = snap ? zoneBounds(zone, area) : null;
  if (snap && b) {
    // Which screen edges the handle moves: its own side turned with the box.
    const wx = Math.round(sx * cos - sy * sin);
    const wy = Math.round(sx * sin + sy * cos);
    const fit = (s: number, lo: number, hi: number, lines: readonly number[], tol: number, min: number): { lo: number; hi: number; g: number | null } => {
      if (s === 0) return { lo, hi, g: null };
      const edge = s > 0 ? hi : lo;
      const g = nearestWithin(lines as number[], edge, tol);
      if (g === null || (s > 0 ? g - lo : hi - g) < min - 1e-9) return { lo, hi, g: null };
      return s > 0 ? { lo, hi: g, g } : { lo: g, hi, g };
    };
    const across = normDeg(z.rot ?? 0) % 180 === 0;
    const fx = fit(wx, b.x0, b.x1, snap.xs, snap.tol[0], across ? ZONE_MIN_SIZE : ZONE_MIN_SIZE * k);
    const fy = fit(wy, b.y0, b.y1, snap.ys, snap.tol[1], across ? ZONE_MIN_SIZE : ZONE_MIN_SIZE / k);
    if (fx.g !== null || fy.g !== null) {
      guides = { x: fx.g, y: fy.g };
      const bw = fx.hi - fx.lo;
      const bh = fy.hi - fy.lo;
      const nw = across ? bw : bh * k;
      const nh = across ? bh : bw / k;
      zone = { ...zone, x: (fx.lo + fx.hi) / 2 - nw / 2, y: (fy.lo + fy.hi) / 2 - nh / 2, w: nw, h: nh };
    }
  }
  return { zone: { ...zone, x: round1(zone.x), y: round1(zone.y), w: round1(zone.w), h: round1(zone.h) }, guides };
}

/** Copies of the items a little down and right; returns the copies' refs (the new selection). */
export function duplicateItems(
  diagram: DrillDiagram,
  refs: readonly DiagramItemRef[],
): { ok: true; diagram: DrillDiagram; refs: DiagramItemRef[] } | { ok: false } {
  const valid = validRefs(diagram, refs);
  if (valid.length === 0) return { ok: false };
  for (const list of ['players', 'objects', 'arrows', 'zones', 'texts'] as const) {
    if (diagram[list].length + valid.filter((r) => r.list === list).length > CAP) return { ok: false };
  }
  if ((diagram.drawings ?? []).length + valid.filter((r) => r.list === 'drawings').length > TRAINING_LIMITS.DIAGRAM_DRAWINGS_MAX) {
    return { ok: false };
  }
  let d = diagram;
  const added: DiagramItemRef[] = [];
  for (const r of valid) {
    switch (r.list) {
      case 'players':
        added.push({ list: 'players', index: d.players.length });
        d = { ...d, players: [...d.players, { ...diagram.players[r.index], id: nextPlayerId(d.players) }] };
        break;
      case 'objects':
        added.push({ list: 'objects', index: d.objects.length });
        d = { ...d, objects: [...d.objects, { ...diagram.objects[r.index] }] };
        break;
      case 'arrows': {
        const a = diagram.arrows[r.index];
        added.push({ list: 'arrows', index: d.arrows.length });
        const copy: DrillDiagramArrow = { ...a, from: [a.from[0], a.from[1]], to: [a.to[0], a.to[1]] };
        if (a.via) copy.via = a.via.map((p): DiagramPoint => [p[0], p[1]]);
        d = { ...d, arrows: [...d.arrows, copy] };
        break;
      }
      case 'zones':
        added.push({ list: 'zones', index: d.zones.length });
        d = { ...d, zones: [...d.zones, { ...diagram.zones[r.index] }] };
        break;
      case 'texts':
        added.push({ list: 'texts', index: d.texts.length });
        d = { ...d, texts: [...d.texts, { ...diagram.texts[r.index] }] };
        break;
      case 'drawings': {
        const list = d.drawings ?? [];
        const s = (diagram.drawings ?? [])[r.index];
        added.push({ list: 'drawings', index: list.length });
        d = { ...d, drawings: [...list, { ...s, points: s.points.map((p): DiagramPoint => [p[0], p[1]]) }] };
        break;
      }
    }
  }
  // A copy starts free (owner r14: the copy of a locked item is the one the coach moves next).
  d = setLocked(d, added, false);
  const step = 4;
  return { ok: true, diagram: translateItems(d, added, step, step / evenK(diagram)), refs: added };
}

/** Points the align actions work on: players, things and texts. */
const POINT_LISTS: readonly DiagramList[] = ['players', 'objects', 'texts'];

export type AlignHow = 'row' | 'column' | 'spread';

/** Slack for the 0.1 rounding of stored points, so a press on an already lined-up set is a no-op. */
const ALIGN_EPS = 0.15;

/**
 * Places sorted values along one axis with at least `min` between neighbours (owner r11 bug:
 * toggling Riviin / Jonoon stacked everything on one point, because a row followed by a column
 * set both coordinates to the mean). Values already far enough apart are kept; otherwise they
 * are spread evenly over max(span, min gaps) around their middle, shifted to stay inside
 * [lo, hi] (and squeezed if even that does not fit).
 */
function spaceOut(sorted: readonly number[], min: number, lo: number, hi: number, even: boolean): number[] {
  const n = sorted.length;
  const first = sorted[0];
  const last = sorted[n - 1];
  const span = last - first;
  const need = min * (n - 1);
  const apartEnough = sorted.every((v, i) => i === 0 || v - sorted[i - 1] >= min - ALIGN_EPS);
  if (!even && apartEnough) return [...sorted];
  if (span >= need - ALIGN_EPS) return sorted.map((_, i) => first + (span * i) / (n - 1));
  const length = Math.min(need, hi - lo);
  let start = (first + last) / 2 - length / 2;
  start = Math.min(Math.max(start, lo), hi - length);
  return sorted.map((_, i) => start + (length * i) / (n - 1));
}

/**
 * Lines the selected players / things / texts up: `row` = the same height, `column` = the same
 * line across, `spread` = even gaps along the longer side. Every press is deterministic and
 * idempotent (the same press again changes nothing, no undo step) and never puts two items on
 * one point: along the line they keep at least ~1.5 disc widths apart.
 */
export function alignItems(diagram: DrillDiagram, refs: readonly DiagramItemRef[], how: AlignHow): DrillDiagram {
  const pts = validRefs(diagram, refs).filter((r) => POINT_LISTS.includes(r.list));
  if (pts.length < 2) return diagram;
  const at = pts.map((r, order) => ({ r, order, p: itemAnchor(diagram, r) }));
  const next = new Map<string, DiagramPoint>();
  const key = (r: DiagramItemRef) => `${r.list}:${r.index}`;
  const k = evenK(diagram);
  const radius = PITCH_WIDTH * DISC_SHARE[diagram.area] * (diagram.itemScale ?? 1);
  // The least gap along the line, in x units; on the y axis the same length on the screen.
  const minX = radius * 3;
  const minY = minX / k;
  const xs = at.map((x) => x.p[0]);
  const ys = at.map((x) => x.p[1]);
  const spanX = Math.max(...xs) - Math.min(...xs);
  const spanY = Math.max(...ys) - Math.min(...ys);
  // Which axis the items run along: a row runs across (x), a column down (y), spread the longer side.
  const axis: 0 | 1 = how === 'row' ? 0 : how === 'column' ? 1 : spanX >= spanY * k ? 0 : 1;
  const cross = axis === 0 ? 1 : 0;
  const sorted = [...at].sort((a, b) => a.p[axis] - b.p[axis] || a.p[cross] - b.p[cross] || a.order - b.order);
  const min = axis === 0 ? minX : minY;
  const extent = axis === 0 ? PITCH_WIDTH : PITCH_LENGTH;
  const margin = axis === 0 ? radius : radius / k;
  const along = spaceOut(
    sorted.map((x) => x.p[axis]),
    min,
    margin,
    extent - margin,
    how === 'spread',
  );
  const mean = how === 'spread' ? null : at.reduce((s, x) => s + x.p[cross], 0) / at.length;
  sorted.forEach((x, i) => {
    const c = mean ?? x.p[cross];
    next.set(key(x.r), axis === 0 ? [along[i], c] : [c, along[i]]);
  });
  const put =
    <I extends { x: number; y: number }>(list: DiagramList) =>
    (item: I, index: number): I => {
      const p = next.get(key({ list, index }));
      if (!p) return item;
      const [x, y] = clampPoint(p);
      return { ...item, x, y };
    };
  const moved = at.some(({ r, p }) => {
    const q = clampPoint(next.get(key(r))!);
    return q[0] !== p[0] || q[1] !== p[1];
  });
  if (!moved) return diagram;
  return {
    ...diagram,
    players: diagram.players.map(put('players')),
    objects: diagram.objects.map(put('objects')),
    texts: diagram.texts.map(put('texts')),
  };
}

/** Numbers the selected players 1, 2, 3 ... in the order they were placed. */
export function numberPlayers(diagram: DrillDiagram, refs: readonly DiagramItemRef[]): DrillDiagram {
  const idx = validRefs(diagram, refs)
    .filter((r) => r.list === 'players')
    .map((r) => r.index)
    .sort((a, b) => a - b);
  if (idx.length === 0) return diagram;
  const label = new Map(idx.map((i, n) => [i, String(n + 1)]));
  return { ...diagram, players: diagram.players.map((p, i) => (label.has(i) ? { ...p, label: label.get(i) } : p)) };
}

/**
 * Turning and mirroring a selection as one piece (owner r6d 2026-12-12): `rotate` turns it 90
 * degrees clockwise about the middle of its box, `mirrorX` flips it across the box's vertical
 * middle line, `mirrorY` across its horizontal one - all in the board's own axes (the editor maps
 * the screen's directions onto them for a turned display). The geometry is done in even units
 * (evenK), so a quarter turn looks like one on the screen of every area.
 */
export type SelectionTransform = 'rotate' | 'mirrorX' | 'mirrorY';

/**
 * The disc radius at the normal size, as a share of the board's width (the 68 m side), per area
 * (owner-approved r6c match style). The board draws its discs from it; in diagram units it is
 * PITCH_WIDTH times the share.
 */
export const DISC_SHARE: Record<DrillDiagramArea, number> = { half: 0.0354, full: 0.0402, grid: 0.0402, quarter: 0.0402, eighth: 0.0402 };

// ---------------------------------------------------------------------------
// Goals on a line (owner 2026-12-12): a goal or a small goal dropped near one of the area's lines
// snaps so its posts sit ON the line with the net facing out of the playing area.
// ---------------------------------------------------------------------------

/** The things that snap onto a line. */
export type GoalObjectType = 'goal' | 'goal_small';
export const isGoalObject = (t: DrillObjectType): t is GoalObjectType => t === 'goal' || t === 'goal_small';

/**
 * A goal's depth (posts to the back of the net) and width in disc radii at its normal size: the
 * shapes drawn in diagramShapes (ObjectShape) use these, so the snap, the drawing and the run-off
 * agree.
 */
export const GOAL_SHAPE_R: Record<GoalObjectType, { depth: number; width: number }> = {
  goal: { depth: 1.15, width: 4.6 },
  goal_small: { depth: 0.9, width: 2.4 },
};

/**
 * A goal's width in disc radii by its size (owner r17): the full-size goal (and a goal without a
 * size, as drawn before r17) GOAL_SHAPE_R.goal's 4.6; the 8v8 goal (5 x 2 m) and the small one
 * (3 x 2 m) narrower, in about the real goals' order (the marks are not to scale; a mini goal,
 * `goal_small`, stays the smallest). The depth is the same for every size, so a goal on a line
 * reaches the same run-off whatever its size.
 */
export const GOAL_SIZE_WIDTH_R: Record<GoalSize, number> = { full: 4.6, '8v8': 3.5, small: 2.7 };

/**
 * A goal's (or mini goal's) drawn depth and width in disc radii, by its type and size. On a futsal
 * drawing (`spec`, owner r18) a goal is the 3 x 2 m futsal goal to scale: as wide as the court's own
 * painted goal at the normal size, whatever its stored size.
 */
export function goalShapeOf(o: { type: GoalObjectType; goalSize?: GoalSize }, spec?: AreaSpec): { depth: number; width: number } {
  const base = GOAL_SHAPE_R[o.type];
  if (o.type === 'goal' && spec !== undefined && courtOfSpec(spec) === 'futsal') {
    return { depth: base.depth, width: metresToUnits(FUTSAL_GOAL_WIDTH_M, spec) / (DISC_SHARE[areaOf(spec)] * PITCH_WIDTH) };
  }
  return o.type === 'goal' && o.goalSize ? { depth: base.depth, width: GOAL_SIZE_WIDTH_R[o.goalSize] } : base;
}

/** The size a goal put down now gets (owner r17: juniors use portable goals; the 8v8 goal is the "big" one). */
export const NEW_GOAL_SIZE: GoalSize = '8v8';

/** The size a new goal gets on a sport's court (owner r18: on futsal the 3 x 2 m futsal goal). */
export const newGoalSize = (court: GameType): GoalSize => (court === 'futsal' ? 'small' : NEW_GOAL_SIZE);

/** The futsal goal's width (owner r18): every goal on a futsal drawing is the 3 x 2 m goal, drawn to scale. */
export const FUTSAL_GOAL_WIDTH_M = 3;

/** A new bench's length in even units on this area (BENCH_NEW_M metres, within a gate's bounds). */
export const benchNewWidth = (spec: AreaSpec): number => round1(Math.min(PITCH_WIDTH, Math.max(GATE_W_MIN, metresToUnits(BENCH_NEW_M, spec))));

/**
 * A line a goal can sit on, in diagram units: `axis` 'y' = a line across (y = at), 'x' = along
 * (x = at). `rot` is the turn that faces the net OUT of the area (a goal at rot 0 has its net up,
 * its posts down: diagramShapes). The full pitch's halfway line is inside the area: its goal faces
 * the side it was put on (`rot` 'side').
 */
export interface GoalLine {
  axis: 'x' | 'y';
  at: number;
  rot: number | 'side';
  /** Which edge of the board (the run-off it needs); 'mid' = the full pitch's halfway line. */
  edge: 'top' | 'bottom' | 'left' | 'right' | 'mid';
}

/**
 * The lines of an area a goal snaps onto. Every area's four outer lines are its board's edges (in
 * diagram units: the goal line / touchlines / halfway line of a half or a quarter, the quarter's
 * cut edge, the grid square's edge); a full pitch also has its halfway line.
 */
export function goalLines(area: DrillDiagramArea): GoalLine[] {
  const lines: GoalLine[] = [
    { axis: 'y', at: 0, rot: 0, edge: 'top' },
    { axis: 'y', at: PITCH_LENGTH, rot: 180, edge: 'bottom' },
    { axis: 'x', at: 0, rot: 270, edge: 'left' },
    { axis: 'x', at: PITCH_WIDTH, rot: 90, edge: 'right' },
  ];
  if (area === 'full') lines.push({ axis: 'y', at: PITCH_LENGTH / 2, rot: 'side', edge: 'mid' });
  return lines;
}

/** A goal's depth on the board in even units (x units; a y distance times evenK) at its size. */
export function goalDepthUnits(type: GoalObjectType, area: DrillDiagramArea, scale: number): number {
  return DISC_SHARE[area] * PITCH_WIDTH * GOAL_SHAPE_R[type].depth * scale;
}

/**
 * How near a line (from the goal's point, even units) a dropped goal snaps onto it: its depth and a
 * quarter more (~4 px past the depth on the editor's board, where a goal is ~15-17 px deep at the
 * normal size; it grows with the goal's size). A goal let go on the line, over it or touching it
 * snaps; one with a clear gap of grass between it and the line stays where it is.
 */
export const GOAL_SNAP_DEPTHS = 1.25;

const onLine = (o: { x: number; y: number }, l: GoalLine): boolean => Math.abs((l.axis === 'y' ? o.y : o.x) - l.at) < 0.05;

/**
 * The line a goal sits on with its posts (drawn so: the net outside the line), or null. A goal is on
 * a line when its point lies on it and it faces the line's outward way (rot 0 / 180 either way on
 * the full pitch's halfway line). Stored data needs nothing new: a goal at y 0 with rot 0 (the
 * default) is on the top line.
 */
export function goalOnLine(o: Pick<DrillDiagramObject, 'type' | 'x' | 'y' | 'rot'>, area: DrillDiagramArea): (GoalLine & { rot: number }) | null {
  if (!isGoalObject(o.type)) return null;
  const rot = normDeg(o.rot ?? 0);
  for (const l of goalLines(area)) {
    if (!onLine(o, l)) continue;
    if (l.rot === 'side' ? rot === 0 || rot === 180 : rot === l.rot) return { ...l, rot };
  }
  return null;
}

/**
 * A goal near a line put onto it: its posts on the line (the point's coordinate across the line set
 * to the line), the net facing out (rot set). The nearest line within GOAL_SNAP_DEPTHS of its depth;
 * none near: the goal as it is. `scale` = the drawing's size times the goal's own.
 */
export function snapGoalToLine<O extends DrillDiagramObject>(o: O, area: AreaSpec, scale: number): O {
  if (!isGoalObject(o.type)) return o;
  const k = evenK(area);
  const reach = GOAL_SNAP_DEPTHS * goalDepthUnits(o.type, areaOf(area), scale);
  let best: { l: GoalLine; d: number } | null = null;
  for (const l of goalLines(areaOf(area))) {
    const d = l.axis === 'y' ? Math.abs(o.y - l.at) * k : Math.abs(o.x - l.at);
    if (d <= reach && (!best || d < best.d)) best = { l, d };
  }
  if (!best) return o;
  const { l } = best;
  // On the full pitch's halfway line the goal stays on the side it was put on (its net that way).
  const rot = l.rot === 'side' ? (o.y < l.at ? 0 : o.y > l.at ? 180 : normDeg(o.rot ?? 0) === 180 ? 180 : 0) : l.rot;
  // Along the line the whole goal stays on it (its posts not past a corner), when it fits.
  const halfW = (DISC_SHARE[areaOf(area)] * PITCH_WIDTH * goalShapeOf({ type: o.type, goalSize: o.goalSize }, area).width * scale) / 2;
  const along = (v: number, len: number, half: number) => (2 * half < len ? Math.min(len - half, Math.max(half, v)) : v);
  const [x, y] = clampPoint(l.axis === 'y' ? [along(o.x, PITCH_WIDTH, halfW), l.at] : [l.at, along(o.y, PITCH_LENGTH, halfW / k)]);
  return withRot({ ...o, x, y }, rot);
}

/** The way a goal's net faces at this turn (unit vector on the board: rot 0 = up). */
export const goalOutward = (rot: number): DiagramPoint => {
  const rad = (rot * Math.PI) / 180;
  return [Math.round(Math.sin(rad) * 1e6) / 1e6, Math.round(-Math.cos(rad) * 1e6) / 1e6];
};

/**
 * Where a goal is drawn round (board px): a goal on a line has its POSTS at its point and its net
 * outside, so its middle is half its depth out; any other thing: its point. `rPx` = its disc radius
 * on this board at its size.
 */
export function goalDrawnCentre(o: Pick<DrillDiagramObject, 'type' | 'x' | 'y' | 'rot'>, area: DrillDiagramArea, at: DiagramPoint, rPx: number): DiagramPoint {
  const l = goalOnLine(o, area);
  if (!l || !isGoalObject(o.type)) return at;
  const [ux, uy] = goalOutward(l.rot);
  const half = (GOAL_SHAPE_R[o.type].depth * rPx) / 2;
  return [at[0] + ux * half, at[1] + uy * half];
}

/** The object at `index` snapped onto a line (a goal near one), the rest as they are. */
export function snapGoalAt(d: DrillDiagram, index: number): DrillDiagram {
  const o = d.objects[index];
  if (!o || !isGoalObject(o.type)) return d;
  const next = snapGoalToLine(o, d, itemScaleOf(d) * ownScale(o));
  return next === o ? d : { ...d, objects: d.objects.map((x, i) => (i === index ? next : x)) };
}

/**
 * How far past the lines (in disc radii, at the drawing's sizes) the goals on each edge reach - the
 * net and the selection outline round it (GOAL_SELECTION_PAD_R) - so the editor can keep that much
 * grass there. 0 where no goal sits on that edge (the full pitch's halfway line needs none).
 */
export const GOAL_SELECTION_PAD_R = 0.35;
export function goalEdgeReach(d: DrillDiagram): { top: number; bottom: number; left: number; right: number } {
  const out = { top: 0, bottom: 0, left: 0, right: 0 };
  const k = itemScaleOf(d);
  for (const o of d.objects) {
    const l = goalOnLine(o, d.area);
    if (!l || l.edge === 'mid' || !isGoalObject(o.type)) continue;
    const reach = (GOAL_SHAPE_R[o.type].depth + GOAL_SELECTION_PAD_R) * k * ownScale(o);
    out[l.edge] = Math.max(out[l.edge], reach);
  }
  return out;
}

/**
 * How far from a player's middle a point still counts as "on" or "at the feet of" that player, in
 * even units (evenK): the disc and the ball beside it (an arrow drawn from a player starts at its
 * middle; a ball at the feet sits just outside the disc).
 */
export const ATTACH_REACH = 1.8;

/** A disc's radius on this drawing (x units) at its normal size and the player's own size. */
const discUnits = (d: DrillDiagram, p?: { scale?: number }): number =>
  PITCH_WIDTH * (DISC_SHARE[d.area] ?? DISC_SHARE.half) * itemScaleOf(d) * (p ? ownScale(p) : 1);

/**
 * Where a ball at this player's feet sits (concept mode, Issue #1270): just off the disc, up and to
 * the right, as the Pelikirja's board draws a holder's ball.
 */
export function ballFeetSpot(d: DrillDiagram, p: Pick<DrillDiagramPlayer, 'x' | 'y' | 'scale'>): DiagramPoint {
  const r = discUnits(d, p) * 0.9;
  return clampPoint([p.x + r, p.y - r / evenK(d)]);
}

/** The player a ball at `pt` belongs to: the nearest one whose feet it is at (within ATTACH_REACH discs), else null. */
export function ballHolderAt(d: DrillDiagram, pt: DiagramPoint): DrillDiagramPlayer | null {
  const k = evenK(d);
  let best: DrillDiagramPlayer | null = null;
  let bestDist = Infinity;
  for (const p of d.players) {
    const dist = Math.hypot(pt[0] - p.x, (pt[1] - p.y) * k);
    if (dist <= discUnits(d, p) * ATTACH_REACH && dist < bestDist) {
      best = p;
      bestDist = dist;
    }
  }
  return best;
}

/**
 * Whose ball it is (concept mode): the player at whose feet it sits exactly (where the editor puts a
 * holder's ball), else the nearest within reach (ballHolderAt). With two players close together, the
 * feet spot tells them apart.
 */
export function ballOwnerAt(d: DrillDiagram, pt: DiagramPoint): DrillDiagramPlayer | null {
  const exact = d.players.find((p) => {
    const [fx, fy] = ballFeetSpot(d, p);
    return Math.abs(fx - pt[0]) <= 0.15 && Math.abs(fy - pt[1]) <= 0.15;
  });
  return exact ?? ballHolderAt(d, pt);
}

/** These balls (object indexes) moved onto their holders' feet, when they have one (concept mode). */
export function settleBalls(d: DrillDiagram, indexes: readonly number[]): DrillDiagram {
  let objects = d.objects;
  for (const i of indexes) {
    const o = objects[i];
    if (!o || o.type !== 'ball') continue;
    const holder = ballHolderAt(d, [o.x, o.y]);
    if (!holder) continue;
    const [x, y] = ballFeetSpot(d, holder);
    if (x === o.x && y === o.y) continue;
    objects = objects.map((obj, j) => (j === i ? { ...obj, x, y } : obj));
  }
  return objects === d.objects ? d : { ...d, objects };
}

/**
 * What a turn or a mirror takes along with the selected players (owner r6d follow-up 2026-12-12):
 * - `whole`: items that move with the group as if selected - an arrow or a line that starts on a
 *   selected player; an arrow that ends on one and starts on the group too (a selected item or
 *   one of these); a ball at a selected player's feet.
 * - `ends`: arrows that start elsewhere (an unselected item, open grass) and end on a selected
 *   player - only their end follows the player, so the arrow stays attached and its start stays.
 * Arrows store no source id (an arrow end snaps onto a player's middle), so "on a player" is a
 * point within ATTACH_REACH discs of the player's middle.
 */
export function selectionCompanions(diagram: DrillDiagram, refs: readonly DiagramItemRef[]): { whole: DiagramItemRef[]; ends: number[] } {
  const valid = validRefs(diagram, refs);
  const whole: DiagramItemRef[] = [];
  const ends: number[] = [];
  const players = valid.filter((r) => r.list === 'players').map((r) => diagram.players[r.index]);
  if (players.length === 0) return { whole, ends };
  const k = evenK(diagram);
  const disc = PITCH_WIDTH * (DISC_SHARE[diagram.area] ?? DISC_SHARE.half) * itemScaleOf(diagram);
  const near = (pt: DiagramPoint, x: number, y: number, scale: number) => Math.hypot(pt[0] - x, (pt[1] - y) * k) <= disc * scale * ATTACH_REACH;
  const onPlayer = (pt: DiagramPoint) => players.some((p) => near(pt, p.x, p.y, ownScale(p)));
  // (c) a ball at a selected player's feet.
  diagram.objects.forEach((o, index) => {
    const ref: DiagramItemRef = { list: 'objects', index };
    if (o.type === 'ball' && !hasRef(valid, ref) && onPlayer([o.x, o.y])) whole.push(ref);
  });
  /** A point on the group: a selected player, or a selected / carried thing (a ball passed on). */
  const groupThings = [...valid, ...whole].filter((r) => r.list === 'objects').map((r) => diagram.objects[r.index]);
  const onGroup = (pt: DiagramPoint) => onPlayer(pt) || groupThings.some((o) => near(pt, o.x, o.y, ownScale(o)));
  diagram.arrows.forEach((a, index) => {
    const ref: DiagramItemRef = { list: 'arrows', index };
    if (hasRef(valid, ref)) return;
    // (a) from a selected player; (b) ends on one and starts on the group.
    if (onPlayer(a.from) || (onPlayer(a.to) && onGroup(a.from))) whole.push(ref);
    // An arrow from elsewhere to a selected player: its end follows.
    else if (onPlayer(a.to)) ends.push(index);
  });
  // A line drawn from a selected player goes along too.
  diagram.zones.forEach((z, index) => {
    const ref: DiagramItemRef = { list: 'zones', index };
    if (z.kind === 'line' && !hasRef(valid, ref) && onPlayer([z.x, z.y])) whole.push(ref);
  });
  return { whole, ends };
}

export type TransformResult = { ok: true; diagram: DrillDiagram } | { ok: false; reason: 'empty' | 'tooBig' };

/**
 * The selection turned or mirrored (see SelectionTransform). What moves: every position, an
 * arrow's ends and waypoints (a mirrored arrow's bend changes side), a line's ends, a pen
 * stroke's points. What stays upright: players, discs, cones and the like, numbers and texts.
 * The equipment that has a facing (goals, mannequins, ladders, hurdles: `rot`) turns or mirrors
 * with the group; a box area (rectangle, circle) swaps its width and height for a quarter turn,
 * so an axis-aligned one stays axis-aligned.
 *
 * Kept on the board: the turned group is moved as a whole back inside the pitch (its shape is
 * never squeezed). A group too long to fit across the pitch once turned is refused
 * (`tooBig`) and nothing changes - the editor says so. A mirror stays inside its own box.
 */
export function transformSelection(diagram: DrillDiagram, refs: readonly DiagramItemRef[], how: SelectionTransform): TransformResult {
  const picked = validRefs(diagram, refs);
  if (picked.length === 0) return { ok: false, reason: 'empty' };
  // The selected players' arrows and ball go along (and count in the box, so the shape holds).
  const companions = selectionCompanions(diagram, picked);
  const valid = [...picked, ...companions.whole];
  const endsOnly = new Set(companions.ends);
  const k = evenK(diagram);
  const b = bounds(diagram, valid);
  // The box in even units and its middle.
  const cx = (b.minX + b.maxX) / 2;
  const cy = ((b.minY + b.maxY) / 2) * k;
  const halfW = (b.maxX - b.minX) / 2;
  const halfH = ((b.maxY - b.minY) * k) / 2;
  const boardW = PITCH_WIDTH;
  const boardH = PITCH_LENGTH * k;
  // The box after the change (a quarter turn swaps its sides) and the shift that keeps it on the board.
  const [nw, nh] = how === 'rotate' ? [halfH, halfW] : [halfW, halfH];
  const EPS = 1e-6;
  if (2 * nw > boardW + EPS || 2 * nh > boardH + EPS) return { ok: false, reason: 'tooBig' };
  const sx = Math.min(boardW - (cx + nw), Math.max(-(cx - nw), 0));
  const sy = Math.min(boardH - (cy + nh), Math.max(-(cy - nh), 0));
  /** A point (diagram units) through the change and the shift, back in diagram units on the board. */
  const map = ([x, y]: DiagramPoint): DiagramPoint => {
    const ex = x - cx;
    const ey = y * k - cy;
    let nx: number;
    let ny: number;
    if (how === 'rotate') {
      // Clockwise on the screen (y runs down): right -> down.
      nx = cx - ey;
      ny = cy + ex;
    } else if (how === 'mirrorX') {
      nx = cx - ex;
      ny = cy + ey;
    } else {
      nx = cx + ex;
      ny = cy - ey;
    }
    return clampPoint([nx + sx, (ny + sy) / k]);
  };
  /** A facing (degrees clockwise) through the change. */
  const turnRot = (rot: number | undefined): number => {
    const r = rot ?? 0;
    if (how === 'rotate') return r + 90;
    return how === 'mirrorX' ? -r : 180 - r;
  };
  const pick = (list: DiagramList) => new Set(valid.filter((r) => r.list === list).map((r) => r.index));
  const P = pick('players');
  const O = pick('objects');
  const A = pick('arrows');
  const Z = pick('zones');
  const T = pick('texts');
  const D = pick('drawings');
  const at = <I extends { x: number; y: number }>(item: I): I => {
    const [x, y] = map([item.x, item.y]);
    return { ...item, x, y };
  };
  const mirror = how !== 'rotate';
  const next: DrillDiagram = {
    ...diagram,
    players: P.size ? diagram.players.map((p, i) => (P.has(i) ? at(p) : p)) : diagram.players,
    objects: O.size
      ? diagram.objects.map((o, i) => {
          if (!O.has(i)) return o;
          const moved = at(o);
          return ROTATABLE_OBJECTS.includes(o.type) ? withRot(moved, turnRot(o.rot)) : moved;
        })
      : diagram.objects,
    // Texts stay upright (their own turn is kept).
    texts: T.size ? diagram.texts.map((t, i) => (T.has(i) ? at(t) : t)) : diagram.texts,
    arrows: A.size || endsOnly.size
      ? diagram.arrows.map((a, i) => {
          // Only the end follows the player it points at.
          if (endsOnly.has(i)) return { ...a, to: map(a.to) };
          if (!A.has(i)) return a;
          const out: DrillDiagramArrow = { ...a, from: map(a.from), to: map(a.to) };
          if (a.via) out.via = a.via.map(map);
          // A mirror turns the curve's side over (a turn keeps it: the bend is relative to the arrow).
          if (mirror && a.bend !== undefined && a.bend !== 0) out.bend = -a.bend;
          return out;
        })
      : diagram.arrows,
    zones: Z.size
      ? diagram.zones.map((z, i) => {
          if (!Z.has(i)) return z;
          if (z.kind === 'line') {
            const [x, y] = map([z.x, z.y]);
            const [x2, y2] = map([z.x2, z.y2]);
            return { ...z, x, y, x2, y2 };
          }
          const [mx, my] = map(zoneCentre(z));
          // A quarter turn swaps the sides (in even units); a mirror turns a tilted box the other way.
          const w = how === 'rotate' ? round1(Math.min(PITCH_WIDTH, z.h * k)) : z.w;
          const h = how === 'rotate' ? round1(Math.min(PITCH_LENGTH, z.w / k)) : z.h;
          const box = { ...z, x: round1(Math.max(0, Math.min(PITCH_WIDTH - w, mx - w / 2))), y: round1(Math.max(0, Math.min(PITCH_LENGTH - h, my - h / 2))), w, h };
          return mirror && z.rot ? withRot(box, -z.rot) : box;
        })
      : diagram.zones,
  };
  if (D.size) next.drawings = (diagram.drawings ?? []).map((s, i) => (D.has(i) ? { ...s, points: s.points.map(map) } : s));
  return { ok: true, diagram: next };
}

// ---------------------------------------------------------------------------
// Routes (an arrow through waypoints) and pen strokes: smooth curves through
// points. Uniform Catmull-Rom turned into cubic Béziers: the curve passes
// through every point, and as it is affine the same curve comes out in
// diagram units and in board pixels (the board maps with a plain scale).
// ---------------------------------------------------------------------------

/** An arrow's route: its start, its waypoints, its end. */
export const routePoints = (a: Pick<DrillDiagramArrow, 'from' | 'to' | 'via'>): DiagramPoint[] => [a.from, ...(a.via ?? []), a.to];

/** The arrow runs through waypoints (a route), not along a single bend. */
export const hasVia = (a: Pick<DrillDiagramArrow, 'via'>): boolean => (a.via?.length ?? 0) > 0;

/** A cubic Bézier piece: start, two control points, end. */
export type Bezier = [DiagramPoint, DiagramPoint, DiagramPoint, DiagramPoint];

/** The smooth curve through the points as Bézier pieces (one per gap; the ends' tangents point at their neighbours). */
export function smoothBeziers(points: readonly DiagramPoint[]): Bezier[] {
  const out: Bezier[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? points[i + 1];
    out.push([
      p1,
      [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6],
      [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6],
      p2,
    ]);
  }
  return out;
}

export function bezierPoint([a, b, c, d]: Bezier, t: number): DiagramPoint {
  const u = 1 - t;
  const w0 = u * u * u;
  const w1 = 3 * u * u * t;
  const w2 = 3 * u * t * t;
  const w3 = t * t * t;
  return [w0 * a[0] + w1 * b[0] + w2 * c[0] + w3 * d[0], w0 * a[1] + w1 * b[1] + w2 * c[1] + w3 * d[1]];
}

const segLen = (a: DiagramPoint, b: DiagramPoint): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** The smooth curve through the points as short straight pieces, about `step` long (4..64 per gap). */
export function smoothPolyline(points: readonly DiagramPoint[], step: number): DiagramPoint[] {
  if (points.length < 2) return points.map((p): DiagramPoint => [p[0], p[1]]);
  const out: DiagramPoint[] = [[points[0][0], points[0][1]]];
  for (const b of smoothBeziers(points)) {
    const approx = segLen(b[0], b[1]) + segLen(b[1], b[2]) + segLen(b[2], b[3]);
    const n = Math.max(4, Math.min(64, Math.ceil(approx / Math.max(0.5, step))));
    for (let j = 1; j <= n; j++) out.push(bezierPoint(b, j / n));
  }
  return out;
}

const f1 = (n: number) => n.toFixed(1);

/** An SVG path of the smooth curve through the points (a pen stroke). */
export function smoothPathD(points: readonly DiagramPoint[]): string {
  if (points.length === 0) return '';
  let d = `M${f1(points[0][0])} ${f1(points[0][1])}`;
  for (const [, c1, c2, e] of smoothBeziers(points)) d += ` C${f1(c1[0])} ${f1(c1[1])} ${f1(c2[0])} ${f1(c2[1])} ${f1(e[0])} ${f1(e[1])}`;
  return d;
}

export function polylineLength(poly: readonly DiagramPoint[]): number {
  let total = 0;
  for (let i = 1; i < poly.length; i++) total += segLen(poly[i - 1], poly[i]);
  return total;
}

/**
 * A path's length in metres (owner r14: an arrow's length while it is drawn or shaped): the path in
 * board px, `metres` = metres per px across and along (trainingPitch metresPerPx, the area labels'
 * model). A curve or a route counts along its curve.
 */
export function pathMetres(poly: readonly DiagramPoint[], [mx, my]: readonly [number, number]): number {
  let total = 0;
  for (let i = 1; i < poly.length; i++) total += Math.hypot((poly[i][0] - poly[i - 1][0]) * mx, (poly[i][1] - poly[i - 1][1]) * my);
  return total;
}

/** The point `s` along the polyline and the unit direction there (clamped to its ends). */
export function pointAlong(poly: readonly DiagramPoint[], s: number): { p: DiagramPoint; dir: DiagramPoint } {
  let left = Math.max(0, s);
  let dir: DiagramPoint = [1, 0];
  for (let i = 1; i < poly.length; i++) {
    const len = segLen(poly[i - 1], poly[i]);
    if (len === 0) continue;
    dir = [(poly[i][0] - poly[i - 1][0]) / len, (poly[i][1] - poly[i - 1][1]) / len];
    if (left <= len) return { p: [poly[i - 1][0] + dir[0] * left, poly[i - 1][1] + dir[1] * left], dir };
    left -= len;
  }
  const last = poly[poly.length - 1] ?? [0, 0];
  return { p: [last[0], last[1]], dir };
}

/** The polyline up to `s` along it. */
export function polylineTo(poly: readonly DiagramPoint[], s: number): DiagramPoint[] {
  const out: DiagramPoint[] = poly.length ? [poly[0]] : [];
  let left = s;
  for (let i = 1; i < poly.length; i++) {
    const len = segLen(poly[i - 1], poly[i]);
    if (left <= len) {
      if (len > 0) out.push(pointAlong([poly[i - 1], poly[i]], left).p);
      return out;
    }
    out.push(poly[i]);
    left -= len;
  }
  return out;
}

/**
 * A route arrow drawn in board pixels: the smooth curve through its points
 * (`pts`, already in pixels), stopped `shorten` short of the end so the head
 * is not hidden under a disc. A dribble zigzags along the curve, then runs
 * straight into the head, as the straight dribble does. `dir` is the curve's
 * direction at the head (the head lies along it); `mid` is the middle of the
 * route (the order badge).
 */
export function routeGeometry(
  pts: readonly DiagramPoint[],
  kind: ArrowTool,
  unit: number,
  shorten: number,
  /** The head's length (px): a dribble's straight lead-in is kept at least this long (arrowShaft). */
  head = 0,
): { d: string; end: DiagramPoint; dir: DiagramPoint; mid: DiagramPoint } {
  const poly = smoothPolyline(pts, 3);
  const total = polylineLength(poly);
  const cut = Math.min(shorten, total * 0.35);
  const reach = total - cut;
  const body = polylineTo(poly, reach);
  const { p: end, dir } = pointAlong(poly, reach);
  const mid = pointAlong(poly, total / 2).p;
  const start = poly[0] ?? end;
  let d = `M${f1(start[0])} ${f1(start[1])}`;
  if (kind === 'drib') {
    // A wave along the curve (whole half-waves of the straight dribble's size), then a
    // straight lead-in for the head. Sampled finely so it stays even round tight turns.
    // (Owner r13: at least the head's length plus a little, so the shaft that stops at the head's
    // base ends straight along it - the wave never runs into the head.)
    const lead = Math.max(Math.min(reach * 0.25, unit * 3.2), Math.min(head * 1.25, reach * 0.5));
    const zig = reach - lead;
    const amp = unit * 0.9;
    const halves = Math.max(2, Math.round(zig / (unit * 2.4)));
    const steps = Math.max(halves * 6, Math.ceil(zig / 1.5));
    for (let i = 1; i <= steps; i++) {
      const s = (i / steps) * zig;
      const at = pointAlong(body, s);
      const off = amp * Math.sin((Math.PI * halves * s) / Math.max(zig, 1e-6));
      d += ` L${f1(at.p[0] - at.dir[1] * off)} ${f1(at.p[1] + at.dir[0] * off)}`;
    }
  } else {
    for (let i = 1; i < body.length - 1; i++) d += ` L${f1(body[i][0])} ${f1(body[i][1])}`;
  }
  d += ` L${f1(end[0])} ${f1(end[1])}`;
  return { d, end, dir, mid };
}

/** The numbers of a path made by arrowGeometry / routeGeometry ("M x y L x y ...", "M x y Q cx cy x y"). */
const pathNumbers = (d: string): number[] => (d.match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g) ?? []).map(Number);

/**
 * An arrow's shaft for a head `head` px long (owner r13: at a high zoom the shaft's round cap poked
 * past the head's tip and its line ran through the head). The path `d` (an arrow's, from
 * arrowGeometry or routeGeometry, its end at the head's tip `end`, arriving along `dir`) is stopped
 * where the head begins: it follows its own curve to `head` px short of the tip, then runs onto the
 * middle of the head's base. The round cap there lies inside the head. Returns '' when the arrow is
 * too short for a shaft (the head alone), and the shaft's length (a dashed shaft ends on a dash).
 */
export function arrowShaft(d: string, end: DiagramPoint, dir: DiagramPoint, head: number): { d: string; len: number } {
  const n = pathNumbers(d);
  if (n.length < 4) return { d: '', len: 0 };
  const start: DiagramPoint = [n[0], n[1]];
  let poly: DiagramPoint[];
  if (/Q/.test(d) && n.length >= 6) {
    // The quadratic sampled finely (its own curve, as drawn).
    const c: DiagramPoint = [n[2], n[3]];
    const e: DiagramPoint = [n[4], n[5]];
    poly = Array.from({ length: 33 }, (_, i) => {
      const t = i / 32;
      const u = 1 - t;
      return [u * u * start[0] + 2 * u * t * c[0] + t * t * e[0], u * u * start[1] + 2 * u * t * c[1] + t * t * e[1]] as DiagramPoint;
    });
  } else {
    poly = [];
    for (let i = 0; i + 1 < n.length; i += 2) poly.push([n[i], n[i + 1]]);
  }
  const total = polylineLength(poly);
  const base: DiagramPoint = [end[0] - dir[0] * head, end[1] - dir[1] * head];
  if (total <= head + 0.5) return { d: '', len: 0 };
  // Along the path to `head` short of its end, then onto the base (nothing past the base). Only the
  // path's last stretch is trimmed: a route that turns back (a slalom ending in a U-turn) has earlier
  // points "past" the base along the head's direction, and dropping those drew a straight line through
  // the cones (owner r16, dribble_slalom).
  const ahead = (p: DiagramPoint) => (p[0] - base[0]) * dir[0] + (p[1] - base[1]) * dir[1];
  const body = polylineTo(poly, total - head);
  while (body.length > 1 && ahead(body[body.length - 1]) >= 0) body.pop();
  const last = body[body.length - 1];
  const pts = Math.hypot(last[0] - base[0], last[1] - base[1]) < 0.05 ? [...body.slice(0, -1), base] : [...body, base];
  let out = `M${f1(pts[0][0])} ${f1(pts[0][1])}`;
  for (let i = 1; i < pts.length; i++) out += ` L${f1(pts[i][0])} ${f1(pts[i][1])}`;
  return { d: out, len: polylineLength(pts) };
}

/** The dash offset that makes a dashed line `len` long end at the end of a whole dash (at the head). */
export function dashEndOffset(len: number, dash: readonly number[]): number {
  if (dash.length < 2) return 0;
  const period = dash.reduce((a, b) => a + b, 0);
  if (!(period > 0)) return 0;
  const into = ((len % period) + period) % period;
  return (((dash[0] - into) % period) + period) % period;
}

/** Diagram units -> even units (y scaled as on screen) and back. */
const toEven = (p: DiagramPoint, k: number): DiagramPoint => [p[0], p[1] * k];

/** An old single bend as one waypoint on the middle of its curve (the arrow keeps its look closely). */
export function bendToVia(a: DrillDiagramArrow, area: AreaSpec): DrillDiagramArrow {
  if (a.bend === undefined) return a;
  const { bend: _b, ...rest } = a;
  if (hasVia(a) || a.bend === 0) return rest;
  return { ...rest, via: [clampPoint(arrowMiddle(a, area))] };
}

/**
 * Where a new waypoint at `at` goes in the route: in the gap whose curve runs
 * nearest to it. Returns the arrow with the waypoint (an old bend becomes a
 * waypoint first) and the new waypoint's index; null when the route is full.
 */
export function insertVia(a: DrillDiagramArrow, at: DiagramPoint, area: AreaSpec): { arrow: DrillDiagramArrow; index: number } | null {
  const base = bendToVia(a, area);
  const via = base.via ?? [];
  if (via.length >= TRAINING_LIMITS.DIAGRAM_VIA_MAX) return null;
  const k = evenK(area);
  const pts = routePoints(base).map((p) => toEven(p, k));
  const tap = toEven(at, k);
  let best = 0;
  let bestD = Infinity;
  smoothBeziers(pts).forEach((b, i) => {
    const line: DiagramPoint[] = [];
    for (let j = 0; j <= 16; j++) line.push(bezierPoint(b, j / 16));
    for (let j = 1; j < line.length; j++) {
      const dd = distToSegment(tap, line[j - 1], line[j]);
      if (dd < bestD) {
        bestD = dd;
        best = i;
      }
    }
  });
  const next = [...via.slice(0, best), clampPoint(at), ...via.slice(best)];
  return { arrow: { ...base, via: next }, index: best };
}

/** The waypoint `index` moved to the point. */
export function moveVia(a: DrillDiagramArrow, index: number, at: DiagramPoint): DrillDiagramArrow {
  if (!a.via || index < 0 || index >= a.via.length) return a;
  return { ...a, via: a.via.map((p, i) => (i === index ? clampPoint(at) : p)) };
}

/** The waypoint `index` taken out (the last one out: an ordinary straight arrow). */
export function removeVia(a: DrillDiagramArrow, index: number): DrillDiagramArrow {
  if (!a.via || index < 0 || index >= a.via.length) return a;
  const { via: _v, ...rest } = a;
  const via = a.via.filter((_, i) => i !== index);
  return via.length ? { ...rest, via } : rest;
}

/**
 * Ramer-Douglas-Peucker: the fewest points that keep the line within
 * `epsilon` of the original (the ends always stay).
 */
export function simplifyLine(points: readonly DiagramPoint[], epsilon: number): DiagramPoint[] {
  if (points.length <= 2) return points.map((p): DiagramPoint => [p[0], p[1]]);
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let far = -1;
    let farD = epsilon;
    for (let i = a + 1; i < b; i++) {
      const dd = distToSegment(points[i], points[a], points[b]);
      if (dd > farD) {
        farD = dd;
        far = i;
      }
    }
    if (far >= 0) {
      keep[far] = true;
      stack.push([a, far], [far, b]);
    }
  }
  return points.filter((_, i) => keep[i]).map((p): DiagramPoint => [p[0], p[1]]);
}

/** Below this length (even units) a stroke is a tap, not a line. */
const STROKE_MIN = 1.5;

/**
 * A finger's path as a pen stroke: smoothed (a light moving average takes the
 * shake out), simplified (RDP, in even units so the screen's proportions
 * count), clamped onto the board and rounded. Never more than
 * DIAGRAM_STROKE_POINTS_MAX points; null for a tap.
 */
export function strokeFromPath(raw: readonly DiagramPoint[], area: AreaSpec): DiagramPoint[] | null {
  const k = evenK(area);
  const pts = raw.map((p) => toEven(clampPoint(p), k));
  if (pts.length < 2 || polylineLength(pts) < STROKE_MIN) return null;
  const smooth = pts.map((p, i): DiagramPoint => {
    if (i === 0 || i === pts.length - 1) return p;
    const a = pts[i - 1];
    const c = pts[i + 1];
    return [(a[0] + 2 * p[0] + c[0]) / 4, (a[1] + 2 * p[1] + c[1]) / 4];
  });
  let eps = 0.4;
  let out = simplifyLine(smooth, eps);
  while (out.length > TRAINING_LIMITS.DIAGRAM_STROKE_POINTS_MAX) {
    eps *= 1.6;
    out = simplifyLine(smooth, eps);
  }
  const back = out.map(([x, y]) => clampPoint([x, y / k]));
  // Rounding may fold neighbours onto one spot: keep each spot once.
  const unique = back.filter((p, i) => i === 0 || p[0] !== back[i - 1][0] || p[1] !== back[i - 1][1]);
  return unique.length >= 2 ? unique : null;
}

/** Adds a pen stroke (the list is capped at DIAGRAM_DRAWINGS_MAX). */
export function addDrawing(
  diagram: DrillDiagram,
  points: readonly DiagramPoint[],
  color: PenColor,
  w: PenWidth,
): PlaceResult {
  const list = diagram.drawings ?? [];
  if (list.length >= TRAINING_LIMITS.DIAGRAM_DRAWINGS_MAX) return { ok: false, reason: 'full' };
  const stroke: DrillDiagramDrawing = { points: points.map((p): DiagramPoint => [p[0], p[1]]), color, ...(w === 2 ? { w: 2 as const } : {}) };
  return { ok: true, diagram: { ...diagram, drawings: [...list, stroke] }, ref: { list: 'drawings', index: list.length } };
}

// ---------------------------------------------------------------------------
// Hit testing
// ---------------------------------------------------------------------------

/** Distance from p to the segment a-b. */
function distToSegment(p: DiagramPoint, a: DiagramPoint, b: DiagramPoint): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}
const dist = (a: DiagramPoint, b: DiagramPoint): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** An arrow as short straight pieces (its curve when bent or routed), in board pixels. */
export function arrowPolyline(a: DrillDiagramArrow, px: (p: DiagramPoint) => DiagramPoint): DiagramPoint[] {
  if (hasVia(a)) return smoothPolyline(routePoints(a).map(px), 6);
  const p0 = px(a.from);
  const p1 = px(a.to);
  const bend = a.bend ?? 0;
  if (bend === 0) return [p0, p1];
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const c: DiagramPoint = [(p0[0] + p1[0]) / 2 - bend * dy, (p0[1] + p1[1]) / 2 + bend * dx];
  const out: DiagramPoint[] = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const u = 1 - t;
    out.push([u * u * p0[0] + 2 * u * t * c[0] + t * t * p1[0], u * u * p0[1] + 2 * u * t * c[1] + t * t * p1[1]]);
  }
  return out;
}

const distToPolyline = (p: DiagramPoint, line: DiagramPoint[]): number => {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) best = Math.min(best, distToSegment(p, line[i - 1], line[i]));
  return best;
};

/** How far a thing reaches from its centre along its long side, in disc radii (a ladder is long). */
export const OBJECT_REACH: Record<DrillObjectType, number> = {
  cone: 0.7,
  goal_small: 1.2,
  ball: 0.45,
  goal: 2.3,
  marker: 0.55,
  pin: 0.6,
  cone_tall: 0.8,
  mannequin: 0.95,
  pole: 0.45,
  ladder: 2.6,
  hurdle: 1.15,
  ring: 0.8,
  balls: 0.9,
  coach: 0.95,
  // A gate / a bench at its default width (a stretched one: stretchHalfPx); a rebounder lies across like a goal.
  gate: GATE_DEFAULT_R / 2 + 0.5,
  rebounder: 1.5,
  corner_flag: 0.6,
  bench: BENCH_DEFAULT_R / 2 + 0.3,
};
/** OBJECT_REACH for this thing: a goal by its size (half its width; on futsal the futsal goal's, `spec`). */
export const objectReach = (o: Pick<DrillDiagramObject, 'type' | 'goalSize'>, spec?: AreaSpec): number =>
  o.type === 'goal' && (o.goalSize || (spec !== undefined && courtOfSpec(spec) === 'futsal'))
    ? goalShapeOf({ type: 'goal', goalSize: o.goalSize }, spec).width / 2
    : OBJECT_REACH[o.type];

/** Long things lie across (goals, hurdles, mannequins) before they are turned; a ladder lies along. */
export const LONG_ALONG: readonly DrillObjectType[] = ['ladder'];

/** A thing's long axis in pixels: its two ends. `sx` = px per x unit (a stretched gate's width). */
function objectAxis(o: DrillDiagramObject, c: DiagramPoint, r: number, sx: number): [DiagramPoint, DiagramPoint] {
  // A gate: from one cone's middle to the other's; a bench: end to end.
  const reach = isStretchObject(o.type)
    ? gateHalfPx(o, r * ownScale(o), sx, o.type === 'bench' ? BENCH_DEFAULT_R : GATE_DEFAULT_R)
    : Math.max(0, objectReach(o) - 0.6) * r * ownScale(o);
  const rad = ((o.rot ?? 0) * Math.PI) / 180;
  const [ux, uy] = LONG_ALONG.includes(o.type) ? [-Math.sin(rad), Math.cos(rad)] : [Math.cos(rad), Math.sin(rad)];
  return [
    [c[0] - ux * reach, c[1] - uy * reach],
    [c[0] + ux * reach, c[1] + uy * reach],
  ];
}

/** The size of a text on the board for a board width (the editor's tap targets use it too). */
export const textFontPx = (boardWidth: number): number => Math.max(11, boardWidth * 0.042);

/** A text's box half-width in pixels (an estimate from its length). */
export const textHalfWidth = (text: string, fontPx: number): number => Math.max(fontPx, text.length * fontPx * 0.29);

/** Distance from a pixel point to a zone's outline (or its line). */
function distToZoneEdge(z: DrillDiagramZone, p: DiagramPoint, px: (p: DiagramPoint) => DiagramPoint): number {
  if (z.kind === 'line') return distToSegment(p, px([z.x, z.y]), px([z.x2, z.y2]));
  const [cx, cy] = px(zoneCentre(z));
  const [x2, y2] = px([z.x + z.w, z.y + z.h]);
  const hw = x2 - cx;
  const hh = y2 - cy;
  const rad = ((z.rot ?? 0) * Math.PI) / 180;
  const ex = p[0] - cx;
  const ey = p[1] - cy;
  const lx = ex * Math.cos(rad) + ey * Math.sin(rad);
  const ly = -ex * Math.sin(rad) + ey * Math.cos(rad);
  if (z.kind === 'circle') {
    // Radial distance to the ellipse: good enough for a tap.
    const ang = Math.atan2(ly / Math.max(1, hh), lx / Math.max(1, hw));
    return Math.hypot(lx - hw * Math.cos(ang), ly - hh * Math.sin(ang));
  }
  const dx = Math.abs(lx) - hw;
  const dy = Math.abs(ly) - hh;
  if (dx <= 0 && dy <= 0) return Math.min(-dx, -dy);
  return Math.hypot(Math.max(0, dx), Math.max(0, dy));
}

/**
 * The item under a tap, measured in board pixels (so the tap target is the
 * same size whatever the area). Players, things and texts win over arrows -
 * unless the tap is off the thing's own body and nearer an arrow's line (a
 * route weaving close past cones stays easy to pick) - arrows over pen
 * strokes, strokes over zones (a zone is hit on its edge only, so a tap
 * inside it still reaches the grass); the last drawn (topmost) wins among
 * equals.
 * `discPx` is the drawn disc radius at the normal size: the drawing's size
 * (`itemScale`) and an item's own `scale` grow or shrink what it reaches,
 * while `radiusPx` (the finger's reach) stays, so a small mark is still easy
 * to tap (long things reach further).
 */
export function hitTest(
  diagram: DrillDiagram,
  at: DiagramPoint,
  width: number,
  height: number,
  radiusPx: number,
  discPx = radiusPx * 0.6,
  /** The display's turn (texts are measured from the screen's up, see textDrawnRot). */
  turn = 0,
  /**
   * How far a line (an arrow, a pen stroke, a zone's edge) reaches. The editor keeps it
   * tighter than `radiusPx` while a placing / drawing tool is on, so a new item or line can
   * start close beside an existing line without grabbing it.
   */
  lineRadiusPx = radiusPx,
  /** Leave locked items out (owner r14: a drag on one, or a placing tap, goes to what is under it). */
  skipLocked = false,
  /**
   * A press inside a zone (off its edge, nothing else there) takes the zone: the concept editor's
   * Valitse (owner 2026-12-25: a concept's area is full of players, its edge under their discs, so
   * a tap on its free grass must reach it). The smallest zone under the press wins.
   */
  zoneInside = false,
): DiagramItemRef | null {
  const sx = width / PITCH_WIDTH;
  const sy = height / PITCH_LENGTH;
  const px = (p: DiagramPoint): DiagramPoint => [p[0] * sx, p[1] * sy];
  const tap = px(at);
  type Near = { ref: DiagramItemRef; d: number };
  /** The nearest within `reach` (the last drawn wins a tie). */
  const closest = (refs: Near[], reach = radiusPx): Near | null => {
    let found: Near | undefined;
    for (const c of refs) if (c.d <= reach && (!found || c.d <= found.d) && !(skipLocked && isLocked(diagram, c.ref))) found = c;
    return found ?? null;
  };
  const nearestLine = (refs: Near[]): DiagramItemRef | null => closest(refs, lineRadiusPx)?.ref ?? null;
  const k = itemScaleOf(diagram);
  const fontPx = textFontPx(width) * k;
  const disc = discPx * k;
  const discs = closest([
    ...diagram.objects.map((o, index) => {
      const [a, b] = objectAxis(o, goalDrawnCentre(o, diagram.area, px([o.x, o.y]), width * DISC_SHARE[diagram.area] * k * ownScale(o) * drawFactor(diagram, o.type)), disc, sx);
      return { ref: { list: 'objects', index } as DiagramItemRef, d: distToSegment(tap, a, b) };
    }),
    ...(diagram.texts ?? []).map((t, index) => {
      const c = px([t.x, t.y]);
      const rad = (textDrawnRot(t, turn) * Math.PI) / 180;
      const reach = Math.max(0, textHalfWidth(t.text, fontPx * ownScale(t)) - radiusPx * 0.5);
      const a: DiagramPoint = [c[0] - Math.cos(rad) * reach, c[1] - Math.sin(rad) * reach];
      const b: DiagramPoint = [c[0] + Math.cos(rad) * reach, c[1] + Math.sin(rad) * reach];
      return { ref: { list: 'texts', index } as DiagramItemRef, d: distToSegment(tap, a, b) };
    }),
    // A player bigger than the normal disc is hit on its whole disc.
    ...diagram.players.map((p, index) => ({
      ref: { list: 'players', index } as DiagramItemRef,
      d: Math.max(0, dist(px([p.x, p.y]), tap) - Math.max(0, disc * ownScale(p) - discPx)),
    })),
  ]);
  const arrow = closest(
    diagram.arrows.map((a, index) => ({ ref: { list: 'arrows', index } as DiagramItemRef, d: distToPolyline(tap, arrowPolyline(a, px)) })),
    lineRadiusPx,
  );
  if (discs && !(arrow && discs.d > disc * 0.8 && arrow.d < discs.d)) return discs.ref;
  if (arrow) return arrow.ref;
  const stroke = nearestLine(
    (diagram.drawings ?? []).map((s, index) => ({
      ref: { list: 'drawings', index } as DiagramItemRef,
      d: distToPolyline(tap, smoothPolyline(s.points.map(px), 6)),
    })),
  );
  if (stroke) return stroke;
  const edge = nearestLine(diagram.zones.map((z, index) => ({ ref: { list: 'zones', index } as DiagramItemRef, d: distToZoneEdge(z, tap, px) })));
  if (edge || !zoneInside) return edge;
  let inside: { ref: DiagramItemRef; size: number } | null = null;
  diagram.zones.forEach((z, index) => {
    if (z.kind === 'line' || (skipLocked && isLocked(diagram, { list: 'zones', index }))) return;
    const [x1, y1] = px([z.x, z.y]);
    const [x2, y2] = px([z.x + z.w, z.y + z.h]);
    const size = Math.abs((x2 - x1) * (y2 - y1));
    if (!inside || size <= inside.size) {
      if (zoneContains(z, tap, px) || zoneLabelContains(z, tap, px, width, height)) inside = { ref: { list: 'zones', index }, size };
    }
  });
  return (inside as { ref: DiagramItemRef } | null)?.ref ?? null;
}

/** An area's word's font size (concept mode) on a board `width` px wide. */
export const zoneLabelFontPx = (width: number): number => Math.max(12, (width / 100) * 2.4);

/**
 * Where an upright box's word stands (concept mode; the Pelikirja's view and its editor alike): just
 * outside the box's top edge, on its free side (owner 2026-12-25: inside, "Ahdasta" was hidden behind
 * the players' discs); below the box when the top has no room, inside the top edge when neither has.
 * Board pixels: the box's top `y`, its bottom `y2`, the board's height `H`.
 */
export function zoneLabelY(y: number, y2: number, H: number, width: number): number {
  const half = zoneLabelFontPx(width) * 0.6 + 2;
  if (y - half >= half) return y - half;
  if (y2 + half <= H - half) return y2 + half;
  return y + (width / 100) * 2.6;
}

/** Is `tap` (board pixels) on an upright box's word (drawn by zoneLabelY, outside the box)? */
function zoneLabelContains(z: Exclude<DrillDiagramZone, { kind: 'line' }>, tap: DiagramPoint, px: (p: DiagramPoint) => DiagramPoint, width: number, height: number): boolean {
  if (!z.label || z.kind !== 'rect' || z.rot) return false;
  const [x1, y1] = px([z.x, z.y]);
  const [x2, y2] = px([z.x + z.w, z.y + z.h]);
  const fs = zoneLabelFontPx(width);
  const ly = zoneLabelY(Math.min(y1, y2), Math.max(y1, y2), height, width);
  const hw = textHalfWidth(z.label, fs) + 6;
  return Math.abs(tap[0] - (x1 + x2) / 2) <= hw && Math.abs(tap[1] - ly) <= fs * 0.6 + 6;
}

/** Is `tap` (board pixels) inside the zone (a box or an ellipse, turned or not)? */
function zoneContains(z: Exclude<DrillDiagramZone, { kind: 'line' }>, tap: DiagramPoint, px: (p: DiagramPoint) => DiagramPoint): boolean {
  const [cx, cy] = px(zoneCentre(z));
  const [x2, y2] = px([z.x + z.w, z.y + z.h]);
  const hw = Math.abs(x2 - cx);
  const hh = Math.abs(y2 - cy);
  const rad = ((z.rot ?? 0) * Math.PI) / 180;
  const ex = tap[0] - cx;
  const ey = tap[1] - cy;
  const lx = ex * Math.cos(rad) + ey * Math.sin(rad);
  const ly = -ex * Math.sin(rad) + ey * Math.cos(rad);
  if (z.kind === 'circle') return hw > 0 && hh > 0 && (lx / hw) ** 2 + (ly / hh) ** 2 <= 1;
  return Math.abs(lx) <= hw && Math.abs(ly) <= hh;
}

/** A read-only teaching area in diagram units (the board's TeachZone; concept mode's kept marks). */
export type KeptZoneShape =
  | { kind: 'rect'; x: number; y: number; w: number; h: number }
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number }
  | { kind: 'band'; y: number; h?: number }
  | { kind: 'poly'; points: DiagramPoint[] }
  | { kind: 'link'; points: [DiagramPoint, DiagramPoint] };

/**
 * Is a press at `at` on one of these read-only areas (concept mode: a band, a players' area, a
 * dividing line the editor cannot edit yet)? Board pixels `width` x `height`; a line reaches
 * `reachPx`. The editor says so instead of ignoring the tap (owner 2026-12-25).
 */
export function keptZoneAt(zones: readonly KeptZoneShape[], at: DiagramPoint, width: number, height: number, reachPx: number): boolean {
  const sx = width / PITCH_WIDTH;
  const sy = height / PITCH_LENGTH;
  const px = (p: DiagramPoint): DiagramPoint => [p[0] * sx, p[1] * sy];
  const tap = px(at);
  return zones.some((z) => {
    switch (z.kind) {
      case 'rect':
        return at[0] >= z.x && at[0] <= z.x + z.w && at[1] >= z.y && at[1] <= z.y + z.h;
      case 'ellipse':
        return z.rx > 0 && z.ry > 0 && ((at[0] - z.cx) / z.rx) ** 2 + ((at[1] - z.cy) / z.ry) ** 2 <= 1;
      case 'band': {
        const h = z.h ?? 8;
        return at[1] >= z.y - h / 2 && at[1] <= z.y + h / 2;
      }
      case 'poly': {
        const pts = z.points.map(px);
        let inside = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const [xi, yi] = pts[i];
          const [xj, yj] = pts[j];
          if (yi > tap[1] !== yj > tap[1] && tap[0] < ((xj - xi) * (tap[1] - yi)) / (yj - yi) + xi) inside = !inside;
        }
        return inside;
      }
      case 'link':
        return distToSegment(tap, px(z.points[0]), px(z.points[1])) <= reachPx;
    }
  });
}

/** The position of a player near the tap (an arrow end snaps onto it), else the tap itself. */
export function snapToPlayer(
  diagram: DrillDiagram,
  at: DiagramPoint,
  width: number,
  height: number,
  radiusPx: number,
): DiagramPoint {
  const ref = hitTest({ ...withDrawings(diagram, []), objects: [], arrows: [], zones: [], texts: [] }, at, width, height, radiusPx);
  if (ref?.list !== 'players') return at;
  const p = diagram.players[ref.index];
  return [p.x, p.y];
}

/** Everything whose anchor (an arrow: its whole route, a pen stroke: all of it) lies in the box from a to b: the lasso. */
export function itemsInBox(diagram: DrillDiagram, a: DiagramPoint, b: DiagramPoint): DiagramItemRef[] {
  const x1 = Math.min(a[0], b[0]);
  const x2 = Math.max(a[0], b[0]);
  const y1 = Math.min(a[1], b[1]);
  const y2 = Math.max(a[1], b[1]);
  const inside = ([x, y]: DiagramPoint) => x >= x1 && x <= x2 && y >= y1 && y <= y2;
  const out: DiagramItemRef[] = [];
  diagram.zones.forEach((z, index) => inside(zoneCentre(z)) && out.push({ list: 'zones', index }));
  (diagram.drawings ?? []).forEach((s, index) => s.points.every(inside) && out.push({ list: 'drawings', index }));
  diagram.arrows.forEach((ar, index) => routePoints(ar).every(inside) && out.push({ list: 'arrows', index }));
  diagram.objects.forEach((o, index) => inside([o.x, o.y]) && out.push({ list: 'objects', index }));
  diagram.texts.forEach((t, index) => inside([t.x, t.y]) && out.push({ list: 'texts', index }));
  diagram.players.forEach((p, index) => inside([p.x, p.y]) && out.push({ list: 'players', index }));
  return out;
}

// ---------------------------------------------------------------------------
// Counts (the board's accessible summary)
// ---------------------------------------------------------------------------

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
    if (o.type === 'goal_small' || o.type === 'goal') counts.goals += 1;
    else if (o.type === 'ball' || o.type === 'balls') counts.balls += 1;
    // A gate is two cones.
    else if (o.type === 'gate') counts.cones += 2;
    else if (o.type !== 'coach') counts.cones += 1;
  }
  counts.arrows = d.arrows.length;
  return counts;
}

// ---------------------------------------------------------------------------
// Ready-made formations (owner #17 A): one tap puts them on the board,
// selected, so a drag moves the whole group into place.
// ---------------------------------------------------------------------------

export const FORMATIONS = [
  'line3',
  'line4',
  'line5',
  'teams2',
  'teams3',
  'teams4',
  'teams5',
  'rondo4v1',
  'rondo5v2',
  'slalom',
  'ladder',
  'linesFacing',
  'freeDribble',
] as const;
export type FormationId = (typeof FORMATIONS)[number];

/** A formation's pieces in even units around (0, 0): x across, y along, both as on screen. */
interface Pieces {
  players?: { x: number; y: number; side: 'A' | 'B' | 'N' }[];
  objects?: { type: DrillObjectType; x: number; y: number; rot?: number }[];
  arrows?: { kind: ArrowTool; from: DiagramPoint; to: DiagramPoint; bend?: number; via?: DiagramPoint[]; n?: number }[];
  zones?: { kind: 'rect' | 'circle'; x: number; y: number; w: number; h: number }[];
}

function formationPieces(id: FormationId): Pieces {
  switch (id) {
    case 'line3':
    case 'line4':
    case 'line5': {
      const n = Number(id.slice(4));
      const top = -((n - 1) * 4) / 2;
      return {
        objects: [{ type: 'cone', x: 0, y: top - 5 }],
        players: Array.from({ length: n }, (_, i) => ({ x: 0, y: top + i * 4, side: 'A' as const })),
      };
    }
    case 'teams2':
    case 'teams3':
    case 'teams4':
    case 'teams5': {
      const n = Number(id.slice(5));
      const across = (i: number) => (i - (n - 1) / 2) * 9;
      return {
        players: [
          ...Array.from({ length: n }, (_, i) => ({ x: across(i), y: 8 + (i % 2) * 4, side: 'A' as const })),
          ...Array.from({ length: n }, (_, i) => ({ x: across(i), y: -8 - (i % 2) * 4, side: 'B' as const })),
        ],
        objects: [{ type: 'ball', x: 2, y: 4 }],
      };
    }
    case 'rondo4v1':
    case 'rondo5v2': {
      const outer = id === 'rondo4v1' ? 4 : 5;
      const inner = id === 'rondo4v1' ? 1 : 2;
      const R = 12;
      const ring = Array.from({ length: outer }, (_, i) => {
        const a = (i / outer) * Math.PI * 2 - Math.PI / 2;
        return { x: Math.cos(a) * R, y: Math.sin(a) * R, side: 'A' as const };
      });
      const mid = Array.from({ length: inner }, (_, i) => ({ x: (i - (inner - 1) / 2) * 5, y: 1, side: 'B' as const }));
      return {
        zones: [{ kind: 'circle', x: -R - 3, y: -R - 3, w: (R + 3) * 2, h: (R + 3) * 2 }],
        players: [...ring, ...mid],
        objects: [{ type: 'ball', x: ring[0].x + 1.8, y: ring[0].y + 2 }],
        arrows: [{ kind: 'pass', from: [ring[0].x, ring[0].y], to: [ring[1].x, ring[1].y], n: 1 }],
      };
    }
    case 'slalom':
      // Pins far enough apart for the route to weave between them (it passes beside each one).
      return {
        players: [{ x: 0, y: 23, side: 'A' }],
        objects: [{ type: 'ball', x: 1.8, y: 21 }, ...Array.from({ length: 6 }, (_, i) => ({ type: 'pin' as const, x: 0, y: 14 - i * 7 }))],
        arrows: [
          {
            kind: 'drib',
            from: [0, 20],
            to: [0, -27],
            via: Array.from({ length: 6 }, (_, i): DiagramPoint => [i % 2 === 0 ? 4.5 : -4.5, 14 - i * 7]),
          },
        ],
      };
    case 'ladder':
      return {
        objects: [{ type: 'ladder', x: 0, y: 0 }],
        players: [{ x: 0, y: 14, side: 'A' }],
        arrows: [{ kind: 'run', from: [0, 11], to: [0, -14] }],
      };
    case 'linesFacing':
      return {
        objects: [
          { type: 'cone', x: 0, y: -12 },
          { type: 'cone', x: 0, y: 12 },
          { type: 'ball', x: 1.8, y: 13 },
        ],
        players: [
          ...[0, 1, 2].map((i) => ({ x: 0, y: 15 + i * 3.5, side: 'A' as const })),
          ...[0, 1, 2].map((i) => ({ x: 0, y: -15 - i * 3.5, side: 'A' as const })),
        ],
        arrows: [
          { kind: 'pass', from: [0, 15], to: [0, -15], bend: 0.12, n: 1 },
          { kind: 'run', from: [-2, 15], to: [-2, -13], bend: -0.15, n: 2 },
        ],
      };
    case 'freeDribble': {
      const spots: DiagramPoint[] = [
        [-10, -9],
        [6, -11],
        [12, 2],
        [-4, 2],
        [-12, 10],
        [6, 11],
      ];
      return {
        zones: [{ kind: 'rect', x: -18, y: -17, w: 36, h: 34 }],
        players: spots.map(([x, y]) => ({ x, y, side: 'A' as const })),
        objects: spots.map(([x, y]) => ({ type: 'ball' as const, x: x + 1.8, y: y - 1.8 })),
        arrows: [
          { kind: 'drib', from: [-10, -9], to: [-2, -14], bend: 0.2 },
          { kind: 'drib', from: [12, 2], to: [13, 12], bend: -0.2 },
          { kind: 'drib', from: [-12, 10], to: [-15, 0], bend: 0.2 },
        ],
      };
    }
  }
}

/** Every point onto the board (a formation bigger than a small area is squeezed at the edge). */
function clampAll(d: DrillDiagram): DrillDiagram {
  const cl = <I extends { x: number; y: number }>(item: I): I => {
    const [x, y] = clampPoint([item.x, item.y]);
    return { ...item, x, y };
  };
  return {
    ...d,
    players: d.players.map(cl),
    objects: d.objects.map(cl),
    texts: d.texts.map(cl),
    arrows: d.arrows.map((a) => ({ ...a, from: clampPoint(a.from), to: clampPoint(a.to), ...(a.via ? { via: a.via.map(clampPoint) } : {}) })),
    zones: d.zones.map((z) => {
      if (z.kind === 'line') {
        const [x2, y2] = clampPoint([z.x2, z.y2]);
        return { ...cl(z), x2, y2 };
      }
      const c = cl(z);
      return { ...c, w: round1(Math.max(2, Math.min(c.w, PITCH_WIDTH - c.x))), h: round1(Math.max(2, Math.min(c.h, PITCH_LENGTH - c.y))) };
    }),
  };
}

/**
 * A formation's items placed around `centre` (default: the middle of the
 * board), the group shifted as a whole onto the board. Returns the diagram
 * and the new items' refs (the new selection); not ok when a list is full.
 */
export function addFormation(
  diagram: DrillDiagram,
  id: FormationId,
  centre: DiagramPoint = [PITCH_WIDTH / 2, PITCH_LENGTH / 2],
): { ok: true; diagram: DrillDiagram; refs: DiagramItemRef[] } | { ok: false } {
  const k = evenK(diagram);
  const { players = [], objects = [], arrows = [], zones = [] } = formationPieces(id);
  if (
    diagram.players.length + players.length > CAP ||
    diagram.objects.length + objects.length > CAP ||
    diagram.arrows.length + arrows.length > CAP ||
    diagram.zones.length + zones.length > CAP
  ) {
    return { ok: false };
  }
  const to = ([x, y]: DiagramPoint): DiagramPoint => [round1(centre[0] + x), round1(centre[1] + y / k)];
  let d: DrillDiagram = diagram;
  const refs: DiagramItemRef[] = [];
  for (const z of zones) {
    const [x, y] = to([z.x, z.y]);
    refs.push({ list: 'zones', index: d.zones.length });
    d = { ...d, zones: [...d.zones, { kind: z.kind, x, y, w: round1(z.w), h: round1(z.h / k) }] };
  }
  for (const o of objects) {
    const [x, y] = to([o.x, o.y]);
    refs.push({ list: 'objects', index: d.objects.length });
    d = { ...d, objects: [...d.objects, { type: o.type, x, y, ...(o.rot ? { rot: o.rot } : {}), ...(o.type === 'goal' ? { goalSize: newGoalSize(courtOf(d)) } : {}) }] };
  }
  for (const a of arrows) {
    refs.push({ list: 'arrows', index: d.arrows.length });
    d = {
      ...d,
      arrows: [
        ...d.arrows,
        {
          kind: a.kind,
          from: to(a.from),
          to: to(a.to),
          ...(a.bend ? { bend: a.bend } : {}),
          ...(a.via ? { via: a.via.map(to) } : {}),
          ...(a.n ? { n: a.n } : {}),
        },
      ],
    };
  }
  for (const p of players) {
    const [x, y] = to([p.x, p.y]);
    refs.push({ list: 'players', index: d.players.length });
    d = { ...d, players: [...d.players, { id: nextPlayerId(d.players), x, y, side: p.side }] };
  }
  // Bring the whole group onto the board before squeezing anything at the edge.
  const b = bounds(d, refs);
  const dx = b.minX < 0 ? -b.minX : b.maxX > PITCH_WIDTH ? PITCH_WIDTH - b.maxX : 0;
  const dy = b.minY < 0 ? -b.minY : b.maxY > PITCH_LENGTH ? PITCH_LENGTH - b.maxY : 0;
  if (dx !== 0 || dy !== 0) d = shiftItems(d, refs, dx, dy);
  return { ok: true, diagram: clampAll(d), refs };
}

// ---------------------------------------------------------------------------
// Phases (plan section 13.12 #33): 2-6 frames of one drill (TRAINING_LIMITS.DIAGRAM_FRAMES_MAX). Frame 1 is the
// diagram itself; a later frame stores where its players / things stand (by
// id) and its own arrows. An item exists in every frame: the editor adds it
// to, or deletes it from, all frames at once. See DrillDiagramFrame (types).
// ---------------------------------------------------------------------------

/** How many frames the drill has (1 = an ordinary still picture). */
export const frameCount = (d: DrillDiagram | null | undefined): number => (d ? 1 + (d.phases?.length ?? 0) : 0);

/** The drill has phases (two frames or more). */
export const hasPhases = (d: DrillDiagram | null | undefined): boolean => frameCount(d) > 1;

/**
 * Every thing gets an id (o1, o2 ...) unless it has one of its own that no
 * other item uses. `reserved` ids are never handed out (a deleted thing's id:
 * its old frame entries must not move a new thing).
 */
export function withObjectIds(d: DrillDiagram, reserved: Iterable<string> = []): DrillDiagram {
  const taken = new Set([...d.players.map((p) => p.id), ...reserved]);
  for (const o of d.objects) if (o.id && !taken.has(o.id)) taken.add(o.id);
  const seen = new Set(d.players.map((p) => p.id));
  let n = 1;
  let changed = false;
  const objects = d.objects.map((o) => {
    if (o.id && !seen.has(o.id)) {
      seen.add(o.id);
      return o;
    }
    while (taken.has(`o${n}`)) n += 1;
    const id = `o${n}`;
    taken.add(id);
    seen.add(id);
    changed = true;
    return { ...o, id };
  });
  return changed ? { ...d, objects } : d;
}

const withoutPhases = (d: DrillDiagram): DrillDiagram => {
  if (d.phases === undefined) return d;
  const { phases: _p, ...rest } = d;
  return rest;
};

/** A frame as the board draws it: no phases and no step notes (concept mode keeps those on the drill only). */
const asView = (d: DrillDiagram): DrillDiagram => {
  if (d.phases === undefined && d.stepNotes === undefined) return d;
  const { phases: _p, stepNotes: _n, ...rest } = d;
  return rest;
};

/** The drill's step notes (concept mode) put on `d`; none stay none. */
const withNotesOf = (doc: DrillDiagram, d: DrillDiagram): DrillDiagram => {
  if (doc.stepNotes === undefined) {
    if (d.stepNotes === undefined) return d;
    const { stepNotes: _n, ...rest } = d;
    return rest;
  }
  return { ...d, stepNotes: doc.stepNotes };
};

/** A deep copy of a step note (its `keep` too), for a duplicated frame. */
const copyNote = (n: DiagramStepNote): DiagramStepNote => JSON.parse(JSON.stringify(n)) as DiagramStepNote;

/** The step notes after a frame operation (concept mode): `edit` changes a copy of the list, padded to the frames. */
function notesAfter(doc: DrillDiagram, edit: (notes: DiagramStepNote[]) => void): Pick<DrillDiagram, 'stepNotes'> {
  if (doc.stepNotes === undefined) return {};
  const notes = Array.from({ length: frameCount(doc) }, (_, i) => doc.stepNotes?.[i] ?? { title: '', text: '' });
  edit(notes);
  return { stepNotes: notes };
}

type Positions = Map<string, DrillFramePosition>;

const positionOf = (item: { x: number; y: number; rot?: number }): DrillFramePosition =>
  item.rot ? { x: item.x, y: item.y, rot: item.rot } : { x: item.x, y: item.y };

/** Where every player / thing with an id stands in frame `k` (0 = frame 1): the frame's own entry, else the frame before's. */
function positionsAt(d: DrillDiagram, k: number): Positions {
  const at: Positions = new Map();
  for (const p of d.players) at.set(p.id, { x: p.x, y: p.y });
  for (const o of d.objects) if (o.id) at.set(o.id, positionOf(o));
  const phases = d.phases ?? [];
  for (let i = 0; i < Math.min(k, phases.length); i++) {
    for (const [id, pos] of Object.entries(phases[i].at)) if (at.has(id)) at.set(id, pos);
  }
  return at;
}

const clampFrame = (d: DrillDiagram, k: number): number => Math.max(0, Math.min(frameCount(d) - 1, Math.round(k)));

/**
 * Frame `k` (0 = frame 1) as an ordinary diagram (no `phases`): the items at
 * their spots of that frame, with that frame's arrows. A diagram without
 * phases is returned as it is.
 */
export function diagramAtFrame(d: DrillDiagram, k: number): DrillDiagram {
  const view = viewAtFrame(d, k);
  return d.stepNotes ? withStepZones(view, d.stepNotes[clampFrame(d, k)]) : view;
}

/** A zone that belongs to one step (concept mode: `step` in a frame's view). */
export const isStepZone = (z: DrillDiagramZone): boolean => z.kind !== 'line' && z.step === true;

/**
 * Concept mode (Issue #1270 PR 4): the frame's own areas (its note's `zones`) after the shared ones,
 * marked `step` so a fold puts them back into that note.
 */
function withStepZones(view: DrillDiagram, note: DiagramStepNote | undefined): DrillDiagram {
  const own = note?.zones;
  if (!own || own.length === 0) return view;
  return { ...view, zones: [...view.zones, ...own.map((z): DrillDiagramZone => (z.kind === 'line' ? z : { ...z, step: true }))] };
}

function viewAtFrame(d: DrillDiagram, k: number): DrillDiagram {
  if (!d.phases || d.phases.length === 0) return asView(d);
  const frame = clampFrame(d, k);
  const base = asView(d);
  if (frame === 0) return base;
  const at = positionsAt(d, frame);
  return {
    ...base,
    players: base.players.map((p) => {
      const pos = at.get(p.id);
      return pos ? { ...p, x: pos.x, y: pos.y } : p;
    }),
    objects: base.objects.map((o) => {
      const pos = o.id ? at.get(o.id) : undefined;
      if (!pos) return o;
      const { rot: _r, ...rest } = o;
      return pos.rot ? { ...rest, x: pos.x, y: pos.y, rot: pos.rot } : { ...rest, x: pos.x, y: pos.y };
    }),
    arrows: d.phases[frame - 1].arrows,
  };
}

/** The frames' entries only for items the diagram still has (a turn only for a thing). */
function prunePhases(phases: DrillDiagramFrame[], d: DrillDiagram): DrillDiagramFrame[] {
  const kinds = new Map<string, 'player' | 'object'>();
  for (const p of d.players) kinds.set(p.id, 'player');
  for (const o of d.objects) if (o.id) kinds.set(o.id, 'object');
  return phases.map((f) => {
    const at: Record<string, DrillFramePosition> = {};
    for (const [id, pos] of Object.entries(f.at)) {
      const kind = kinds.get(id);
      if (!kind) continue;
      at[id] = kind === 'player' ? { x: pos.x, y: pos.y } : pos;
    }
    return { at, arrows: f.arrows };
  });
}

/**
 * Puts an edited frame back into the drill. `view` is frame `k` as the editor
 * changed it (diagramAtFrame + edits): in frame 1 it is the diagram itself;
 * in a later frame the moves and arrows go to that frame, while what is shared
 * (items added or deleted, colours, numbers, zones, texts, the area) goes to
 * the diagram, so it holds in every frame. An item added in a later frame
 * stands on the same spot in the frames before it.
 */
export function foldFrame(doc: DrillDiagram, k: number, view: DrillDiagram): DrillDiagram {
  if (doc.stepNotes === undefined) return withNotesOf(doc, foldFrameView(doc, k, asView(view)));
  // Concept mode: the frame's own areas go back to its note, the rest of the areas are shared; a
  // highlight of a player that is gone is let go (a new player may later get the same id).
  const frame = clampFrame(doc, k);
  const own: DrillDiagramZone[] = [];
  const shared: DrillDiagramZone[] = [];
  for (const z of view.zones) {
    if (isStepZone(z)) {
      const { step: _s, ...rest } = z as Extract<DrillDiagramZone, { kind: 'rect' | 'circle' }>;
      own.push(rest);
    } else shared.push(z);
  }
  const folded = foldFrameView(doc, frame, asView({ ...view, zones: shared }));
  const ids = new Set(folded.players.map((p) => p.id));
  const stepNotes = Array.from({ length: frameCount(folded) }, (_, i): DiagramStepNote => {
    let note = doc.stepNotes?.[i] ?? { title: '', text: '' };
    if (i === frame && (own.length > 0 || note.zones !== undefined)) {
      const { zones: _z, ...rest } = note;
      note = own.length > 0 ? { ...rest, zones: own } : rest;
    }
    if (note.highlights?.some((id) => !ids.has(id))) note = { ...note, highlights: note.highlights.filter((id) => ids.has(id)) };
    return note;
  });
  return { ...folded, stepNotes };
}

function foldFrameView(doc: DrillDiagram, k: number, view: DrillDiagram): DrillDiagram {
  const phases = doc.phases ?? [];
  if (phases.length === 0) return withoutPhases(view);
  const used = new Set<string>();
  for (const o of doc.objects) if (o.id) used.add(o.id);
  for (const f of phases) for (const id of Object.keys(f.at)) used.add(id);
  const v = withObjectIds(withoutPhases(view), used);
  const frame = clampFrame(doc, k);
  if (frame === 0) return { ...v, phases: prunePhases(phases, v) };
  const basePlayers = new Map(doc.players.map((p) => [p.id, p]));
  const baseObjects = new Map(doc.objects.filter((o) => o.id).map((o) => [o.id as string, o]));
  const at: Record<string, DrillFramePosition> = {};
  for (const p of v.players) at[p.id] = { x: p.x, y: p.y };
  for (const o of v.objects) if (o.id) at[o.id] = positionOf(o);
  const base: DrillDiagram = {
    ...v,
    players: v.players.map((p) => {
      const b = basePlayers.get(p.id);
      return b ? { ...p, x: b.x, y: b.y } : p;
    }),
    objects: v.objects.map((o) => {
      const b = o.id ? baseObjects.get(o.id) : undefined;
      if (!b) return o;
      const { rot: _r, ...rest } = o;
      return b.rot ? { ...rest, x: b.x, y: b.y, rot: b.rot } : { ...rest, x: b.x, y: b.y };
    }),
    arrows: doc.arrows,
  };
  const next = phases.map((f, i) => (i === frame - 1 ? { at, arrows: v.arrows } : f));
  return { ...base, phases: prunePhases(next, base) };
}

interface FrameSnapshot {
  at: Positions;
  arrows: DrillDiagramArrow[];
}

const snapshots = (d: DrillDiagram): FrameSnapshot[] =>
  Array.from({ length: frameCount(d) }, (_, k) => ({ at: positionsAt(d, k), arrows: k === 0 ? d.arrows : (d.phases ?? [])[k - 1].arrows }));

/** A drill from its frames: the first is the diagram itself, the rest its phases (each with every position). */
function fromSnapshots(d: DrillDiagram, frames: FrameSnapshot[]): DrillDiagram {
  const [first, ...rest] = frames;
  const base = withoutPhases(d);
  const head: DrillDiagram = {
    ...base,
    players: base.players.map((p) => {
      const pos = first.at.get(p.id);
      return pos ? { ...p, x: pos.x, y: pos.y } : p;
    }),
    objects: base.objects.map((o) => {
      const pos = o.id ? first.at.get(o.id) : undefined;
      if (!pos) return o;
      const { rot: _r, ...other } = o;
      return pos.rot ? { ...other, x: pos.x, y: pos.y, rot: pos.rot } : { ...other, x: pos.x, y: pos.y };
    }),
    arrows: first.arrows,
  };
  if (rest.length === 0) return head;
  return { ...head, phases: prunePhases(rest.map((f) => ({ at: Object.fromEntries(f.at), arrows: f.arrows })), head) };
}

export type FrameResult = { ok: true; diagram: DrillDiagram; frame: number } | { ok: false };

/**
 * "+": a new frame after `k`, the players and things where they stand in
 * frame `k` (the coach then moves them). It starts without arrows: the
 * arrows of frame `k` show what happens next, so they would be wrong here.
 */
export function addFrame(doc: DrillDiagram, k: number): FrameResult {
  if (frameCount(doc) >= TRAINING_LIMITS.DIAGRAM_FRAMES_MAX) return { ok: false };
  const d = withObjectIds(doc);
  const frame = clampFrame(d, k);
  const frames = snapshots(d);
  frames.splice(frame + 1, 0, { at: new Map(frames[frame].at), arrows: [] });
  const notes = notesAfter(d, (n) => n.splice(frame + 1, 0, { title: '', text: '' }));
  return { ok: true, diagram: { ...fromSnapshots(d, frames), ...notes }, frame: frame + 1 };
}

/** The arrow kinds a concept has (a drill's other kinds, if any, move nothing). */
const CONCEPT_ARROW_KINDS: readonly string[] = ['pass', 'long', 'run', 'drib', 'press', 'shot'] satisfies readonly ArrowKind[];

/**
 * The player whose middle is within `reach` discs of the point (the nearest), in even units. How the
 * steps editor reads an arrow's end as a player (Issue #1270): `reach` 1.8 for a start (snapped to the
 * middle, or drawn from the ball at the feet), 1 for an end (on the disc).
 */
export function playerNear(d: DrillDiagram, pt: DiagramPoint, reach: number): DrillDiagramPlayer | null {
  const k = evenK(d);
  const r = discUnits(d);
  let best: DrillDiagramPlayer | null = null;
  let bestDist = Infinity;
  for (const p of d.players) {
    const dist = Math.hypot(pt[0] - p.x, (pt[1] - p.y) * k);
    if (dist <= r * ownScale(p) * reach && dist < bestDist) {
      best = p;
      bestDist = dist;
    }
  }
  return best;
}

/**
 * Where frame `view`'s arrows take its players and its ball (concept mode): the Pelikirja's own rule
 * (stepEnd, src/playbook/motion.ts - the same one its playback follows), read off the drawing. Returns
 * the new spot of every player and ball that moves, by id.
 */
export function frameEnd(view: DrillDiagram): Map<string, DiagramPoint> {
  const positions: Record<string, [number, number]> = {};
  for (const p of view.players) positions[p.id] = [p.x, p.y];
  const ballObj = view.objects.find((o) => o.type === 'ball' && o.id);
  const holder = ballObj ? ballOwnerAt(view, [ballObj.x, ballObj.y]) : null;
  const arrows: EndArrow[] = view.arrows
    .filter((a) => CONCEPT_ARROW_KINDS.includes(a.kind))
    .map((a) => {
      const from = playerNear(view, a.from, 1.8);
      const to = playerNear(view, a.to, 1);
      return { kind: a.kind as ArrowKind, from: [a.from[0], a.from[1]], to: [a.to[0], a.to[1]], ...(from ? { fromId: from.id } : {}), ...(to ? { toId: to.id } : {}) };
    });
  // The Pelikirja's disc sizes (what its lint and board use): ours, and the opponents' smaller.
  const side = new Map(view.players.map((p) => [p.id, p]));
  const radius = (id: string) => {
    const p = side.get(id);
    return DISC_RADIUS_RATIO * PITCH_WIDTH * (p?.side === 'B' ? OPP_DISC_SCALE : 1) * (p ? ownScale(p) : 1);
  };
  const end = stepEnd({ positions, ball: ballObj ? { at: [ballObj.x, ballObj.y], ...(holder ? { holder: holder.id } : {}) } : null }, arrows, radius);

  const out = new Map<string, DiagramPoint>();
  const moved = view.players.map((p) => {
    const q = end.positions[p.id];
    if (!q || (Math.abs(q[0] - p.x) < 0.05 && Math.abs(q[1] - p.y) < 0.05)) return p;
    const [x, y] = clampPoint(q);
    out.set(p.id, [x, y]);
    return { ...p, x, y };
  });
  if (ballObj?.id && end.ball) {
    const after: DrillDiagram = { ...view, players: moved };
    const h = end.ball.holder !== undefined ? moved.find((p) => p.id === end.ball!.holder) : ballHolderAt(after, end.ball.at);
    const spot = h ? ballFeetSpot(after, h) : clampPoint(end.ball.at);
    if (Math.abs(spot[0] - ballObj.x) >= 0.05 || Math.abs(spot[1] - ballObj.y) >= 0.05) out.set(ballObj.id, spot);
  }
  return out;
}

/**
 * "+" in concept mode (the steps editor, owner 2026-12-25): a new step after `k` that starts where
 * step `k` ENDS - its runs, dribbles and presses carried out and the ball at the end of its pass
 * (frameEnd) - and without arrows, like the drill's "+" (addFrame). One undo step.
 */
export function addConceptFrame(doc: DrillDiagram, k: number): FrameResult {
  if (frameCount(doc) >= TRAINING_LIMITS.DIAGRAM_FRAMES_MAX) return { ok: false };
  const d = withObjectIds(doc);
  const frame = clampFrame(d, k);
  const frames = snapshots(d);
  const at = new Map(frames[frame].at);
  for (const [id, [x, y]] of frameEnd(diagramAtFrame(d, frame))) if (at.has(id)) at.set(id, { ...at.get(id)!, x, y });
  frames.splice(frame + 1, 0, { at, arrows: [] });
  const notes = notesAfter(d, (n) => n.splice(frame + 1, 0, { title: '', text: '' }));
  return { ok: true, diagram: { ...fromSnapshots(d, frames), ...notes }, frame: frame + 1 };
}

/**
 * "Monista vaihe" (the phase menu, owner 2026-12-13): a copy of frame `k` right after it - the players
 * and things where they stand AND its arrows (unlike "+", which starts without arrows). The coach then
 * changes what differs.
 */
export function duplicateFrame(doc: DrillDiagram, k: number): FrameResult {
  if (frameCount(doc) >= TRAINING_LIMITS.DIAGRAM_FRAMES_MAX) return { ok: false };
  const d = withObjectIds(doc);
  const frame = clampFrame(d, k);
  const frames = snapshots(d);
  const copy: FrameSnapshot = { at: new Map(frames[frame].at), arrows: frames[frame].arrows.map((a) => structuredCloneArrow(a)) };
  frames.splice(frame + 1, 0, copy);
  const notes = notesAfter(d, (n) => n.splice(frame + 1, 0, copyNote(n[frame])));
  return { ok: true, diagram: { ...fromSnapshots(d, frames), ...notes }, frame: frame + 1 };
}

/** An arrow copied deep (its points and waypoints are arrays). */
const structuredCloneArrow = (a: DrillDiagramArrow): DrillDiagramArrow => JSON.parse(JSON.stringify(a)) as DrillDiagramArrow;

/** Deletes frame `k` (the last one left cannot go); returns the frame shown next. */
export function removeFrame(doc: DrillDiagram, k: number): FrameResult {
  if (frameCount(doc) <= 1) return { ok: false };
  const frame = clampFrame(doc, k);
  const frames = snapshots(doc);
  frames.splice(frame, 1);
  const notes = notesAfter(doc, (n) => n.splice(frame, 1));
  return { ok: true, diagram: { ...fromSnapshots(doc, frames), ...notes }, frame: Math.min(frame, frames.length - 1) };
}

/** Moves frame `k` one place earlier (-1) or later (+1). */
export function moveFrame(doc: DrillDiagram, k: number, dir: -1 | 1): FrameResult {
  const frame = clampFrame(doc, k);
  const to = frame + dir;
  if (to < 0 || to >= frameCount(doc)) return { ok: false };
  const frames = snapshots(doc);
  [frames[frame], frames[to]] = [frames[to], frames[frame]];
  const notes = notesAfter(doc, (n) => {
    [n[frame], n[to]] = [n[to], n[frame]];
  });
  return { ok: true, diagram: { ...fromSnapshots(doc, frames), ...notes }, frame: to };
}

/** One transition between two frames (ms), and how long a frame is shown before the next one starts. */
export const PHASE_TWEEN_MS = 1200;
export const PHASE_HOLD_MS = 700;

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** Turns the short way round (350 -> 10 goes through 0). */
function lerpDeg(a: number, b: number, t: number): number {
  const delta = ((((b - a) % 360) + 540) % 360) - 180;
  const deg = (a + delta * t + 360) % 360;
  return Math.round(deg * 10) / 10;
}

export interface FrameTween {
  /** The picture to draw: the items between the frames, the arrows of one of them. */
  diagram: DrillDiagram;
  /** How visible the arrows are (0..1): the old frame's fade out, then the new frame's fade in. */
  arrowOpacity: number;
}

// ---------------------------------------------------------------------------
// Moving along the drawn arrows (owner 2026-12-22, "not as the crow flies"):
// a frame's arrows announce the move into the next frame, so a player whose
// run or dribble arrow starts where they stand and ends where they stand in
// the next frame follows that arrow's curve (its bend or its route), and the
// ball follows its pass (or the dribble it is carried on). Anything without
// such an arrow still moves in a straight line.
// ---------------------------------------------------------------------------

/**
 * How near an arrow end must be to a player's spot (in the player's disc radii, even units) for the
 * arrow to be that player's move. The editor snaps an arrow's start onto the player's middle; its end
 * is usually open grass the coach then moves the player onto in the next frame, by eye, so the disc
 * covering the arrow's end (one radius) is the rule. A ball sits at the feet, beside the disc, so it
 * uses the "at the feet" reach (ATTACH_REACH) instead.
 */
export const FOLLOW_PLAYER_REACH = 1;

/** A sampled arrow path in even units (y scaled as on screen), so equal steps along it look equal. */
interface FollowPath {
  poly: DiagramPoint[];
  total: number;
  /** The item's own offset from the arrow's start / end (diagram units): blended along the way, so it lands exactly. */
  offFrom: DiagramPoint;
  offTo: DiagramPoint;
  /** Going back a frame: the path is run from its end. */
  reverse: boolean;
}

/** The arrow's centre line as drawn, in even units: straight, its one bend (quadratic) or its route (smooth curve). */
export function arrowPathEven(a: Pick<DrillDiagramArrow, 'from' | 'to' | 'bend' | 'via'>, k: number): DiagramPoint[] {
  if (hasVia(a)) return smoothPolyline(routePoints(a).map((p) => toEven(p, k)), 1.5);
  const p0 = toEven(a.from, k);
  const p1 = toEven(a.to, k);
  const bend = a.bend ?? 0;
  if (bend === 0) return [p0, p1];
  // The board's curve (DrillDiagramBoard / arrowGeometry): bendControl in pixels, which are even units scaled.
  const c = bendControl(p0, p1, bend);
  return Array.from({ length: 49 }, (_, i) => quadPoint(p0, c, p1, i / 48) as DiagramPoint);
}

const evenDist = (a: DiagramPoint, b: DiagramPoint, k: number): number => Math.hypot(a[0] - b[0], (a[1] - b[1]) * k);

/**
 * The arrow (of `kinds`) that carries an item from `start` to `end`: both its ends within `reach`
 * (even units) of those spots; of several, the one whose ends are nearest. Null when none does.
 */
function matchArrow(arrows: readonly DrillDiagramArrow[], kinds: readonly ArrowTool[], start: DiagramPoint, end: DiagramPoint, reach: number, k: number): DrillDiagramArrow | null {
  let best: DrillDiagramArrow | null = null;
  let bestD = Infinity;
  for (const a of arrows) {
    if (!kinds.includes(a.kind)) continue;
    const ds = evenDist(a.from, start, k);
    const de = evenDist(a.to, end, k);
    if (ds > reach || de > reach) continue;
    if (ds + de < bestD) {
      best = a;
      bestD = ds + de;
    }
  }
  return best;
}

function followPath(a: DrillDiagramArrow, start: DiagramPoint, end: DiagramPoint, k: number, reverse: boolean): FollowPath {
  const poly = arrowPathEven(a, k);
  return { poly, total: polylineLength(poly), offFrom: [start[0] - a.from[0], start[1] - a.from[1]], offTo: [end[0] - a.to[0], end[1] - a.to[1]], reverse };
}

/** The point at eased share `e` (0..1) of the way along the path (by length, so the speed is even), in diagram units. */
export function pointOnFollowPath(f: FollowPath, e: number, k: number): DiagramPoint {
  const s = f.reverse ? 1 - e : e;
  const [x, y] = pointAlong(f.poly, s * f.total).p;
  return [x + lerp(f.offFrom[0], f.offTo[0], s), y / k + lerp(f.offFrom[1], f.offTo[1], s)];
}

interface FollowPlan {
  players: Map<string, FollowPath>;
  /** By the object's index (things are tweened by index). */
  objects: Map<number, FollowPath>;
}

/** Plans per drill and frame pair: tweenFrames runs every animation frame, the paths only once. */
const followPlans = new WeakMap<DrillDiagram, Map<string, FollowPlan>>();

/**
 * Who follows which arrow between two NEIGHBOURING frames (another jump moves straight). The arrows
 * are the earlier frame's (shown while the move starts); going back retraces the same curve.
 */
function followPlan(d: DrillDiagram, a: DrillDiagram, b: DrillDiagram, from: number, to: number): FollowPlan {
  const key = `${from}>${to}`;
  const cached = followPlans.get(d)?.get(key);
  if (cached) return cached;
  const plan: FollowPlan = { players: new Map(), objects: new Map() };
  if (Math.abs(from - to) === 1) {
    const reverse = from > to;
    const [early, late] = reverse ? [b, a] : [a, b];
    const k = evenK(d);
    const disc = PITCH_WIDTH * (DISC_SHARE[d.area] ?? DISC_SHARE.half) * itemScaleOf(d);
    const lateById = new Map(late.players.map((p) => [p.id, p]));
    for (const p of early.players) {
      const q = lateById.get(p.id);
      if (!q || (q.x === p.x && q.y === p.y)) continue;
      const start: DiagramPoint = [p.x, p.y];
      const end: DiagramPoint = [q.x, q.y];
      const arrow = matchArrow(early.arrows, ['run', 'drib'], start, end, disc * ownScale(p) * FOLLOW_PLAYER_REACH, k);
      if (arrow) plan.players.set(p.id, followPath(arrow, start, end, k, reverse));
    }
    early.objects.forEach((o, i) => {
      const q = late.objects[i];
      if (o.type !== 'ball' || !q || (q.x === o.x && q.y === o.y)) return;
      const start: DiagramPoint = [o.x, o.y];
      const end: DiagramPoint = [q.x, q.y];
      // A long ball and a shot carry the ball too (concept mode; a drill has neither).
      const arrow = matchArrow(early.arrows, ['pass', 'drib', 'long', 'shot'], start, end, disc * ATTACH_REACH, k);
      if (arrow) plan.objects.set(i, followPath(arrow, start, end, k, reverse));
    });
  }
  const byPair = followPlans.get(d) ?? new Map<string, FollowPlan>();
  byPair.set(key, plan);
  followPlans.set(d, byPair);
  return plan;
}

/**
 * The picture `t` (0..1) of the way from frame `from` to frame `to`: every
 * player and thing (the ball included) moves eased (the Pelikirja's standard
 * curve) - along its run, dribble or pass arrow when the earlier frame has one
 * from its spot to its next spot (followPlan), else in a straight line; a thing
 * turns the short way. The arrows of `from` fade out over the first half, those
 * of `to` fade in over the second. Pure: the player calls it once per animation
 * frame (the arrow paths are worked out once per drill and frame pair).
 */
export function tweenFrames(d: DrillDiagram, from: number, to: number, t: number): FrameTween {
  const a = diagramAtFrame(d, from);
  const b = diagramAtFrame(d, to);
  const k = Math.max(0, Math.min(1, t));
  if (k <= 0) return { diagram: a, arrowOpacity: 1 };
  if (k >= 1) return { diagram: b, arrowOpacity: 1 };
  const e = easeStandard(k);
  const r1 = (n: number) => Math.round(n * 100) / 100;
  const plan = followPlan(d, a, b, clampFrame(d, from), clampFrame(d, to));
  const ek = evenK(d);
  const diagram: DrillDiagram = {
    ...b,
    players: b.players.map((p, i) => {
      const s = a.players[i];
      if (!s || s.id !== p.id) return p;
      const path = plan.players.get(p.id);
      if (path) {
        const [x, y] = pointOnFollowPath(path, e, ek);
        return { ...p, x: r1(x), y: r1(y) };
      }
      return { ...p, x: r1(lerp(s.x, p.x, e)), y: r1(lerp(s.y, p.y, e)) };
    }),
    objects: b.objects.map((o, i) => {
      const s = a.objects[i];
      if (!s) return o;
      const rot = lerpDeg(s.rot ?? 0, o.rot ?? 0, e);
      const { rot: _r, ...rest } = o;
      const path = plan.objects.get(i);
      const [x, y] = path ? pointOnFollowPath(path, e, ek) : [lerp(s.x, o.x, e), lerp(s.y, o.y, e)];
      return { ...rest, x: r1(x), y: r1(y), ...(rot ? { rot } : {}) };
    }),
    arrows: k < 0.5 ? a.arrows : b.arrows,
    // A step's own areas (concept mode) change with its arrows, at the middle; a drill's are the same in both.
    zones: k < 0.5 ? a.zones : b.zones,
  };
  return { diagram, arrowOpacity: k < 0.5 ? 1 - k * 2 : k * 2 - 1 };
}

// ---------------------------------------------------------------------------
// Editor state (reducer): the diagram, its undo history, the tool, the
// selection, a pending arrow start and a drag in progress. Pure so the
// component stays thin.
// ---------------------------------------------------------------------------

/** Undo steps kept; older ones drop off. */
export const DIAGRAM_UNDO_MAX = 50;

/** The tools that sit in the toolbar itself; any other tool goes to the "last used" slot. */
export const TOOLBAR_TOOLS: readonly DiagramTool[] = ['select', 'playerA', 'playerB', 'pass', 'run', 'drib'];

/** `via`: a route's waypoint (its `index`); `viaRemove`: the small "x" by the waypoint last touched. */
export type HandleKind = 'rotate' | 'from' | 'to' | 'bend' | 'resize' | 'via' | 'viaRemove' | 'stretch';

/** An undo step: the whole drill (every frame) and the frame that was shown. */
export interface EditorSnapshot {
  doc: DrillDiagram;
  frame: number;
}

export interface DiagramEditorState {
  /** The frame being edited as an ordinary diagram (what the board draws and every edit works on). */
  diagram: DrillDiagram;
  /** The whole drill: frame 1 and its phases (#33). Without phases it is `diagram`. */
  doc: DrillDiagram;
  /** The frame shown and edited (0 = frame 1). */
  frame: number;
  past: EditorSnapshot[];
  /**
   * The drawing from before the last sport change ("Laji", owner r18) and what that change made of it.
   * Changing the sport back while the drawing is still exactly that gives the earlier drawing back
   * whole (its quarter or eighth, its goal sizes), so a flip by mistake loses nothing.
   */
  courtFlip?: { before: DrillDiagram; after: DrillDiagram };
  tool: DiagramTool;
  selected: DiagramItemRef[];
  /** An arrow tool's first tap, waiting for the second. */
  arrowStart: DiagramPoint | null;
  /** The last tap could not place (a list is full). */
  full: boolean;
  /** "Select several": a tap adds or removes an item instead of replacing the selection. */
  multi: boolean;
  /**
   * How a dragged item lines up (owner 2026-12-13, "Kiinnitys"): `guides` = smart guides and a gentle
   * snap to other items' centres and the area's landmarks, `grid` = the light grid, `off` = free.
   */
  snapMode: SnapMode;
  /** The drag's alignment candidates (set at dragStart in `guides` mode; never saved). */
  align: AlignTargets | null;
  /** The guide lines showing now (board units; cleared when the drag ends; never saved or drawn in pictures). */
  guides: AlignGuides | null;
  /** The last tool picked from the palette (kept one tap away in the toolbar). */
  recent: DiagramTool;
  /** The last colour picked per kind of thing (the next one placed gets it). */
  colors: Partial<Record<DrillObjectType, DiagramColor>>;
  /** The diagram when a drag started: the drag is drawn from it and is one undo step. */
  dragBase: DrillDiagram | null;
  /** Consecutive edits with the same key (typing a label) are one undo step. */
  mergeKey: string | null;
  /** The pen's colour and width for the next stroke ("Kynä"). */
  pen: { color: PenColor; w: PenWidth };
  /**
   * Concept mode (the Pelikirja's own concepts, Issue #1270 PR 3): a ball at a dragged player's feet
   * goes along (a concept's ball belongs to its holder), a dropped ball settles at the feet of the
   * player it is dropped on, and an arrow gets no waypoints (a concept arrow has none). Absent for a drill.
   */
  concept?: true;
  /** Concept mode: the balls carried along by the drag going on (set at dragStart). */
  carry?: DiagramItemRef[];
}

export type SnapMode = 'guides' | 'grid' | 'off';
export const SNAP_MODES: readonly SnapMode[] = ['guides', 'grid', 'off'];

/** What the editor gives a drag in `guides` mode: the area's landmarks and the snap distance (board units). */
export interface AlignInput {
  landmarks: { xs: number[]; ys: number[] };
  /**
   * The pitch's lines an area's edge lines up with (owner r13: touchlines, goal lines, the halfway
   * line, the boxes' lines; Ruutu: its border), in board units. Optional.
   */
  edges?: { xs: number[]; ys: number[] };
  /** The snap distance per axis in board units (a fixed number of screen px at the current size and zoom). */
  tol: [number, number];
  /**
   * How far off a row (or a column) another item's centre may be and still count as in line for
   * the equal-spacing guides (owner r14), per axis in board units: about a disc's radius. Optional
   * (default: three snap distances).
   */
  band?: [number, number];
}

/** The drag's candidates, worked out once at its start (a drag move only searches the lists). */
export interface AlignTargets {
  /** The moving thing's centre at the start (one item's point; a group's box centre). */
  centre: DiagramPoint;
  /** Sorted candidate x / y values (other items' centres and the landmarks). */
  xs: number[];
  ys: number[];
  tol: [number, number];
  /**
   * Edges (owner r13): sorted lines an area's edge snaps to (other areas' edges and the pitch's
   * lines), and the moving area's own edges as offsets from `centre` (empty when what moves is not
   * one area square to the screen).
   */
  edges?: { xs: number[]; ys: number[]; offX: number[]; offY: number[] };
  /**
   * Equal spacing (owner r14): the other players', things' and texts' centres, and the row band;
   * only when one player, thing or text is dragged (a group or an area has none).
   */
  points?: DiagramPoint[];
  band?: [number, number];
}

/**
 * An equal-spacing marker (owner r14): a gap from `a` to `b` along the `axis` ('x': across, 'y':
 * along), drawn at `at` on the other axis (board units). Every gap of the snapped size in the row
 * shows one - the new gap and the ones it matches.
 */
export interface SpacingMark {
  axis: 'x' | 'y';
  a: number;
  b: number;
  at: number;
}

/** A vertical guide at `x` and / or a horizontal one at `y` (board units); the equal gaps' markers. */
export interface AlignGuides {
  x: number | null;
  y: number | null;
  spacing?: SpacingMark[];
}

const sortedUnique = (v: number[]): number[] => {
  const out: number[] = [];
  for (const n of [...v].sort((a, b) => a - b)) if (out.length === 0 || Math.abs(n - out[out.length - 1]) > 1e-6) out.push(n);
  return out;
};

/**
 * The alignment candidates for dragging `selected` in `d`: the centres of every other player, thing,
 * text and area (arrows are left out: their ends sit on players already, and their many points would
 * make the guides jump about), and the area's landmarks. The moving centre is one item's point, or a
 * group's box centre.
 */
export function alignTargets(d: DrillDiagram, selected: DiagramItemRef[], input: AlignInput): AlignTargets | null {
  const refs = validRefs(d, selected);
  if (refs.length === 0) return null;
  const pts = refs.map((r) => itemAnchor(d, r));
  const xs0 = pts.map((p) => p[0]);
  const ys0 = pts.map((p) => p[1]);
  const centre: DiagramPoint = [(Math.min(...xs0) + Math.max(...xs0)) / 2, (Math.min(...ys0) + Math.max(...ys0)) / 2];
  const xs: number[] = [...input.landmarks.xs];
  const ys: number[] = [...input.landmarks.ys];
  const take = (list: DiagramItemRef['list'], n: number) => {
    for (let index = 0; index < n; index++) {
      const ref = { list, index } as DiagramItemRef;
      if (hasRef(refs, ref)) continue;
      const [x, y] = itemAnchor(d, ref);
      xs.push(x);
      ys.push(y);
    }
  };
  take('players', d.players.length);
  take('objects', d.objects.length);
  take('texts', d.texts.length);
  take('zones', d.zones.length);
  // Edges: the other areas' edges and the pitch's lines; the moving area's own edges.
  const ex: number[] = [...(input.edges?.xs ?? [])];
  const ey: number[] = [...(input.edges?.ys ?? [])];
  d.zones.forEach((z, index) => {
    if (hasRef(refs, { list: 'zones', index })) return;
    const b = zoneBounds(z, d);
    if (!b) return;
    ex.push(b.x0, b.x1);
    ey.push(b.y0, b.y1);
  });
  const own = refs.length === 1 && refs[0].list === 'zones' ? zoneBounds(d.zones[refs[0].index], d) : null;
  // Equal spacing (owner r14): one point item dragged among the other point items.
  let points: DiagramPoint[] | undefined;
  if (refs.length === 1 && POINT_LISTS.includes(refs[0].list)) {
    points = [];
    for (const list of POINT_LISTS) {
      const n = (d[list] ?? []).length;
      for (let index = 0; index < n; index++) if (!hasRef(refs, { list, index })) points.push(itemAnchor(d, { list, index }));
    }
  }
  const edges = {
    xs: sortedUnique(ex),
    ys: sortedUnique(ey),
    offX: own ? [own.x0 - centre[0], own.x1 - centre[0]] : [],
    offY: own ? [own.y0 - centre[1], own.y1 - centre[1]] : [],
  };
  return {
    centre,
    xs: sortedUnique(xs),
    ys: sortedUnique(ys),
    tol: input.tol,
    edges,
    ...(points ? { points, band: input.band ?? [input.tol[0] * 3, input.tol[1] * 3] } : {}),
  };
}

/** Gaps shorter than this (board units) are not spacing (items on top of each other). */
const SPACING_MIN_GAP = 0.5;
/** Two gaps this close (board units) are equal (the stored points are rounded to 0.1). */
const SPACING_EPS = 0.11;

/**
 * Equal spacing on one axis (owner r14, as Figma's and Photoshop's): `p` (the dragged item's
 * centre) among `others` (the other items' centres). The items in line with it - centres within
 * `band` on the other axis - are its row. Where `p` could sit:
 * - beside a row item at the distance of a gap already in the row (the gap on its other side, if
 *   any, left alone - never past the next item);
 * - halfway between two neighbours (two equal gaps).
 * The nearest such place within `tol` of `p` wins; null when none is near. `marks` are every gap
 * of the snapped size in the row with the item put there (at least the new one and the one it
 * matches).
 */
export function spacingSnap(
  others: readonly DiagramPoint[],
  p: DiagramPoint,
  axis: 0 | 1,
  band: number,
  tol: number,
): { v: number; marks: SpacingMark[] } | null {
  const cross = axis === 0 ? 1 : 0;
  const row = others.filter((q) => Math.abs(q[cross] - p[cross]) <= band).sort((a, b) => a[axis] - b[axis]);
  if (row.length < 2) return null;
  const vs = row.map((q) => q[axis]);
  const gaps: number[] = [];
  for (let i = 1; i < vs.length; i++) if (vs[i] - vs[i - 1] >= SPACING_MIN_GAP) gaps.push(vs[i] - vs[i - 1]);
  const here = p[axis];
  let best: { v: number; d: number } | null = null;
  const consider = (v: number) => {
    const d = Math.abs(v - here);
    if (d <= tol && (!best || d < best.d - 1e-9)) best = { v, d };
  };
  for (let i = 0; i < vs.length; i++) {
    for (const g of gaps) {
      // Beside row item i, on either side, never reaching its neighbour on that side.
      const right = vs[i] + g;
      if (i === vs.length - 1 || right <= vs[i + 1] - SPACING_MIN_GAP) consider(right);
      const left = vs[i] - g;
      if (i === 0 || left >= vs[i - 1] + SPACING_MIN_GAP) consider(left);
    }
    if (i > 0 && vs[i] - vs[i - 1] >= 2 * SPACING_MIN_GAP) consider((vs[i - 1] + vs[i]) / 2);
  }
  if (!best) return null;
  const v = (best as { v: number }).v;
  // The row with the item put there: every gap the size of the item's own gap(s) gets a marker.
  const placed: DiagramPoint = axis === 0 ? [v, p[1]] : [p[0], v];
  const all = [...row, placed].sort((a, b) => a[axis] - b[axis]);
  const at = all.findIndex((q) => q === placed);
  const own = [at > 0 ? v - all[at - 1][axis] : null, at < all.length - 1 ? all[at + 1][axis] - v : null].filter(
    (g): g is number => g !== null && g >= SPACING_MIN_GAP,
  );
  const marks: SpacingMark[] = [];
  for (let i = 1; i < all.length; i++) {
    const g = all[i][axis] - all[i - 1][axis];
    if (!own.some((o) => Math.abs(o - g) <= SPACING_EPS)) continue;
    marks.push({ axis: axis === 0 ? 'x' : 'y', a: all[i - 1][axis], b: all[i][axis], at: (all[i - 1][cross] + all[i][cross]) / 2 });
  }
  // A lone gap matching nothing is not spacing (the midpoint between two items always matches itself).
  return marks.length >= 2 ? { v, marks } : null;
}

/** The nearest value in a sorted list within `tol` of `v` (binary search), or null. */
export function nearestWithin(sorted: number[], v: number, tol: number): number | null {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  let best: number | null = null;
  for (const i of [lo - 1, lo]) {
    if (i < 0 || i >= sorted.length) continue;
    const dist = Math.abs(sorted[i] - v);
    if (dist <= tol && (best === null || dist < Math.abs(best - v))) best = sorted[i];
  }
  return best;
}

/**
 * A drag by (dx, dy) with the guides: each axis whose moved centre is within the snap distance of a
 * candidate is pulled onto it and shows its guide. Worked out from the finger's whole move each time
 * (nothing kept), so moving on past the distance lets go by itself.
 */
export function alignDrag(t: AlignTargets, dx: number, dy: number): { dx: number; dy: number; guides: AlignGuides | null } {
  // Per axis the nearest pull: the centre onto a candidate, or (an area) one of its edges onto an edge line.
  const axis = (c0: number, d: number, centres: number[], lines: number[], offs: number[], tol: number): { d: number; g: number | null; dist: number } => {
    let best: { d: number; g: number; dist: number } | null = null;
    const g = nearestWithin(centres, c0 + d, tol);
    // (From the start centre, so a single item lands exactly on the value.)
    if (g !== null) best = { d: g - c0, g, dist: Math.abs(g - (c0 + d)) };
    for (const off of offs) {
      const e = nearestWithin(lines, c0 + off + d, tol);
      if (e === null) continue;
      const dist = Math.abs(e - (c0 + off + d));
      if (!best || dist < best.dist) best = { d: e - off - c0, g: e, dist };
    }
    return best ? { d: best.d, g: best.g, dist: best.dist } : { d, g: null, dist: Infinity };
  };
  const x = axis(t.centre[0], dx, t.xs, t.edges?.xs ?? [], t.edges?.offX ?? [], t.tol[0]);
  const y = axis(t.centre[1], dy, t.ys, t.edges?.ys ?? [], t.edges?.offY ?? [], t.tol[1]);
  // Equal spacing (owner r14): per axis, when nearer than the line-up (a line-up wins a tie). The row
  // is found from the other axis as it lands, so an item lined up on a row also spaces along it.
  const spacing: SpacingMark[] = [];
  if (t.points && t.band) {
    const fx = (ax: 0 | 1, cur: { d: number; g: number | null; dist: number }, cross: number) => {
      const c0 = t.centre[ax];
      const p: DiagramPoint = ax === 0 ? [c0 + cur.d, cross] : [cross, c0 + cur.d];
      // From the finger (not the lined-up spot), so a pull to a centre line and a pull to a gap compare fairly.
      const raw = ax === 0 ? dx : dy;
      p[ax] = c0 + raw;
      const s = spacingSnap(t.points!, p, ax, t.band![ax === 0 ? 1 : 0], t.tol[ax]);
      if (!s) return cur;
      const dist = Math.abs(s.v - (c0 + raw));
      if (dist >= cur.dist) return cur;
      spacing.push(...s.marks);
      return { d: s.v - c0, g: null, dist };
    };
    const nx = fx(0, x, t.centre[1] + y.d);
    const ny = fx(1, y, t.centre[0] + nx.d);
    x.d = nx.d;
    x.g = nx.g;
    y.d = ny.d;
    y.g = ny.g;
  }
  if (x.g === null && y.g === null && spacing.length === 0) return { dx: x.d, dy: y.d, guides: null };
  return { dx: x.d, dy: y.d, guides: { x: x.g, y: y.g, ...(spacing.length ? { spacing } : {}) } };
}

export type PlayerPatch = { label?: string; gk?: boolean; side?: 'A' | 'B' | 'N' };
export type ObjectPatch = { color?: DiagramColor; label?: string; goalSize?: GoalSize };
export type ArrowPatch = { n?: number | null; bend?: number; kind?: ArrowTool };
/** `step` / `label`: concept mode only (this step alone or every step; the area's word, '' = none). */
export type ZonePatch = { shade?: ZoneShade | null; color?: DiagramColor | null; step?: boolean; label?: string };
export type DrawingPatch = { color?: PenColor; w?: PenWidth };

export type DiagramEditorAction =
  | { type: 'tool'; tool: DiagramTool }
  /** A tap on the board. `hit` = the item under it (hitTest), `snap` = the arrow-end point (snapToPlayer). */
  | { type: 'tap'; at: DiagramPoint; hit: DiagramItemRef | null; snap?: DiagramPoint; text?: string }
  /** A drag starts (on an item: it joins or becomes the selection; on a handle: no hit). */
  | { type: 'dragStart'; hit?: DiagramItemRef; align?: AlignInput }
  /** The finger moved by (dx, dy) diagram units since the drag started. */
  | { type: 'dragMove'; dx: number; dy: number }
  | { type: 'duplicateFrame' }
  /** Concept mode: frame `index`'s step note (title, text, a new variation) set; one undo step. */
  /** A step's words (the step sheet's OK); with `placesFrom` the shown frame also takes that frame's places - one undo step. */
  | { type: 'stepNote'; index: number; note: DiagramStepNote; placesFrom?: number }
  /** Concept mode ("Uusi vaihtoehto"): the frame shown gets frame `from`'s places (its players and its ball); one undo step. */
  | { type: 'placesFrom'; from: number }
  /** Concept mode: player `id`'s highlight ring on or off in the frame shown; one undo step. */
  | { type: 'highlight'; id: string }
  /**
   * A handle of the single selected item dragged to the point. `index` = which
   * waypoint (`via`); `insertAt` = the drag started on the route's line there:
   * a new waypoint goes in at that spot and follows the finger.
   */
  | { type: 'dragHandle'; handle: HandleKind; at: DiagramPoint; index?: number; insertAt?: DiagramPoint; turn?: number; offset?: number }
  | { type: 'dragEnd' }
  | { type: 'dragCancel' }
  | { type: 'drawArrow'; kind: ArrowTool; from: DiagramPoint; to: DiagramPoint }
  | { type: 'drawZone'; tool: ZoneTool; from: DiagramPoint; to: DiagramPoint }
  /** The pen's finger path (diagram units), simplified into a stroke. */
  | { type: 'drawStroke'; points: DiagramPoint[] }
  /** A waypoint added to / taken from the single selected arrow. */
  | { type: 'addVia'; at: DiagramPoint }
  | { type: 'removeVia'; index: number }
  | { type: 'setDrawing'; patch: DrawingPatch }
  | { type: 'penStyle'; patch: DrawingPatch }
  | { type: 'lasso'; from: DiagramPoint; to: DiagramPoint }
  | { type: 'select'; refs: DiagramItemRef[] }
  | { type: 'deselect' }
  | { type: 'deleteSelected' }
  | { type: 'duplicate' }
  | { type: 'rotate'; deg: number }
  | { type: 'align'; how: AlignHow }
  | { type: 'numberPlayers' }
  | { type: 'nudge'; dx: number; dy: number }
  | { type: 'setPlayer'; patch: PlayerPatch }
  /** The selected players' and things' own size one step up / down, or back to normal (`reset`). */
  | { type: 'scaleItems'; dir: -1 | 1 }
  | { type: 'resetScale' }
  /** The selected players' and things' own size set to `value` (the selection sheet's slider). */
  | { type: 'setItemScale'; value: number }
  /** The drawing's size for every mark ("Merkkien koko"). */
  | { type: 'itemScale'; value: number }
  /** "Kentän viivat": the whole drill's lines style (every phase; one undo step). */
  | { type: 'lines'; value: PitchLinesStyle }
  /** Ruutu's size in metres (owner-approved r14), for the whole drill. */
  | { type: 'gridSize'; size: GridSize }
  /** The futsal court's size in metres (owner r20), for the whole drill. */
  | { type: 'courtSize'; size: GridSize }
  | { type: 'setObject'; patch: ObjectPatch }
  | { type: 'setArrow'; patch: ArrowPatch }
  | { type: 'setZone'; patch: ZonePatch }
  | { type: 'setText'; text: string }
  | { type: 'teamColor'; side: 'A' | 'B'; color: DiagramColor }
  | { type: 'formation'; id: FormationId }
  | { type: 'multi'; on: boolean }
  /** A long press on an item: "select several" on, the item added to the selection. */
  | { type: 'multiAdd'; hit: DiagramItemRef }
  /** The selection turned 90 degrees clockwise or mirrored, as one piece (transformSelection). */
  | { type: 'transform'; how: SelectionTransform }
  /** Lukitse (owner r14): every selected item locked or let free (one undo step). */
  | { type: 'lock'; on: boolean }
  /** "Tuo eteen" / "Vie taakse" (owner r14): the selection to the top / bottom of its layer. */
  | { type: 'order'; how: OrderHow }
  | { type: 'snap'; on: boolean }
  /** "Kiinnitys": guides (default), the grid, or off. */
  | { type: 'snapMode'; mode: SnapMode }
  | { type: 'undo' }
  | { type: 'clear' }
  | { type: 'area'; area: DrillDiagramArea }
  /** Which piece of the pitch the quarter or the eighth is (owner r19): the items keep their places. */
  | { type: 'areaPart'; part: number }
  /** Phases (#33): show frame `index`; "+" duplicates the frame shown; delete / move the frame shown. */
  | { type: 'frame'; index: number }
  | { type: 'addFrame' }
  | { type: 'removeFrame' }
  | { type: 'moveFrame'; dir: -1 | 1 }
  | { type: 'reset'; diagram: DrillDiagram }
  /** The drill's sport changed (owner r18): the drawing moves to that court; the undo steps are let go. */
  | { type: 'court'; court: GameType };

/** The editor's start; `court` = the sport of a new, empty drawing (owner r18). */
export const initialEditorState = (
  diagram: DrillDiagram | null | undefined,
  court: GameType = 'soccer',
  opts: { concept?: boolean } = {},
): DiagramEditorState => {
  const doc = diagram ? (hasPhases(diagram) ? withObjectIds(diagram) : diagram) : emptyDiagram('half', court);
  return {
    ...(opts.concept ? { concept: true as const } : {}),
    diagram: diagramAtFrame(doc, 0),
    doc,
    frame: 0,
    past: [],
    // An empty picture starts ready to place players; one with content starts on
    // select, so a first tap does not add a stray player (design review G1).
    tool: diagram && !isDiagramEmpty(diagram) ? 'select' : 'playerA',
    selected: [],
    arrowStart: null,
    full: false,
    multi: false,
    snapMode: 'guides',
    align: null,
    guides: null,
    recent: 'marker',
    colors: {},
    dragBase: null,
    mergeKey: null,
    pen: { color: 'white', w: 1 },
  };
};

interface CommitOptions {
  /** The selection after the change (default: kept while it still points at items). */
  selected?: DiagramItemRef[];
  mergeKey?: string;
}

const snapshot = (state: DiagramEditorState): EditorSnapshot => ({ doc: state.doc, frame: state.frame });

/** The drill with the edited frame put back, and that frame drawn again from it. */
function folded(state: DiagramEditorState, diagram: DrillDiagram): { doc: DrillDiagram; diagram: DrillDiagram } {
  const doc = foldFrame(state.doc, state.frame, diagram);
  // Concept mode always draws the frame again: its own areas follow the shared ones.
  return { doc, diagram: hasPhases(doc) || doc.stepNotes ? diagramAtFrame(doc, state.frame) : diagram };
}

/** A frame operation (#33): one undo step; the selection and a pending arrow are let go. */
function commitFrames(state: DiagramEditorState, doc: DrillDiagram, frame: number): DiagramEditorState {
  return {
    ...state,
    doc,
    frame,
    diagram: diagramAtFrame(doc, frame),
    past: [...state.past, snapshot(state)].slice(-DIAGRAM_UNDO_MAX),
    selected: [],
    arrowStart: null,
    full: false,
    mergeKey: null,
  };
}

function commit(state: DiagramEditorState, diagram: DrillDiagram, opts: CommitOptions = {}): DiagramEditorState {
  if (diagram === state.diagram) return opts.selected ? { ...state, selected: opts.selected } : state;
  const merge = !!opts.mergeKey && opts.mergeKey === state.mergeKey && state.past.length > 0;
  const next = folded(state, diagram);
  return {
    ...state,
    diagram: next.diagram,
    doc: next.doc,
    past: merge ? state.past : [...state.past, snapshot(state)].slice(-DIAGRAM_UNDO_MAX),
    selected: opts.selected ?? validRefs(next.diagram, state.selected),
    arrowStart: null,
    full: false,
    mergeKey: opts.mergeKey ?? null,
  };
}

const snapIf = (state: DiagramEditorState, p: DiagramPoint): DiagramPoint => (state.snapMode === 'grid' ? snapToGrid(p, state.diagram) : p);

/** The one selected item, if exactly one is selected. */
const single = (state: DiagramEditorState): DiagramItemRef | null => (state.selected.length === 1 ? state.selected[0] : null);

const patchAt = <I>(items: I[], index: number, patch: (item: I) => I): I[] => items.map((item, i) => (i === index ? patch(item) : item));

function applyHandle(
  state: DiagramEditorState,
  base: DrillDiagram,
  handle: HandleKind,
  rawAt: DiagramPoint,
  index = -1,
  insertAt?: DiagramPoint,
  turn = 0,
  /** A turn handle on the far side (DiagramHandle.offset): the item faces away from the finger. */
  offset = 0,
): DrillDiagram {
  const ref = single(state);
  // A locked item keeps its shape (owner r14; it shows no handles either).
  if (!ref || isLocked(base, ref)) return base;
  const area: AreaSpec = base;
  const at = handle === 'rotate' || handle === 'bend' || handle === 'stretch' ? clampPoint(rawAt) : snapIf(state, clampPoint(rawAt));
  if (handle === 'stretch' && ref.list === 'objects') {
    // A gate's width (owner r14) or a bench's length (r18): twice the finger's distance from its middle along its line, the middle kept.
    const o = base.objects[ref.index];
    if (!o || !isStretchObject(o.type)) return base;
    const k = evenK(area);
    const rad = ((o.rot ?? 0) * Math.PI) / 180;
    const along = Math.abs((at[0] - o.x) * Math.cos(rad) + (at[1] - o.y) * k * Math.sin(rad));
    const w = round1(Math.min(PITCH_WIDTH, Math.max(GATE_W_MIN, 2 * along)));
    return { ...base, objects: patchAt(base.objects, ref.index, (g) => ({ ...g, w })) };
  }
  if (handle === 'rotate') {
    // A text's turn is counted from the screen's up (textDrawnRot): the board's angle plus the display's turn.
    const angle = angleTo(itemAnchor(base, ref), at, area) + offset;
    return setRotation(base, ref, ref.list === 'texts' ? angle + turn : angle);
  }
  if (ref.list === 'arrows' && handle === 'via') {
    return {
      ...base,
      arrows: patchAt(base.arrows, ref.index, (a) => {
        if (!insertAt) return moveVia(a, index, at);
        const added = insertVia(a, insertAt, area);
        return added ? moveVia(added.arrow, added.index, at) : a;
      }),
    };
  }
  if (ref.list === 'arrows') {
    if (handle === 'bend') {
      const bend = bendFor(base.arrows[ref.index], at, area);
      return {
        ...base,
        arrows: patchAt(base.arrows, ref.index, (a) => {
          const { bend: _b, ...rest } = a;
          return bend === 0 ? rest : { ...rest, bend };
        }),
      };
    }
    if (handle === 'from' || handle === 'to') return { ...base, arrows: patchAt(base.arrows, ref.index, (a) => ({ ...a, [handle]: at })) };
  }
  if (ref.list === 'zones') {
    if (handle === 'from' || handle === 'to') {
      return {
        ...base,
        zones: patchAt(base.zones, ref.index, (l) =>
          l.kind !== 'line' ? l : handle === 'from' ? { ...l, x: at[0], y: at[1] } : { ...l, x2: at[0], y2: at[1] },
        ),
      };
    }
    if (handle === 'resize') return { ...base, zones: patchAt(base.zones, ref.index, (b) => resizeZoneTo(b, at, area)) };
  }
  return base;
}

/** The selected indexes of one list. */
const indexesOf = (state: DiagramEditorState, list: DiagramList): Set<number> =>
  new Set(state.selected.filter((r) => r.list === list).map((r) => r.index));

/** Concept mode: a new area belongs to the step it is drawn on (its "Näkyy" switch makes it shared). */
function conceptZone(state: DiagramEditorState, diagram: DrillDiagram, ref: DiagramItemRef): DrillDiagram {
  if (!state.concept || ref.list !== 'zones') return diagram;
  const z = diagram.zones[ref.index];
  if (!z || z.kind === 'line') return diagram;
  return { ...diagram, zones: patchAt(diagram.zones, ref.index, () => ({ ...z, step: true })) };
}

/** The longest word an area may carry (concept mode; the Pelikirja's longest is 16). */
export const ZONE_LABEL_MAX = 24;

/**
 * Concept mode: the one selected area to this step alone / every step (`step`), or its word (`label`,
 * '' = none). The area stays selected where the fold puts it (the shared areas come first).
 */
function patchConceptZone(state: DiagramEditorState, step: boolean | undefined, label: string | undefined): DiagramEditorState {
  const ref = single(state);
  if (!state.concept || !ref || ref.list !== 'zones') return state;
  const z = state.diagram.zones[ref.index];
  if (!z || z.kind === 'line') return state;
  let next: DrillDiagramZone = { ...z };
  if (step !== undefined) {
    const { step: _s, ...rest } = next;
    next = step ? { ...rest, step: true } : rest;
  }
  if (label !== undefined) {
    const { label: _l, ...rest } = next;
    const word = label.slice(0, ZONE_LABEL_MAX);
    next = word.trim() ? { ...rest, label: word } : rest;
  }
  if (JSON.stringify(next) === JSON.stringify(z)) return state;
  const others = state.diagram.zones.filter((_, i) => i !== ref.index);
  // Where the fold will put it: the shared areas first, then the step's own (only a new word: where it is).
  const moved = isStepZone(next) !== isStepZone(z);
  const at = !moved ? ref.index : isStepZone(next) ? others.length : others.filter((o) => !isStepZone(o)).length;
  const zones = [...others.slice(0, at), next, ...others.slice(at)];
  return commit(state, { ...state.diagram, zones }, { selected: [{ list: 'zones', index: at }], ...(label !== undefined ? { mergeKey: `label:${at}` } : {}) });
}

/** Concept mode, "Korostus": player `id`'s ring on or off in the step shown (one undo step). */
function toggleHighlight(state: DiagramEditorState, id: string): DiagramEditorState {
  const notes = state.doc.stepNotes;
  if (!notes) return state;
  const count = frameCount(state.doc);
  const all = Array.from({ length: count }, (_, i) => notes[i] ?? { title: '', text: '' });
  const note = all[state.frame];
  const had = note.highlights ?? [];
  all[state.frame] = { ...note, highlights: had.includes(id) ? had.filter((h) => h !== id) : [...had, id] };
  return { ...state, doc: { ...state.doc, stepNotes: all }, past: [...state.past, snapshot(state)].slice(-DIAGRAM_UNDO_MAX), full: false, mergeKey: null };
}

export function diagramEditorReducer(state: DiagramEditorState, action: DiagramEditorAction): DiagramEditorState {
  switch (action.type) {
    case 'tool':
      return {
        ...state,
        tool: action.tool,
        recent: TOOLBAR_TOOLS.includes(action.tool) ? state.recent : action.tool,
        selected: action.tool === 'select' ? state.selected : [],
        multi: action.tool === 'select' ? state.multi : false,
        arrowStart: null,
        full: false,
        mergeKey: null,
      };
    case 'tap': {
      const { tool } = state;
      // Round 5 (owner 2026-12-11): a tap on an existing item selects it whatever tool is on (the
      // tool stays). One exception: the second tap of a tapped arrow ends the arrow there (on a
      // player it snaps onto them), so "tap the start, tap the end" still reaches a player.
      // Concept mode, "Korostus": a tap on a player puts its ring on or off in this step (one undo step).
      if (tool === 'highlight' && state.concept) {
        if (action.hit?.list === 'players') {
          const id = state.diagram.players[action.hit.index]?.id;
          return id ? toggleHighlight(state, id) : state;
        }
        return state.selected.length > 0 ? { ...state, selected: [], full: false, mergeKey: null } : state;
      }
      if (action.hit && !(isArrowTool(tool) && state.arrowStart)) {
        const hit = action.hit;
        const one = single(state);
        // A tap on the line of the selected arrow adds a waypoint there (then drag its handle).
        if (!state.multi && !state.concept && hit.list === 'arrows' && one && sameRef(one, hit)) {
          return diagramEditorReducer(state, { type: 'addVia', at: action.at });
        }
        if (state.multi) {
          const next = hasRef(state.selected, hit) ? state.selected.filter((r) => !sameRef(r, hit)) : [...state.selected, hit];
          return { ...state, selected: next, full: false, mergeKey: null };
        }
        // Tap the selected item again to let go of it.
        return { ...state, selected: one && sameRef(one, hit) ? [] : [hit], arrowStart: null, full: false, mergeKey: null };
      }
      // Owner 2026-12-11: with something selected, a tap on the empty field only lets go of the
      // selection - nothing is placed and nothing moves. With nothing selected the tool works as
      // before (the sticky tool places its item).
      if (state.selected.length > 0) return { ...state, selected: [], full: false, mergeKey: null };
      // The pen draws with a moving finger only: a tap on the grass leaves no mark.
      if (tool === 'pen' || tool === 'select' || tool === 'highlight') return state;
      if (isArrowTool(tool)) {
        const end = clampPoint(snapIf(state, action.snap ?? action.at));
        if (!state.arrowStart) return { ...state, arrowStart: end, full: false, selected: [] };
        const start = state.arrowStart;
        // Same spot twice: no zero-length arrow; the start stays.
        if (start[0] === end[0] && start[1] === end[1]) return state;
        const result = addArrow(state.diagram, tool, start, end);
        return result.ok ? commit(state, result.diagram, { selected: [] }) : { ...state, arrowStart: null, full: true };
      }
      const color = isObjectTool(tool) ? state.colors[tool] : undefined;
      const result = placeItem(state.diagram, tool, snapIf(state, action.at), { color, text: action.text });
      if (!result.ok) return { ...state, full: true };
      // A new text or coach is selected so its words / name tag can be typed straight away.
      const pick = tool === 'text' || tool === 'coach';
      return commit(state, conceptZone(state, result.diagram, result.ref), { selected: pick ? [result.ref] : [] });
    }
    case 'dragStart': {
      let selected = state.selected;
      if (action.hit && !hasRef(selected, action.hit)) selected = state.multi ? [...selected, action.hit] : [action.hit];
      // The guides' candidates once, at the start (a move only searches them; ~40 items stay smooth).
      // A box's side handle (no hit, the one selected area): its edges' candidates (owner r13).
      const one = single(state);
      const boxHandle = !action.hit && one?.list === 'zones' && state.diagram.zones[one.index]?.kind === 'rect';
      // What moves (owner r14): the selected items that are not locked.
      const moving = unlockedRefs(state.diagram, selected);
      const align =
        state.snapMode === 'guides' && action.align && (action.hit || boxHandle) && moving.length > 0 ? alignTargets(state.diagram, moving, action.align) : null;
      // Concept mode: a ball at a moving player's feet goes along (it belongs to its holder).
      const carry = state.concept
        ? selectionCompanions(state.diagram, moving).whole.filter((r) => r.list === 'objects' && state.diagram.objects[r.index]?.type === 'ball')
        : undefined;
      return { ...state, selected, dragBase: state.diagram, arrowStart: null, full: false, mergeKey: null, align, guides: null, ...(carry ? { carry } : {}) };
    }
    case 'dragMove': {
      const base = state.dragBase;
      // Locked items stay where they are (owner r14); the rest of the selection moves.
      const moving = base ? [...unlockedRefs(base, state.selected), ...(state.carry ?? [])] : [];
      if (!base || moving.length === 0) return state;
      let { dx, dy } = action;
      let guides: AlignGuides | null = null;
      if (state.snapMode === 'grid') {
        const anchor = itemAnchor(base, moving[0]);
        const target = snapToGrid([anchor[0] + dx, anchor[1] + dy], base);
        dx = target[0] - anchor[0];
        dy = target[1] - anchor[1];
      } else if (state.snapMode === 'guides' && state.align) {
        ({ dx, dy, guides } = alignDrag(state.align, dx, dy));
      }
      const moved = translateItems(base, moving, dx, dy);
      // A goal on its own snaps onto a line it is brought near (its posts on it, the net out); in a
      // group only a goal that already sat on a line does (it keeps to its line, moved along it).
      // The whole drag stays one undo step (dragEnd).
      const goals = moving
        .filter((r) => r.list === 'objects' && base.objects[r.index] && (moving.length === 1 || goalOnLine(base.objects[r.index], base.area)))
        .map((r) => r.index);
      return { ...state, diagram: goals.reduce((d, i) => snapGoalAt(d, i), moved), guides };
    }
    case 'dragHandle': {
      const base = state.dragBase ?? state.diagram;
      const one = single(state);
      const side = action.handle === 'resize' ? resizeSideOf(action.index) : null;
      const box = one?.list === 'zones' ? base.zones[one.index] : undefined;
      if (one && isLocked(base, one)) return state;
      if (side && one && box?.kind === 'rect') {
        // A box's side or corner (owner r13): that side follows the finger, snapping to edges with the guides.
        const e = state.snapMode === 'guides' ? state.align?.edges : undefined;
        const snap = e ? { xs: e.xs, ys: e.ys, tol: state.align!.tol } : null;
        const r = resizeZoneSide(box, side, snapIf(state, clampPoint(action.at)), base, snap);
        return { ...state, dragBase: base, diagram: { ...base, zones: patchAt(base.zones, one.index, () => r.zone) }, guides: r.guides };
      }
      return { ...state, dragBase: base, diagram: applyHandle(state, base, action.handle, action.at, action.index, action.insertAt, action.turn, action.offset) };
    }
    case 'dragEnd': {
      const base = state.dragBase;
      if (!base) return state.guides || state.align ? { ...state, guides: null, align: null } : state;
      state = { ...state, guides: null, align: null };
      if (state.concept) {
        // A ball dropped on a player (or carried by one) settles at that player's feet.
        const balls = [...state.selected, ...(state.carry ?? [])].filter((r) => r.list === 'objects' && state.diagram.objects[r.index]?.type === 'ball');
        state = { ...state, diagram: settleBalls(state.diagram, balls.map((r) => r.index)), carry: undefined };
      }
      if (base === state.diagram || JSON.stringify(base) === JSON.stringify(state.diagram)) return { ...state, diagram: base, dragBase: null };
      // The drill itself did not change during the drag (only the frame drawn): fold the drag in now.
      return { ...state, ...folded(state, state.diagram), past: [...state.past, snapshot(state)].slice(-DIAGRAM_UNDO_MAX), dragBase: null, mergeKey: null };
    }
    case 'dragCancel':
      return state.dragBase ? { ...state, diagram: state.dragBase, dragBase: null, guides: null, align: null, carry: undefined } : state;
    case 'placesFrom': {
      if (action.from === state.frame || action.from < 0 || action.from >= frameCount(state.doc)) return state;
      const source = diagramAtFrame(state.doc, action.from);
      const players = new Map(source.players.map((p) => [p.id, p]));
      const balls = new Map(source.objects.filter((o) => o.id && o.type === 'ball').map((o) => [o.id as string, o]));
      return commit(state, {
        ...state.diagram,
        players: state.diagram.players.map((p) => {
          const q = players.get(p.id);
          return q ? { ...p, x: q.x, y: q.y } : p;
        }),
        objects: state.diagram.objects.map((o) => {
          const q = o.id ? balls.get(o.id) : undefined;
          return q ? { ...o, x: q.x, y: q.y } : o;
        }),
      });
    }
    case 'highlight':
      return state.concept && state.diagram.players.some((p) => p.id === action.id) ? toggleHighlight(state, action.id) : state;
    case 'stepNote': {
      if (!state.doc.stepNotes) return state;
      const count = frameCount(state.doc);
      if (action.index < 0 || action.index >= count) return state;
      const placed = action.placesFrom !== undefined ? diagramEditorReducer(state, { type: 'placesFrom', from: action.placesFrom }) : state;
      const notes = Array.from({ length: count }, (_, i) => placed.doc.stepNotes?.[i] ?? { title: '', text: '' });
      const sameNote = JSON.stringify(notes[action.index]) === JSON.stringify(action.note);
      if (sameNote && placed === state) return state;
      notes[action.index] = action.note;
      return { ...placed, doc: { ...placed.doc, stepNotes: notes }, past: [...state.past, snapshot(state)].slice(-DIAGRAM_UNDO_MAX), mergeKey: null };
    }
    case 'drawArrow': {
      const from = clampPoint(snapIf(state, action.from));
      const to = clampPoint(snapIf(state, action.to));
      if (from[0] === to[0] && from[1] === to[1]) return state;
      const result = addArrow(state.diagram, action.kind, from, to);
      return result.ok ? commit(state, result.diagram, { selected: [] }) : { ...state, arrowStart: null, full: true };
    }
    case 'drawZone': {
      const result = addZone(state.diagram, action.tool, snapIf(state, action.from), snapIf(state, action.to));
      return result.ok ? commit(state, conceptZone(state, result.diagram, result.ref), { selected: [result.ref] }) : { ...state, full: true };
    }
    case 'drawStroke': {
      const points = strokeFromPath(action.points, state.diagram);
      if (!points) return state;
      const result = addDrawing(state.diagram, points, state.pen.color, state.pen.w);
      return result.ok ? commit(state, result.diagram, { selected: [] }) : { ...state, full: true };
    }
    case 'addVia':
    case 'removeVia': {
      const ref = single(state);
      if (!ref || ref.list !== 'arrows') return state;
      const arrow = state.diagram.arrows[ref.index];
      let next: DrillDiagramArrow;
      if (action.type === 'removeVia') next = removeVia(arrow, action.index);
      else {
        const added = insertVia(arrow, snapIf(state, action.at), state.diagram);
        if (!added) return { ...state, full: true };
        next = added.arrow;
      }
      return next === arrow ? state : commit(state, { ...state.diagram, arrows: patchAt(state.diagram.arrows, ref.index, () => next) });
    }
    case 'setDrawing': {
      const idx = indexesOf(state, 'drawings');
      if (idx.size === 0) return state;
      const { color, w } = action.patch;
      const drawings = (state.diagram.drawings ?? []).map((d, i): DrillDiagramDrawing => {
        if (!idx.has(i)) return d;
        let next: DrillDiagramDrawing = color ? { ...d, color } : { ...d };
        if (w !== undefined) {
          const { w: _w, ...rest } = next;
          next = w === 2 ? { ...rest, w: 2 } : rest;
        }
        return next;
      });
      // The pen keeps the last colour / width picked.
      return { ...commit(state, { ...state.diagram, drawings }), pen: { ...state.pen, ...action.patch } };
    }
    case 'penStyle':
      return { ...state, pen: { ...state.pen, ...action.patch } };
    case 'lasso':
      return { ...state, selected: itemsInBox(state.diagram, action.from, action.to), mergeKey: null };
    case 'select':
      return { ...state, selected: validRefs(state.diagram, action.refs), mergeKey: null };
    case 'deselect':
      return { ...state, selected: [], mergeKey: null };
    case 'deleteSelected':
      return state.selected.length ? commit(state, removeItems(state.diagram, state.selected), { selected: [] }) : state;
    case 'duplicate': {
      const result = duplicateItems(state.diagram, state.selected);
      return result.ok ? commit(state, result.diagram, { selected: result.refs }) : { ...state, full: state.selected.length > 0 };
    }
    case 'rotate': {
      const refs = unlockedRefs(state.diagram, state.selected);
      // A concept stores its areas upright: a quarter turn swaps an area's width and height round its
      // centre instead of giving it an angle the concept would drop on save.
      if (state.doc.stepNotes && Math.abs(action.deg) === 90) {
        const zoneRefs = refs.filter((r) => r.list === 'zones');
        const rest = refs.filter((r) => r.list !== 'zones');
        let next = state.diagram;
        // Each area turns round its own centre (the same quarter turn a selection's "90°" gives it).
        for (const r of zoneRefs) {
          const turned = transformSelection(next, [r], 'rotate');
          if (turned.ok) next = turned.diagram;
        }
        return commit(state, rotateItems(next, rest, action.deg));
      }
      return commit(state, rotateItems(state.diagram, refs, action.deg));
    }
    case 'align':
      return commit(state, alignItems(state.diagram, unlockedRefs(state.diagram, state.selected), action.how));
    case 'numberPlayers':
      return commit(state, numberPlayers(state.diagram, state.selected));
    case 'nudge':
      return commit(state, translateItems(state.diagram, unlockedRefs(state.diagram, state.selected), action.dx, action.dy), { mergeKey: 'nudge' });
    case 'lock':
      return commit(state, setLocked(state.diagram, state.selected, action.on));
    case 'order': {
      const result = reorderItems(state.diagram, state.selected, action.how);
      return result.diagram === state.diagram ? state : commit(state, result.diagram, { selected: result.refs });
    }
    case 'scaleItems':
    case 'resetScale':
    case 'setItemScale': {
      // A locked item keeps its size (owner r14).
      const free = { ...state, selected: unlockedRefs(state.diagram, state.selected) };
      const players = indexesOf(free, 'players');
      const objects = indexesOf(free, 'objects');
      const texts = indexesOf(free, 'texts');
      if (players.size === 0 && objects.size === 0 && texts.size === 0) return state;
      const size = <I extends { scale?: number }>(item: I): I =>
        withOwnScale(
          item,
          action.type === 'resetScale' ? 1 : action.type === 'setItemScale' ? action.value : stepItemScale(ownScale(item), action.dir),
        );
      const next = {
        ...state.diagram,
        players: state.diagram.players.map((p, i) => (players.has(i) ? size(p) : p)),
        objects: state.diagram.objects.map((o, i) => (objects.has(i) ? size(o) : o)),
        texts: state.diagram.texts.map((x, i) => (texts.has(i) ? size(x) : x)),
      };
      const same =
        next.players.every((p, i) => ownScale(p) === ownScale(state.diagram.players[i])) &&
        next.objects.every((o, i) => ownScale(o) === ownScale(state.diagram.objects[i])) &&
        next.texts.every((x, i) => ownScale(x) === ownScale(state.diagram.texts[i]));
      if (same) return state;
      // Repeated taps on - / + (or a slide) for the same selection are one undo step.
      const key = `scale:${state.selected.map((r) => `${r.list}${r.index}`).join(',')}`;
      return commit(state, next, action.type === 'resetScale' ? {} : { mergeKey: key });
    }
    case 'itemScale': {
      const next = withItemScale(state.diagram, action.value);
      return next === state.diagram ? state : commit(state, next);
    }
    case 'lines': {
      const next = withLines(state.diagram, action.value);
      return next === state.diagram ? state : commit(state, next);
    }
    case 'gridSize': {
      const next = withGridSize(state.diagram, action.size);
      return next === state.diagram ? state : commit(state, next);
    }
    case 'courtSize': {
      const next = withCourtSize(state.diagram, action.size);
      return next === state.diagram ? state : commit(state, next);
    }
    case 'setPlayer': {
      const idx = indexesOf(state, 'players');
      if (idx.size === 0) return state;
      const { label, gk, side } = action.patch;
      const players = state.diagram.players.map((p, i) => {
        if (!idx.has(i)) return p;
        let next: DrillDiagramPlayer = side ? { ...p, side } : { ...p };
        if (gk !== undefined) {
          const { gk: _g, ...rest } = next;
          next = gk ? { ...rest, gk: true } : rest;
        }
        if (label !== undefined) {
          const { label: _l, ...rest } = next;
          const text = label.trim().slice(0, TRAINING_LIMITS.DIAGRAM_LABEL_MAX);
          next = text ? { ...rest, label: text } : rest;
        }
        return next;
      });
      return commit(state, { ...state.diagram, players }, label !== undefined ? { mergeKey: `label:${[...idx].join(',')}` } : {});
    }
    case 'setObject': {
      const idx = indexesOf(state, 'objects');
      if (idx.size === 0) return state;
      const { color, label, goalSize } = action.patch;
      const objects = state.diagram.objects.map((o, i) => {
        if (!idx.has(i)) return o;
        let next: DrillDiagramObject = color && COLOURED_OBJECTS.includes(o.type) ? { ...o, color } : { ...o };
        // A goal's size (owner r17); a goal on a line stays on it, kept whole along it (snapGoalToLine).
        if (goalSize && o.type === 'goal') {
          next = { ...next, goalSize };
          if (goalOnLine(next, state.diagram.area)) next = snapGoalToLine(next, state.diagram, itemScaleOf(state.diagram) * ownScale(next));
        }
        if (label !== undefined && o.type === 'coach') {
          const { label: _l, ...rest } = next;
          const text = label.trim().slice(0, TRAINING_LIMITS.DIAGRAM_TAG_MAX);
          next = text ? { ...rest, label: text } : rest;
        }
        return next;
      });
      // The colour is remembered for the next one of the same kind.
      const colors = { ...state.colors };
      if (color) for (const i of idx) colors[state.diagram.objects[i].type] = color;
      return { ...commit(state, { ...state.diagram, objects }, label !== undefined ? { mergeKey: `tag:${[...idx].join(',')}` } : {}), colors };
    }
    case 'setArrow': {
      const ref = single(state);
      if (!ref || ref.list !== 'arrows') return state;
      const { n, bend, kind } = action.patch;
      return commit(state, {
        ...state.diagram,
        arrows: patchAt(state.diagram.arrows, ref.index, (a) => {
          let next: DrillDiagramArrow = kind ? { ...a, kind } : { ...a };
          // A long ball takes the Pelikirja's curve when it becomes one (a straight line, no route),
          // and gives the curve back when it stops being one, as if drawn with that tool.
          if (kind && kind !== a.kind && bend === undefined && !a.via?.length) {
            if (kind === 'long' && !a.bend) next = { ...next, bend: LONG_BALL_BEND };
            else if (a.kind === 'long' && a.bend === LONG_BALL_BEND) {
              const { bend: _b, ...rest } = next;
              next = rest;
            }
          }
          if (bend !== undefined) {
            // "Straighten" (bend 0) takes a route's waypoints away too; a bend replaces them.
            const { bend: _b, via: _v, ...rest } = next;
            next = bend === 0 ? rest : { ...rest, bend: Math.max(-1, Math.min(1, bend)) };
          }
          if (n !== undefined) {
            const { n: _n, ...rest } = next;
            next = n === null || n < 1 ? rest : { ...rest, n: Math.min(TRAINING_LIMITS.DIAGRAM_ORDER_MAX, Math.round(n)) };
          }
          return next;
        }),
      });
    }
    case 'setZone': {
      const idx = indexesOf(state, 'zones');
      if (idx.size === 0) return state;
      const { shade, color, step, label } = action.patch;
      if (step !== undefined || label !== undefined) return patchConceptZone(state, step, label);
      const zones = state.diagram.zones.map((z, i): DrillDiagramZone => {
        if (!idx.has(i)) return z;
        let next: DrillDiagramZone = { ...z };
        if (color !== undefined) {
          const { color: _c, ...rest } = next;
          next = (color === null ? rest : { ...rest, color }) as DrillDiagramZone;
        }
        if (shade !== undefined && next.kind !== 'line') {
          const { shade: _s, ...rest } = next;
          next = shade === null ? rest : { ...rest, shade };
        }
        return next;
      });
      return commit(state, { ...state.diagram, zones });
    }
    case 'setText': {
      const ref = single(state);
      if (!ref || ref.list !== 'texts') return state;
      const text = action.text.slice(0, TRAINING_LIMITS.DIAGRAM_TEXT_MAX);
      // An emptied text keeps its words until it is deleted (no invisible items on the board).
      if (!text.trim()) return state;
      return commit(state, { ...state.diagram, texts: patchAt(state.diagram.texts, ref.index, (t) => ({ ...t, text })) }, { mergeKey: `text:${ref.index}` });
    }
    case 'teamColor': {
      if (state.diagram.teams?.[action.side] === action.color) return state;
      return commit(state, { ...state.diagram, teams: { ...(state.diagram.teams ?? {}), [action.side]: action.color } });
    }
    case 'formation': {
      const result = addFormation(state.diagram, action.id);
      return result.ok ? { ...commit(state, result.diagram, { selected: result.refs }), tool: 'select' } : { ...state, full: true };
    }
    case 'multi':
      return { ...state, multi: action.on, tool: action.on ? 'select' : state.tool, mergeKey: null };
    case 'multiAdd':
      // A long press on an item (owner r6d): "select several" goes on with the item in the selection
      // (what was selected stays); the tool becomes Valitse so the next taps add or remove.
      return {
        ...state,
        multi: true,
        tool: 'select',
        selected: hasRef(state.selected, action.hit) ? state.selected : [...state.selected, action.hit],
        arrowStart: null,
        full: false,
        mergeKey: null,
      };
    case 'transform': {
      // Turn / mirror the selection as one piece: one undo step; refused (nothing changes) if it would not fit.
      // A locked item stays as it is (owner r14).
      const result = transformSelection(state.diagram, unlockedRefs(state.diagram, state.selected), action.how);
      if (!result.ok) return state;
      // A goal that sat on a line and is still near one after the turn / mirror faces out again.
      const area = state.diagram.area;
      const was = new Set(state.selected.filter((r) => r.list === 'objects' && state.diagram.objects[r.index] && goalOnLine(state.diagram.objects[r.index], area)).map((r) => r.index));
      const turned = [...was].reduce((d, i) => snapGoalAt(d, i), result.diagram);
      return commit(state, turned);
    }
    case 'snap':
      return { ...state, snapMode: action.on ? 'grid' : 'guides' };
    case 'snapMode':
      return { ...state, snapMode: action.mode, guides: null, align: null };
    case 'undo': {
      if (state.past.length === 0) return { ...state, arrowStart: null };
      const previous = state.past[state.past.length - 1];
      return {
        ...state,
        doc: previous.doc,
        frame: previous.frame,
        diagram: diagramAtFrame(previous.doc, previous.frame),
        past: state.past.slice(0, -1),
        selected: [],
        arrowStart: null,
        full: false,
        mergeKey: null,
        dragBase: null,
      };
    }
    case 'clear':
      // Clear empties the whole drill: every frame goes with the items.
      return isDiagramEmpty(state.diagram) && !hasPhases(state.doc)
        ? state
        : // The drawing keeps its teams' colours, its size for the marks and its futsal court's size (the hall, owner r20).
          commitFrames(
            state,
            withItemScale(
              {
                ...emptyDiagram(state.diagram.area, courtOf(state.diagram), areaPartOf(state.diagram) ?? undefined),
                ...(state.diagram.teams ? { teams: state.diagram.teams } : {}),
                ...(state.diagram.courtSize ? { courtSize: state.diagram.courtSize } : {}),
              },
              itemScaleOf(state.diagram),
            ),
            0,
          );
    case 'frame': {
      const index = Math.max(0, Math.min(frameCount(state.doc) - 1, action.index));
      if (index === state.frame) return state;
      return { ...state, frame: index, diagram: diagramAtFrame(state.doc, index), selected: [], arrowStart: null, full: false, mergeKey: null, dragBase: null };
    }
    case 'addFrame': {
      // Concept mode: the new step starts where this one's arrows lead (addConceptFrame).
      const result = state.concept ? addConceptFrame(state.doc, state.frame) : addFrame(state.doc, state.frame);
      return result.ok ? commitFrames(state, result.diagram, result.frame) : state;
    }
    case 'duplicateFrame': {
      const result = duplicateFrame(state.doc, state.frame);
      return result.ok ? commitFrames(state, result.diagram, result.frame) : state;
    }
    case 'removeFrame': {
      const result = removeFrame(state.doc, state.frame);
      return result.ok ? commitFrames(state, result.diagram, result.frame) : state;
    }
    case 'moveFrame': {
      const result = moveFrame(state.doc, state.frame, action.dir);
      return result.ok ? commitFrames(state, result.diagram, result.frame) : state;
    }
    case 'area': {
      // A futsal drawing has no quarter or eighth (owner r18).
      const area = areaOnCourt(action.area, courtOf(state.diagram));
      if (area === state.diagram.area) return state;
      // The piece goes along between the quarter and the eighth (the same corner of the pitch), else the new area's default.
      const { areaPart: _p, ...rest } = state.diagram;
      const next = { ...rest, area, ...areaPartField(area, areaPartAcross(state.diagram.area, areaPartOf(state.diagram), area)) };
      // A new, still empty drawing takes the new area's size for the marks (unless the coach picked one);
      // a drawing with content keeps its look.
      const fresh = isDiagramEmpty(state.diagram) && !hasPhases(state.doc) && itemScaleOf(state.diagram) === defaultItemScale(state.diagram.area);
      return commit(state, fresh ? withItemScale(next, defaultItemScale(area)) : next);
    }
    case 'areaPart': {
      // Only the pitch's markings change: the board keeps its shape and every item its place (one undo step).
      const part = validAreaPart(state.diagram.area, action.part);
      if (part === undefined || part === areaPartOf(state.diagram)) return state;
      const { areaPart: _p, ...rest } = state.diagram;
      return commit(state, { ...rest, ...areaPartField(state.diagram.area, part) });
    }
    case 'reset':
      return initialEditorState(action.diagram);
    case 'court': {
      if (courtOf(state.doc) === action.court) return state;
      // Back to the sport of the last change with nothing drawn since: the drawing from before it, whole.
      const flip = state.courtFlip;
      const back = flip && flip.after === state.doc && courtOf(flip.before) === action.court;
      // Else the whole drill (every frame) on the new court. Its undo steps were on the old court: let
      // go, so an undo never takes the drawing back to a sport the drill no longer has.
      const doc = back ? flip.before : withCourt(state.doc, action.court);
      return {
        ...state,
        doc,
        diagram: diagramAtFrame(doc, state.frame),
        past: [],
        courtFlip: back ? undefined : { before: state.doc, after: doc },
        selected: [],
        arrowStart: null,
        mergeKey: null,
      };
    }
  }
}

// ---------------------------------------------------------------------------
// Handles of the selected item, in board pixels (the board draws them, the
// editor hit-tests them before the items).
// ---------------------------------------------------------------------------

export interface DiagramHandle {
  kind: HandleKind;
  /** Board pixels. */
  at: DiagramPoint;
  /** Which waypoint (`via`, `viaRemove`). */
  index?: number;
  /**
   * A turn handle on the item's far side (deg, 180): it sits opposite the way the item faces when that
   * side has no room on the screen (a goal on a line: the field side, never under the sheet or the bar).
   * Dragged, the item faces away from the finger by this much.
   */
  offset?: number;
}

/** A board-pixel rectangle (the part of the board on the screen). */
export interface BoardRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** How far inside the visible board a turn handle's middle stays (its 12 px ring and a little air). */
const HANDLE_INSET = 16;

/** How far the waypoint's "x" sits from it (up and right), in pixels. */
const VIA_REMOVE_GAP = 26;

/** How far a rotate handle sits beyond the item's edge, in pixels. */
const HANDLE_GAP = 22;

/** A box's turn handle sits this much further out (clear of its top edge's resize handle). */
const BOX_TURN_EXTRA = 14;

/** A box's side shorter than this on the screen (px) has no middle handle (its corners are enough). */
const EDGE_HANDLE_MIN_PX = 56;

export function handlesFor(
  d: DrillDiagram,
  ref: DiagramItemRef | null,
  width: number,
  height: number,
  discPx: number,
  /** The waypoint last touched: it gets an "x" to take it away. */
  activeVia: number | null = null,
  /** The display's turn: a text's turn handle sits above it on the screen. */
  turn = 0,
  /** The part of the board in view (board px; default the whole board): a turn handle stays inside it. */
  visible?: BoardRect,
): DiagramHandle[] {
  // A locked item shows no handles (owner r14): it is not resized, turned or reshaped.
  if (!ref || validRefs(d, [ref]).length === 0 || isLocked(d, ref)) return [];
  const sx = width / PITCH_WIDTH;
  const sy = height / PITCH_LENGTH;
  const px = (p: DiagramPoint): DiagramPoint => [p[0] * sx, p[1] * sy];
  const up = (c: DiagramPoint, deg: number, distPx: number): DiagramPoint => {
    const rad = (deg * Math.PI) / 180;
    return [c[0] + Math.sin(rad) * distPx, c[1] - Math.cos(rad) * distPx];
  };
  switch (ref.list) {
    case 'players':
      return [];
    case 'objects': {
      const o = d.objects[ref.index];
      if (!ROTATABLE_OBJECTS.includes(o.type)) return [];
      // Its drawn size (the r16 default sizes draw some things smaller: drawFactor).
      const size = discPx * itemScaleOf(d) * ownScale(o) * drawFactor(d, o.type);
      const reach = LONG_ALONG.includes(o.type) ? OBJECT_REACH[o.type] * size : Math.max(discPx, size) * 0.9;
      // Round where it is drawn (a goal on a line: half its depth out of the pitch).
      const centre = goalDrawnCentre(o, d.area, px([o.x, o.y]), size);
      const rot = o.rot ?? 0;
      const front = up(centre, rot, reach + HANDLE_GAP);
      // A gate (owner r14): its width from a handle on its right-hand cone (the middle stays).
      const stretch: DiagramHandle[] = isStretchObject(o.type) ? [{ kind: 'stretch', at: up(centre, rot + 90, stretchHalfPx(o, size, sx, d)) }] : [];
      // Owner 2026-12-13: the handle where it can be reached - on the side with room (a goal on the bottom
      // line faces down: its handle goes up, into the field, never under the sheet).
      const v = visible ?? { x0: 0, y0: 0, x1: width, y1: height };
      const room = (p: DiagramPoint) => Math.min(p[0] - v.x0, v.x1 - p[0], p[1] - v.y0, v.y1 - p[1]);
      if (room(front) >= HANDLE_INSET) return [{ kind: 'rotate', at: front }, ...stretch];
      const back = up(centre, rot + 180, reach + HANDLE_GAP);
      return [room(back) >= room(front) ? { kind: 'rotate', at: back, offset: 180 } : { kind: 'rotate', at: front }, ...stretch];
    }
    case 'texts': {
      const t = d.texts[ref.index];
      return [{ kind: 'rotate', at: up(px([t.x, t.y]), textDrawnRot(t, turn), textFontPx(width) * itemScaleOf(d) * ownScale(t) * 0.7 + HANDLE_GAP) }];
    }
    case 'arrows': {
      const a = d.arrows[ref.index];
      if (hasVia(a)) {
        const via = a.via ?? [];
        const out: DiagramHandle[] = [
          { kind: 'from', at: px(a.from) },
          { kind: 'to', at: px(a.to) },
          ...via.map((p, index): DiagramHandle => ({ kind: 'via', at: px(p), index })),
        ];
        if (activeVia !== null && activeVia >= 0 && activeVia < via.length) {
          const [x, y] = px(via[activeVia]);
          const g = VIA_REMOVE_GAP * Math.SQRT1_2;
          // Up and right of the point, kept on the board.
          out.push({ kind: 'viaRemove', at: [Math.min(width - 12, Math.max(12, x + g)), Math.max(12, y - g)], index: activeVia });
        }
        return out;
      }
      return [
        { kind: 'from', at: px(a.from) },
        { kind: 'to', at: px(a.to) },
        { kind: 'bend', at: px(arrowMiddle(a, d)) },
      ];
    }
    case 'drawings':
      return [];
    case 'zones': {
      const z = d.zones[ref.index];
      if (z.kind === 'line') {
        return [
          { kind: 'from', at: px([z.x, z.y]) },
          { kind: 'to', at: px([z.x2, z.y2]) },
        ];
      }
      const halfH = (z.h * sy) / 2;
      if (z.kind === 'circle') {
        return [
          { kind: 'resize', at: px(zoneCorner(z, d)) },
          { kind: 'rotate', at: up(px(zoneCentre(z)), z.rot ?? 0, halfH + HANDLE_GAP) },
        ];
      }
      // A box (owner r13): eight handles, corners and edge middles; an edge's middle only when that
      // side is long enough on the screen for it to sit clear of the corners. The turn handle a little
      // further out, clear of the top edge's handle.
      const c = px(zoneCentre(z));
      const rad = ((z.rot ?? 0) * Math.PI) / 180;
      const halfW = (z.w * sx) / 2;
      const out: DiagramHandle[] = [];
      RESIZE_SIDES.forEach(([hx, hy]) => {
        if ((hx === 0 && halfW * 2 < EDGE_HANDLE_MIN_PX) || (hy === 0 && halfH * 2 < EDGE_HANDLE_MIN_PX)) return;
        const lx = hx * halfW;
        const ly = hy * halfH;
        out.push({ kind: 'resize', at: [c[0] + lx * Math.cos(rad) - ly * Math.sin(rad), c[1] + lx * Math.sin(rad) + ly * Math.cos(rad)], index: resizeSideIndex(hx, hy) });
      });
      out.push({ kind: 'rotate', at: up(c, z.rot ?? 0, halfH + HANDLE_GAP + BOX_TURN_EXTRA) });
      return out;
    }
  }
}

/** The handle under a tap (board pixels), nearest first. */
export function hitHandle(handles: readonly DiagramHandle[], at: DiagramPoint, radiusPx: number): DiagramHandle | null {
  let found: { h: DiagramHandle; d: number } | null = null;
  for (const h of handles) {
    const dd = Math.hypot(h.at[0] - at[0], h.at[1] - at[1]);
    if (dd <= radiusPx && (!found || dd < found.d)) found = { h, d: dd };
  }
  return found?.h ?? null;
}
