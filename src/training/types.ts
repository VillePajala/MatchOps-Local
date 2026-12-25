/**
 * Training planner (Harjoitukset): the data model.
 *
 * Plan: docs/03-active-plans/training-planner-plan.md, section 4.1. Two stored
 * records, both whole documents (one record = one atomic save):
 * - `Drill` (harjoite): the coach's own drill library.
 * - `TrainingSession` (harjoitus): a dated practice for the whole age group
 *   (iteration 1, #2), with its harjoitteet in order - single ones and
 *   "Ryhmissä" parts (models A / B / C) - and the optional attendance inside it.
 *
 * A session keeps COPIES of what it uses (drill title, diagram, coaching points,
 * instructions): an edited or deleted drill never changes a past session.
 * Older stored shapes (warm-up and stations blocks) are converted on read.
 *
 * Everything read from storage or the cloud goes through `normalizeDrill` /
 * `normalizeTrainingSession`, which drop what is malformed instead of throwing,
 * so one damaged record never hides the rest of the library.
 */

import { ValidationError } from '@/interfaces/DataStoreErrors';
import type { GameType } from '@/types/game';
import { EQUIPMENT_GROUPS_MAX, isEquipmentKind, type EquipmentKind } from './equipment';

// ---------------------------------------------------------------------------
// Drills
// ---------------------------------------------------------------------------

export const DRILL_CATEGORIES = [
  'warmup',
  'technical',
  'tactical',
  'physical',
  'small_sided_game',
  'rondo',
  'set_piece',
  'goalkeeping',
  'cooldown',
  'other',
  // Iteration 1 PR 4 (#14, migration 081): Maalinteko and Pelit (the final game / match play).
  'finishing',
  'game',
] as const;
export type DrillCategory = (typeof DRILL_CATEGORIES)[number];

/**
 * One row of a drill's equipment (Välineet). The fields after `color` are the
 * phase 1 model (equipment.ts): older versions read only `type` and `quantity`.
 */
export interface DrillEquipment {
  /**
   * An own thing's name as the coach typed it ("liivisarja"), never translated;
   * for a fixed type (`kind`) its name when saved ("kartiota", "pallo / pelaaja").
   */
  type: string;
  /** How many (an auto row: the diagram's count x groups); per player: how many each player needs. */
  quantity: number;
  color?: string;
  /** A fixed type (EQUIPMENT_KINDS); absent = own text ("Oma väline"). */
  kind?: EquipmentKind;
  /** The count is per player ("1 / pelaaja"). */
  perPlayer?: true;
  /** Filled from the diagram ("Piirroksesta"), recomputed with it; absent = the coach's own row, never overwritten. */
  auto?: true;
  /** The drill's "× ryhmää" multiplier (2-20), on every row; absent = 1. */
  groups?: number;
}

/**
 * The fixed focus tags (painopisteet; owner 2026-12-04), stored as these ids and
 * translated in the UI (`training.focus.<id>`). A drill's `focusTags` holds these
 * ids and the coach's own free-text tags in one list; anything not in this list
 * is an own tag and is shown as typed.
 */
export const DRILL_FOCUS_TAGS = [
  'warmup',
  'passing',
  'dribbling',
  'shooting',
  'defending',
  'attacking',
  'transitions',
  'goalkeeping',
  'small_sided',
  'physical',
] as const;
export type DrillFocusTag = (typeof DRILL_FOCUS_TAGS)[number];
export const isFixedFocusTag = (tag: string): tag is DrillFocusTag =>
  (DRILL_FOCUS_TAGS as readonly string[]).includes(tag);

/** Where a drill comes from. Starter drills ship with the app and are never stored per user. */
export type DrillSource = 'own' | 'starter' | `club:${string}`;

/**
 * One still frame on the Pelikirja pitch (src/playbook/types.ts): x 0..68 across,
 * y 0..100 along it.
 *
 * Version 2 (plan section 13 #17, iteration 1 PR 3) is a superset of version 1:
 * more object kinds, rotation, curved and numbered arrows, circle and line
 * zones with shading and colour, text labels, player numbers, goalkeepers and
 * team colours. Every new field is optional, so a version 1 diagram is read as
 * version 2 unchanged (normalizeDrillDiagram) and draws exactly as before.
 * Phases (plan section 13.12 #33) are optional fields on version 2 (`phases`,
 * an object `id`), not a new version: an older app reads a phased diagram as
 * its first frame instead of "no picture". Real metres come later.
 */
export const DRILL_DIAGRAM_VERSION = 2;
/**
 * The areas a drawing can be on. `eighth` (owner r17, 2026-12-14): a quarter cut across, 34 x 26.25 m,
 * next to the halfway line. An older app reads an area it does not know as `full` (normalizeDrillDiagram).
 */
export const DRILL_DIAGRAM_AREAS = ['full', 'half', 'quarter', 'eighth', 'grid'] as const;
export type DrillDiagramArea = (typeof DRILL_DIAGRAM_AREAS)[number];

/**
 * The colours a drawing can store (team shirts, markers, zones); drawn from a fixed palette
 * (diagramShapes COLOR_HEX). Owner r16 (2026-12-14) added `gold` (a real yellow) and `sky` (a real
 * blue): the old `yellow` draws Joukkue A's white and `blue` the match view's navy, so both keep
 * their look for stored drawings. The editor offers a subset (PICKER_COLORS).
 */
export const DIAGRAM_COLORS = ['yellow', 'blue', 'red', 'green', 'orange', 'white', 'black', 'purple', 'gold', 'sky'] as const;
export type DiagramColor = (typeof DIAGRAM_COLORS)[number];

export interface DrillDiagramPlayer {
  id: string;
  x: number;
  y: number;
  /** A / B = the two teams of the drill, N = neutral (joker). */
  side: 'A' | 'B' | 'N';
  /** A shirt number or letter (up to 3 characters). */
  label?: string;
  /** A goalkeeper: drawn in the goalkeeper colour with the team colour round it. */
  gk?: true;
  /**
   * This player's own size, a multiple of the normal size
   * (DIAGRAM_ITEM_SCALE_MIN..MAX); absent = 1. The same in every frame.
   */
  scale?: number;
  /** Lukitse (owner r14): it cannot be dragged, resized or turned; absent = free. */
  locked?: true;
}

/** A player's or a thing's own size: the smallest and the largest multiple of the normal size. */
export const DIAGRAM_ITEM_SCALE_MIN = 0.5;
export const DIAGRAM_ITEM_SCALE_MAX = 2.5;
/** The drill-wide size of the marks (`DrillDiagram.itemScale`): the smallest and the largest. */
export const DIAGRAM_SIZE_MIN = 0.5;
export const DIAGRAM_SIZE_MAX = 1.5;

/**
 * The things on the field. Version 1 had cone, goal_small and ball; version 2
 * adds the rest: a full-size goal, a flat marker (lautaskartio), a pin (keila), a tall
 * cone, a mannequin, a pole, a ladder, a hurdle, a ring, a stack of balls and
 * the coach (with an optional name tag in `label`). Owner r14 adds a gate
 * (portti: two cones as one item, its width in `w`), a rebounder
 * (palautusseinä) and a corner flag (kulmalippu). Owner r18 adds a gym bench (penkki): turned
 * and stretched like the gate (its length in `w`).
 */
export const DRILL_OBJECT_TYPES = [
  'cone',
  'goal_small',
  'ball',
  'goal',
  'marker',
  'pin',
  'cone_tall',
  'mannequin',
  'pole',
  'ladder',
  'hurdle',
  'ring',
  'balls',
  'coach',
  'gate',
  'rebounder',
  'corner_flag',
  'bench',
] as const;
export type DrillObjectType = (typeof DRILL_OBJECT_TYPES)[number];
export interface DrillDiagramObject {
  /**
   * Set when the diagram has phases (#33): a frame says where the thing stands
   * by this id. Without phases things need no id (version 1 / 2 pictures).
   */
  id?: string;
  type: DrillObjectType;
  x: number;
  y: number;
  /** A palette colour (DIAGRAM_COLORS); a version 1 hex colour is kept as is (other text is dropped on read). */
  color?: string;
  /** Degrees clockwise, 0..359 (goals, mannequins, ladders, hurdles). */
  rot?: number;
  /** The coach's name tag (coach only). */
  label?: string;
  /** This thing's own size, as a player's `scale`; absent = 1. A goal grows in length and depth alike. */
  scale?: number;
  /**
   * A gate's width (portti, owner r14): from one cone to the other, in even units (x units; a y
   * distance times evenK), so it reads the same turned any way and on every area. Absent = the
   * default width (GATE_DEFAULT_R disc radii). A bench's length the same way (penkki, owner r18;
   * set when it is put down, absent = BENCH_DEFAULT_R disc radii). Gates and benches only.
   */
  w?: number;
  /**
   * A goal's size (owner r17, 2026-12-14: juniors play with portable goals): `8v8` = the 5 x 2 m
   * goal, `small` = 3 x 2 m (handball / futsal), `full` = 7.32 x 2.44 m. Goals only; absent = the
   * goal as drawn before r17 (the full-size width). A mini goal is its own type (`goal_small`).
   */
  goalSize?: GoalSize;
  /** Lukitse (owner r14): it cannot be dragged, resized or turned; absent = free. */
  locked?: true;
}

/** The sizes a goal can be (DrillDiagramObject.goalSize), in the editor's order. */
export const GOAL_SIZES = ['8v8', 'small', 'full'] as const;
export type GoalSize = (typeof GOAL_SIZES)[number];

/** The MVP subset of the Pelikirja arrow kinds (pass / run / dribble). */
export const DRILL_ARROW_KINDS = ['pass', 'run', 'drib'] as const;
/**
 * The Pelikirja's other arrow kinds (a long ball, a press, a shot): drawn only in the editor's concept
 * mode (Issue #1270 PR 4). Never part of a drill: normalizeDrillDiagram keeps DRILL_ARROW_KINDS only.
 */
export const CONCEPT_ARROW_KINDS = ['long', 'press', 'shot'] as const;
export interface DrillDiagramArrow {
  kind: (typeof DRILL_ARROW_KINDS)[number] | (typeof CONCEPT_ARROW_KINDS)[number];
  from: [number, number];
  to: [number, number];
  /** Sideways bend as a fraction of the arrow's length (-1..1), as in the Pelikirja; absent = straight. */
  bend?: number;
  /**
   * Waypoints of a route (a slalom between cones): the arrow runs as one smooth
   * curve from `from` through every point to `to` (at most DIAGRAM_VIA_MAX).
   * An arrow with waypoints has no `bend`; one without draws exactly as before.
   */
  via?: [number, number][];
  /** The order number shown on the arrow (1, 2, 3 ...). */
  n?: number;
  /** Lukitse (owner r14): its ends, bend and route cannot be dragged; absent = free. */
  locked?: true;
}

/**
 * The pen's colours a stroke can store and its widths (thin or thick). The pen offers white, gold
 * (a real yellow) and red (PEN_PICKER_COLORS, owner r16); `yellow` is kept for strokes saved before
 * it, which draw as before (Joukkue A's white).
 */
export const PEN_COLORS = ['white', 'yellow', 'red', 'gold'] as const;
export type PenColor = (typeof PEN_COLORS)[number];
/** The pen colours offered (owner r16): white, a real yellow, red. */
export const PEN_PICKER_COLORS: readonly PenColor[] = ['white', 'gold', 'red'];
export const PEN_WIDTHS = [1, 2] as const;
export type PenWidth = (typeof PEN_WIDTHS)[number];

/**
 * A freehand stroke ("Kynä"): the simplified points of the finger's path,
 * drawn as a smooth curve through them. Shared by every frame of a phased
 * drill, like zones and texts (moved in any frame, it moves in all).
 */
export interface DrillDiagramDrawing {
  points: [number, number][];
  color: PenColor;
  /** 1 = thin (default), 2 = thick. */
  w?: PenWidth;
  /** Lukitse (owner r14). */
  locked?: true;
}

export const ZONE_SHADES = ['light', 'dark'] as const;
export type ZoneShade = (typeof ZONE_SHADES)[number];

/**
 * A marked area. `rect` (version 1) and `circle` (an ellipse in the box) are
 * boxes: x, y = the top-left corner, rotated about the centre by `rot`; `line`
 * is a dividing line from (x, y) to (x2, y2).
 */
export type DrillDiagramZone =
  | {
      kind: 'rect' | 'circle';
      x: number;
      y: number;
      w: number;
      h: number;
      rot?: number;
      shade?: ZoneShade;
      color?: DiagramColor;
      locked?: true;
      /** Concept mode only (Issue #1270 PR 4): the area's word ("Tilaa"), drawn in it. A drill has none. */
      label?: string;
      /**
       * Concept mode only, in a frame's view (diagramAtFrame): the area belongs to this step alone
       * (kept in the step's note, DiagramStepNote.zones) rather than standing in every step.
       */
      step?: true;
    }
  | { kind: 'line'; x: number; y: number; x2: number; y2: number; color?: DiagramColor; locked?: true };

/** A short text on the field ("20 m", "Aloitus"). */
export interface DrillDiagramText {
  x: number;
  y: number;
  text: string;
  rot?: number;
  /** The text's own size, as a player's `scale` (owner r11: - / + for a text too); absent = 1. */
  scale?: number;
  /** Lukitse (owner r14). */
  locked?: true;
}

/** Where a player or a thing stands in a later frame (a thing may also be turned). */
export interface DrillFramePosition {
  x: number;
  y: number;
  rot?: number;
}

/**
 * A later frame of a phased drill (plan section 13.12 #33). Frame 1 is the
 * diagram itself; frames 2-4 hold only what moves:
 * - `at`: positions keyed by player id / thing id. An item missing from a frame
 *   stands where it stood in the frame before (so an item added later, or one
 *   that does not move, needs no entry).
 * - `arrows`: this frame's own arrows (frame 1's are the diagram's `arrows`).
 * Everything else - which items there are, their kind, colour, number and
 * name, the zones, the texts, the area and the team colours - is shared by all
 * frames: an item exists in every frame (added or deleted in any frame, it is
 * added to or deleted from all of them).
 */
export interface DrillDiagramFrame {
  at: Record<string, DrillFramePosition>;
  arrows: DrillDiagramArrow[];
}

/**
 * A frame's words in the editor's concept mode (the Pelikirja's own concepts, Issue #1270 PR 3): the
 * frame is a concept STEP with a title, a text and an optional "new variation" mark. `keep` is the
 * caller's own data for the step (what the editor cannot draw yet), carried along unread: copied with
 * a duplicated frame, moved and deleted with its frame, and in every undo step.
 */
export interface DiagramStepNote {
  title: string;
  text: string;
  /** "Uusi vaihtoehto": the step starts a new variation (the players jump to their places). */
  cut?: boolean;
  /**
   * The step's own areas (Issue #1270 PR 4): shown only in this frame, after the shared `zones`
   * (diagramAtFrame marks them `step`); edited like any area there and folded back here (foldFrame).
   */
  zones?: DrillDiagramZone[];
  /** The players with a highlight ring in this step (player ids; a deleted player's id is let go). */
  highlights?: string[];
  keep?: unknown;
}

export interface DrillDiagram {
  v: typeof DRILL_DIAGRAM_VERSION;
  area: DrillDiagramArea;
  players: DrillDiagramPlayer[];
  objects: DrillDiagramObject[];
  arrows: DrillDiagramArrow[];
  zones: DrillDiagramZone[];
  texts: DrillDiagramText[];
  /** The two teams' colours for this drill; absent = A white (Joukkue A's disc), B navy (`blue`). */
  teams?: { A?: DiagramColor; B?: DiagramColor };
  /** Frames 2-4 of a phased drill (#33); absent = one frame, drawn exactly as before. */
  phases?: DrillDiagramFrame[];
  /** Freehand pen strokes; absent = none. */
  drawings?: DrillDiagramDrawing[];
  /**
   * The size of every mark on the drawing ("Merkkien koko"): players, things,
   * texts and the arrows' width and heads, a multiple of the normal size
   * (DIAGRAM_SIZE_MIN..MAX). Positions do not change. Absent = 1, so a
   * drawing saved before it draws exactly as before. A drill on a big area
   * (a full pitch) wants smaller marks.
   */
  itemScale?: number;
  /**
   * How the pitch's lines are drawn ("Kentän viivat", owner-approved r10 2026-12-13): `all` (the
   * default when absent: every marking), `bounds` (the area's outer lines and the halfway line only,
   * the goals kept) or `faint` (every marking, dimmed). Drawn everywhere the drill is (editor, cards,
   * share picture, PDF); the Ruutu square has no markings, so it draws the same in every style.
   */
  lines?: PitchLinesStyle;
  /**
   * Ruutu's size in metres (owner-approved r14): `w` across the drawing's x axis, `h` along its y
   * axis, each GRID_SIZE_MIN..GRID_SIZE_MAX. Absent = 20 x 20 m (the size before it could be set),
   * so a drill saved before it draws exactly as before. Read only while the area is Ruutu; the
   * board's shape follows it, the items keep their positions on the board.
   */
  gridSize?: GridSize;
  /**
   * Which default sizes the marks draw at (owner r16, 2026-12-14): `2` = the r16 scale (smaller
   * players, small goals, ladders ... - DRAW_FACTOR in diagram.ts), set on every NEW drawing and on
   * the starter drills. Absent = the sizes before r16, so a drawing saved before it draws exactly as
   * it did (a coach may have sized a goal or a ladder to fit a lane).
   */
  sizes?: typeof DIAGRAM_SIZES_CURRENT;
  /**
   * The sport the drawing is on (owner r18, 2026-12-14): `futsal` = the futsal court (its size
   * `courtSize`, the blue floor, the 3 x 2 m goal); absent = soccer, so every drawing saved
   * before it draws as before. It travels with the drawing (a practice's copy, a share, the PDF), so
   * a picture always shows the drill's own sport, whoever shows it. A drill's `gameType` and its
   * drawing's court are kept the same (normalizeDrill). Futsal has no quarter or eighth: a futsal
   * drawing on one is read as the half court (normalizeDrillDiagram).
   */
  court?: 'futsal';
  /**
   * Which piece of the pitch a quarter or an eighth is (owner r19, 2026-12-14), numbered row by row
   * on a full pitch with one goal at the top: the quarters 0 top-left, 1 top-right, 2 bottom-left,
   * 3 bottom-right; the eighths in rows of two from the top goal line - 0-1 the top goal end, 2-3
   * next to the halfway line in the top half, 4-5 next to it in the bottom half, 6-7 the bottom goal
   * end. Every piece is stored with its goal end up (a piece of the far half turned round; an eighth is
   * shown turned since r21, its goal end on the right: displayTurned), so the
   * pieces differ only by a left-right mirror and, for an eighth, by which end it is (areaPartView);
   * the board keeps its shape and the items their places when the piece changes.
   * Absent on a quarter = 0 (the only quarter before r19). An eighth always stores it: one without it
   * was drawn before r19, when the eighth stood upright (26.25 m across x 34 m along), and reads as
   * piece 2 (that same piece) with its items turned onto the r19 board (eighthFromUpright). Kept
   * only on a quarter or an eighth (areaPartField).
   */
  areaPart?: number;
  /**
   * The futsal court's size in metres (owner r20, 2026-12-14): `w` across the drawing's x axis (the
   * court's width), `h` along its y axis (its length). Absent = FUTSAL_COURT_DEFAULT, 25 x 38 m (r18
   * drew 20 x 40 m; a futsal drawing saved then reads on the new default, its items keep their places
   * on the board). Read only on a futsal drawing's full or half court; kept only on a futsal drawing
   * and when not the default (normalizeDrillDiagram). The line markings keep their real sizes; the
   * court round them changes.
   */
  courtSize?: GridSize;
  /**
   * The editor's concept mode only (Issue #1270 PR 3): one note per frame (frame 1 first), kept in
   * step with the frames (added, duplicated, moved, deleted and undone with them). Never part of a
   * drill: a drill's drawing has none, and normalizeDrillDiagram drops it.
   */
  stepNotes?: DiagramStepNote[];
}

/** The current default-size scale a new drawing stores in `sizes` (owner r16). */
export const DIAGRAM_SIZES_CURRENT = 2;

/** Ruutu's size in metres, across (`w`) and along (`h`). */
export interface GridSize {
  w: number;
  h: number;
}
export const GRID_SIZE_MIN = 5;
export const GRID_SIZE_MAX = 60;
/** The size of a Ruutu saved before the size could be set. */
export const GRID_SIZE_DEFAULT: GridSize = { w: 20, h: 20 };
/** The size menu's ready choices ("Oma koko" sets any other). */
export const GRID_SIZE_PRESETS: readonly GridSize[] = [
  { w: 10, h: 10 },
  { w: 15, h: 15 },
  { w: 20, h: 20 },
  { w: 30, h: 20 },
];
/** The ready choices on futsal (owner r18): indoor sizes, none bigger than the r18 half court (20 x 20 m). */
export const FUTSAL_GRID_SIZE_PRESETS: readonly GridSize[] = [
  { w: 10, h: 10 },
  { w: 15, h: 15 },
  { w: 20, h: 20 },
  { w: 10, h: 20 },
];
/**
 * The futsal court's size (owner r20, 2026-12-14). The default 25 m wide x 38 m long (the widest the
 * international rules allow: owner, the long 2:1 court "looks odd"). A coach's own size is within the
 * rules' limits, 16..25 m wide and 25..42 m long, in whole metres; the ready "small hall" 15 x 30 m is
 * the one size under them, so a stored width may be 15 (FUTSAL_COURT_STORED_W_MIN).
 */
export const FUTSAL_COURT_DEFAULT: GridSize = { w: 25, h: 38 };
export const FUTSAL_COURT_W_MIN = 16;
export const FUTSAL_COURT_W_MAX = 25;
export const FUTSAL_COURT_L_MIN = 25;
export const FUTSAL_COURT_L_MAX = 42;
/** The ready "small hall" (pieni sali), 15 m wide x 30 m long: the one size under the rules' width. */
export const FUTSAL_COURT_SMALL_HALL: GridSize = { w: 15, h: 30 };
/** The narrowest stored width: the small hall's. */
export const FUTSAL_COURT_STORED_W_MIN = FUTSAL_COURT_SMALL_HALL.w;
/** The court's ready sizes in the "..." menu (shown length x width: 38 x 25, 40 x 20, 40 x 25, 30 x 15). */
export const FUTSAL_COURT_PRESETS: readonly GridSize[] = [
  FUTSAL_COURT_DEFAULT,
  { w: 20, h: 40 },
  { w: 25, h: 40 },
  FUTSAL_COURT_SMALL_HALL,
];

const wholeIn = (v: unknown, min: number, max: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(max, Math.max(min, v))) : null;

/** A coach's own court width / length in whole metres within the rules' limits, or null when not a number. */
export const futsalCourtWidth = (v: unknown): number | null => wholeIn(v, FUTSAL_COURT_W_MIN, FUTSAL_COURT_W_MAX);
export const futsalCourtLength = (v: unknown): number | null => wholeIn(v, FUTSAL_COURT_L_MIN, FUTSAL_COURT_L_MAX);

/** The futsal court's size of a drawing (absent or invalid = the default 25 x 38 m). */
export const courtSizeOf = (d: Pick<DrillDiagram, 'courtSize'> | null | undefined): GridSize => {
  const w = wholeIn(d?.courtSize?.w, FUTSAL_COURT_STORED_W_MIN, FUTSAL_COURT_W_MAX);
  const h = futsalCourtLength(d?.courtSize?.h);
  return w !== null && h !== null ? { w, h } : FUTSAL_COURT_DEFAULT;
};

/** Ruutu's ready sizes for a sport. */
export const gridSizePresets = (court: GameType): readonly GridSize[] => (court === 'futsal' ? FUTSAL_GRID_SIZE_PRESETS : GRID_SIZE_PRESETS);

/** One side of Ruutu in whole metres within the bounds, or null when not a number. */
export const gridSide = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(GRID_SIZE_MAX, Math.max(GRID_SIZE_MIN, v))) : null;

/** Ruutu's size (absent or invalid = 20 x 20 m). */
export const gridSizeOf = (d: Pick<DrillDiagram, 'gridSize'> | null | undefined): GridSize => {
  const w = gridSide(d?.gridSize?.w);
  const h = gridSide(d?.gridSize?.h);
  return w !== null && h !== null ? { w, h } : GRID_SIZE_DEFAULT;
};

/**
 * What decides a board's shape: its area and, for Ruutu, its size. A diagram is one; an area alone
 * reads Ruutu at its default size (20 x 20 m) - pass the diagram wherever it is at hand.
 */
export type AreaSpec = DrillDiagramArea | Pick<DrillDiagram, 'area' | 'gridSize' | 'court' | 'areaPart' | 'courtSize'>;

/** The sport of a drawing (absent court = soccer). */
export const courtOf = (d: Pick<DrillDiagram, 'court'> | null | undefined): GameType => (d?.court === 'futsal' ? 'futsal' : 'soccer');

/** The sport of an AreaSpec (an area alone: soccer). */
export const courtOfSpec = (spec: AreaSpec): GameType => (typeof spec === 'string' ? 'soccer' : courtOf(spec));

/** The areas a sport offers (owner r18): futsal has no quarter or eighth (its half court is already the small pitch). */
export const FUTSAL_AREAS: readonly DrillDiagramArea[] = ['full', 'half', 'grid'];
export const areasFor = (court: GameType): readonly DrillDiagramArea[] => (court === 'futsal' ? FUTSAL_AREAS : DRILL_DIAGRAM_AREAS);

/** An area as the sport has it: on futsal a quarter or an eighth (never offered there) is the half court. */
export const areaOnCourt = (area: DrillDiagramArea, court: GameType): DrillDiagramArea =>
  court === 'futsal' && !FUTSAL_AREAS.includes(area) ? 'half' : area;

/** The area of an AreaSpec (a futsal drawing's quarter or eighth reads as its half court). */
export const areaOf = (spec: AreaSpec): DrillDiagramArea => (typeof spec === 'string' ? spec : areaOnCourt(spec.area, courtOf(spec)));

/** How many pieces of the pitch an area can be (owner r19): the quarter 4, the eighth 8, any other none. */
export const areaPartCount = (area: DrillDiagramArea): number => (area === 'quarter' ? 4 : area === 'eighth' ? 8 : 0);

/**
 * The piece an area is when none is stored (owner r19): the quarter and the eighth there were before
 * r19 - the top-left quarter, and the eighth next to the halfway line under it.
 */
export const defaultAreaPart = (area: DrillDiagramArea): number => (area === 'eighth' ? 2 : 0);

/** A stored piece when it is one of the area's (a whole number in range), else undefined. */
export const validAreaPart = (area: DrillDiagramArea, value: unknown): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < areaPartCount(area) ? value : undefined;

/**
 * The stored `areaPart` for an area and a piece (owner r19): an eighth always stores its piece (its
 * absence marks an eighth from before r19, see DrillDiagram.areaPart), a quarter only one other than
 * 0, any other area none. An invalid or missing piece is the area's default.
 */
export const areaPartField = (area: DrillDiagramArea, part?: number): { areaPart?: number } => {
  if (areaPartCount(area) === 0) return {};
  const p = validAreaPart(area, part) ?? defaultAreaPart(area);
  return area === 'eighth' || p !== 0 ? { areaPart: p } : {};
};

/** The piece of an AreaSpec (owner r19): its stored one or the area's default; null on an area with no pieces. */
export const areaPartOf = (spec: AreaSpec): number | null => {
  const area = areaOf(spec);
  if (areaPartCount(area) === 0) return null;
  return (typeof spec === 'string' ? undefined : validAreaPart(area, spec.areaPart)) ?? defaultAreaPart(area);
};

/**
 * How a piece is drawn on its board (owner r19), always with its goal end up (an eighth is shown turned
 * since r21, its goal end on the right, its touchline at the top: displayTurned): `mirror` = its touchline on the
 * right (the top-right piece, or a piece of the far half that was turned round from the left), and
 * for an eighth `goalEnd` = the half of its quarter at the goal line (else the half at the halfway
 * line). The quarter's default piece and the eighth's are unmirrored.
 */
export function areaPartView(area: DrillDiagramArea, part: number | null): { mirror: boolean; goalEnd: boolean } {
  if (part === null || areaPartCount(area) === 0) return { mirror: false, goalEnd: false };
  const col = part % 2;
  const row = Math.floor(part / 2);
  // The far half (quarter row 1; eighth rows 2-3) is turned round: its left piece shows mirrored.
  const far = area === 'quarter' ? row === 1 : row >= 2;
  return { mirror: far ? col === 0 : col === 1, goalEnd: area === 'eighth' && (row === 0 || row === 3) };
}

/**
 * The piece of `to` that matches piece `part` of `from` when the coach switches between the quarter
 * and the eighth (owner r19): the quarter's eighth at the halfway line, the eighth's own quarter - the
 * same corner of the pitch. Any other switch: undefined (the new area's default).
 */
export function areaPartAcross(from: DrillDiagramArea, part: number | null, to: DrillDiagramArea): number | undefined {
  if (part === null) return undefined;
  const col = part % 2;
  const row = Math.floor(part / 2);
  if (from === 'quarter' && to === 'eighth') return (row === 0 ? 1 : 2) * 2 + col;
  if (from === 'eighth' && to === 'quarter') return (row < 2 ? 0 : 1) * 2 + col;
  return undefined;
}

/** The futsal court's size of an AreaSpec (an area alone: the default; read only on futsal). */
export const courtSizeOfSpec = (spec: AreaSpec): GridSize => (typeof spec === 'string' ? FUTSAL_COURT_DEFAULT : courtSizeOf(spec));

/** Ruutu's size of an AreaSpec (an area alone: the default). */
export const gridSizeOfSpec = (spec: AreaSpec): GridSize => (typeof spec === 'string' ? GRID_SIZE_DEFAULT : gridSizeOf(spec));

export const PITCH_LINES_STYLES = ['all', 'bounds', 'faint'] as const;
export type PitchLinesStyle = (typeof PITCH_LINES_STYLES)[number];

/** The drill's lines style (absent or unknown = `all`). */
export const linesOf = (d: Pick<DrillDiagram, 'lines'> | null | undefined): PitchLinesStyle =>
  d?.lines && (PITCH_LINES_STYLES as readonly string[]).includes(d.lines) ? d.lines : 'all';

/**
 * A harjoite's three text lists (r29 O10): "Painopisteet" (`coachingPoints`, the one shown
 * first everywhere) and the optional "Tekninen sisältö" / "Taktinen sisältö". Different
 * content, each under its own heading; an empty list is shown nowhere.
 */
export const POINT_LISTS = ['goals', 'technical', 'tactical'] as const;
export type PointListKind = (typeof POINT_LISTS)[number];
export interface PointList {
  kind: PointListKind;
  points: string[];
}

type WithPointLists = { coachingPoints?: string[]; technicalPoints?: string[]; tacticalPoints?: string[] };

/** A harjoite's filled lists in their fixed order (blank lines dropped; empty lists left out). */
export function pointListsOf(item: WithPointLists | null | undefined): PointList[] {
  if (!item) return [];
  const clean = (list?: string[]) => (list ?? []).map((p) => p.trim()).filter(Boolean);
  const lists: PointList[] = [
    { kind: 'goals', points: clean(item.coachingPoints) },
    { kind: 'technical', points: clean(item.technicalPoints) },
    { kind: 'tactical', points: clean(item.tacticalPoints) },
  ];
  return lists.filter((l) => l.points.length > 0);
}

export interface Drill {
  id: string;
  name: string;
  category: DrillCategory;
  durationMinutes: number;
  description: string;
  coachingPoints: string[];
  equipment: DrillEquipment[];
  diagram: DrillDiagram | null;
  gameType: GameType;
  isFavorite: boolean;
  source: DrillSource;
  /**
   * The ages the drill suits, in years (#31: a library filter; 3-25, min <= max,
   * either end may be open). Migration 083. Replaces the starter drills' age
   * groups ("6-8"): an older own copy's `ageGroups` is read as this range.
   */
  ageMin?: number;
  ageMax?: number;
  /** "Helpota" / "Vaikeuta" (#31): how to make the drill easier / harder. Migration 083. */
  easier?: string;
  harder?: string;
  /** How many players the drill suits (1-99, min <= max); either end may be open. Migration 073. */
  playersMin?: number;
  playersMax?: number;
  /** Fixed focus tag ids (DRILL_FOCUS_TAGS) and own tags; absent when none. Migration 073. */
  focusTags?: string[];
  /**
   * "Tekninen sisältö" / "Taktinen sisältö" (r29 O10, migration 085): two optional lists of
   * their own beside `coachingPoints` (always "Painopisteet"). Absent = none; an empty list
   * is shown nowhere. (They replaced the 080 heading choice, whose old values are ignored.)
   */
  technicalPoints?: string[];
  tacticalPoints?: string[];
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Training sessions
// ---------------------------------------------------------------------------

export const TRAINING_SESSION_STATUSES = ['planned', 'done', 'cancelled'] as const;
export type TrainingSessionStatus = (typeof TRAINING_SESSION_STATUSES)[number];

/** Exactly these four (plan Q6): no health status, no free text per child. */
export const ATTENDANCE_STATUSES = ['present', 'absent', 'late', 'excused'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export interface AttendanceEntry {
  playerId: string;
  status: AttendanceStatus;
}

export const TRAINING_BLOCK_PHASES = ['warmup', 'main', 'cooldown', 'break'] as const;
export type TrainingBlockPhase = (typeof TRAINING_BLOCK_PHASES)[number];

interface TrainingBlockBase {
  id: string;
  phase: TrainingBlockPhase;
  /** The unit's length. A groups part keeps it equal to its own total (groupsBlockMinutes). */
  minutes: number;
  focus?: string;
}

/**
 * A level variant of a harjoite (plan section 13 #13): what a group of this
 * level does instead ("Kilpa: 6v6 ..."). Used only with level groups; level
 * names are coach-internal.
 */
export interface LevelVariant {
  levelId: string;
  text: string;
}

/** What a session copies from a drill when the drill is added (a snapshot). */
export interface DrillCopy {
  /** The library drill it came from; null for a harjoite made only for this practice. */
  drillId: string | null;
  /** The drill's name at the time it was added, or the harjoite's own title. */
  title?: string;
  diagram?: DrillDiagram | null;
  coachingPoints?: string[];
  /** "Tekninen sisältö" / "Taktinen sisältö" (O10), copied with the drill. */
  technicalPoints?: string[];
  tacticalPoints?: string[];
  /** The instructions (several paragraphs). A converted warm-up block's sections land here. */
  description?: string;
  /** "Helpota" / "Vaikeuta" (#31), copied with the drill. */
  easier?: string;
  harder?: string;
  levelVariants?: LevelVariant[];
}

/**
 * A harjoite marked as one rasti (station) of a rasti section (owner
 * 2026-12-18, Q1): consecutive equal-length harjoitteet that the groups do at
 * the same time, rotating at a signal. Every block of a section carries the
 * same `section` id and `groups` (how many groups rotate; the number of rastit
 * by default). A section is a run of adjacent blocks with the same id; a run
 * shorter than two blocks is no section (normalizeRastiMarks).
 */
export interface RastiMark {
  section: string;
  groups: number;
}

/** One harjoite in the practice's order (the warm-up is an ordinary harjoite, #7). */
export interface ActivityBlock extends TrainingBlockBase, DrillCopy {
  type: 'activity';
  /** Set when the harjoite is a rasti of a rasti section. */
  rasti?: RastiMark;
}

/**
 * How a "Ryhmissä" part runs (owner 2026-12-06, plan section 13 #7):
 * - same: A - every coach runs the SAME harjoitteet with their own group, in
 *   turn; nobody moves.
 * - rotate: B - each harjoite is a piste with its coach; the groups rotate
 *   every rotationMinutes (the earlier "stations").
 * - coachMoves: C - like B, but each coach moves with their own group.
 */
export const GROUP_MODELS = ['same', 'rotate', 'coachMoves'] as const;
export type GroupModel = (typeof GROUP_MODELS)[number];

/** How the players were put into the groups (#13): levels spread evenly, by level, or by hand. */
export const GROUPING_MODES = ['mixed', 'level', 'hand'] as const;
export type GroupingMode = (typeof GROUPING_MODES)[number];

/** A harjoite inside a groups part: in model A one of the turns, in B / C a piste. */
export interface PartDrill extends DrillCopy {
  id: string;
  /** Model A: this harjoite's minutes. B / C: every piste lasts the part's rotation. */
  minutes: number;
  /** Model B: the coaches at this piste. */
  coachIds: string[];
  focus?: string;
}

export interface TrainingGroup {
  id: string;
  /** The coach's own name for the group (#12); shown as "Group n" when absent. */
  name?: string;
  /**
   * The players (player ids). When no group of the part has players the
   * attending players are split evenly on the day.
   */
  playerIds: string[];
  /** Models A / C: who leads this group (#10). */
  coachIds: string[];
  /** A level group (#13): the level whose variants the group does. */
  levelId?: string;
}

/** A "Ryhmissä" part: consecutive harjoitteet done in groups. */
export interface GroupsBlock extends TrainingBlockBase {
  type: 'groups';
  model: GroupModel;
  drills: PartDrill[];
  /** Models B / C: minutes per piste. */
  rotationMinutes: number;
  groups: TrainingGroup[];
  grouping?: GroupingMode;
}

export type TrainingBlock = ActivityBlock | GroupsBlock;

export interface TrainingSession {
  id: string;
  /**
   * The team the session was made for. Optional since iteration 1 (#2: a
   * practice is for the whole age group, the master roster); kept on older
   * sessions and carried over silently so the club layer can still move a
   * team's sessions (migrations 077 / 078). Never gates anything in the UI.
   */
  teamId?: string;
  seasonId?: string;
  /** YYYY-MM-DD (local date). */
  date: string;
  /** HH:MM, '' when not set. */
  startTime: string;
  /** Only when the coach overrides the blocks' total; see sessionDurationMinutes. */
  durationMinutes?: number;
  location?: string;
  theme?: string;
  /** How many players are expected (#3), for the group sizes. */
  expectedCount?: number;
  /** Personnel ids. */
  coachIds: string[];
  status: TrainingSessionStatus;
  blocks: TrainingBlock[];
  /** Name-by-name attendance; optional (a training setting, off by default). Kept when the setting is off. */
  attendance: AttendanceEntry[];
  /** "Mitä seuraavaksi" - one short note per session. */
  nextNote?: string;
  /** Reserved for Phase 5 (a session that prepares a game). */
  linkedGameId?: string;
  createdAt: string;
  updatedAt: string;
}

/** Date range for getTrainingSessions, both ends inclusive (YYYY-MM-DD). */
export interface TrainingSessionRange {
  from?: string;
  to?: string;
}

// ---------------------------------------------------------------------------
// Training settings (user_settings.training_settings, migration 079)
// ---------------------------------------------------------------------------

/** A player level the coach names (#13), e.g. "Kilpa" / "Harraste". Coach-internal. */
export interface TrainingLevel {
  id: string;
  name: string;
}

/**
 * A regular practice slot (harjoitusvuoro, owner 2026-12-07, plan section 13.10
 * #26): every week on this weekday, start - end, optionally at a place.
 */
export interface TrainingSlot {
  id: string;
  /** ISO weekday: 1 = Monday ... 7 = Sunday (Finnish weeks start on Monday). */
  weekday: number;
  /** HH:MM */
  start: string;
  /** HH:MM, after `start` (a slot never runs past midnight). */
  end: string;
  location?: string;
}

/** A day off (holiday): one date, or a range when `to` is set (both ends inclusive). */
export interface TrainingDayOff {
  from: string;
  to?: string;
}

/** When the slots apply (e.g. the season), both ends optional and inclusive. */
export interface TrainingSlotPeriod {
  from?: string;
  to?: string;
}

export interface TrainingSettings {
  /** Name-by-name attendance on the Practice Card. Off by default (#3). */
  attendanceEnabled?: boolean;
  levels?: TrainingLevel[];
  /** playerId -> level id. Training-local: the core players table is not touched. */
  playerLevels?: Record<string, string>;
  /** Regular practice slots (#26). Additive keys in the same JSONB record: no migration. */
  slots?: TrainingSlot[];
  slotPeriod?: TrainingSlotPeriod;
  daysOff?: TrainingDayOff[];
  /**
   * How each held practice went (r5 run mode): sessionId -> the run's record.
   * Additive key in the same JSONB record (no migration); capped at
   * RUNS_MAX, the oldest dropped. Never holds anything about a child.
   */
  runs?: Record<string, TrainingRunRecord>;
  /**
   * The starter drills the coach has starred (fix C): their ids. The starter
   * drills are the app's own, so the star is kept here, not on a drill row.
   * Additive key in the same JSONB record (no migration); at most
   * FAVORITE_STARTERS_MAX.
   */
  favoriteStarters?: string[];
}

/** "Miten treeni meni?" (optional): Takkusi / Ihan ok / Onnistui. */
export const TRAINING_RUN_RATINGS = ['rough', 'ok', 'good'] as const;
export type TrainingRunRating = (typeof TRAINING_RUN_RATINGS)[number];

/** One held practice as run on the Practice Card: when it ran, which blocks were done, how it went. */
export interface TrainingRunRecord {
  /** Epoch ms: Start pressed. */
  startedAt: number;
  /** Epoch ms: the last block ended or the coach stopped. */
  endedAt: number;
  /** Indexes into the session's blocks that were run to the end (or skipped on with Next). */
  done: number[];
  rating?: TrainingRunRating;
  /**
   * Epoch ms of the last save on the device (final review S4): of two copies of the same practice
   * with the same end, the later saved one (a re-rating) wins when devices' copies are merged.
   * Missing on runs saved by older versions.
   */
  savedAt?: number;
}

/** The slots, their period and the days off: what the calendar and the reminder read. */
export interface TrainingSchedule {
  slots: TrainingSlot[];
  period?: TrainingSlotPeriod;
  daysOff: TrainingDayOff[];
}

// ---------------------------------------------------------------------------
// Limits (mirrored by the CHECKs in migrations 071 / 079)
// ---------------------------------------------------------------------------

export const TRAINING_LIMITS = {
  NAME_MAX: 200,
  TEXT_MAX: 4000,
  /** A harjoite's instructions in a session (a converted warm-up plan can be long). */
  LONG_TEXT_MAX: 20000,
  SHORT_TEXT_MAX: 500,
  MINUTES_MAX: 600,
  LIST_MAX: 50,
  BLOCKS_MAX: 30,
  STATIONS_MIN: 2,
  STATIONS_MAX: 6,
  /** Harjoitteet inside one groups part (model A). */
  PART_DRILLS_MAX: 8,
  GROUPS_MIN: 2,
  GROUPS_MAX: 8,
  LEVELS_MAX: 6,
  /** Regular practice slots (#26) and days off. */
  SLOTS_MAX: 14,
  DAYS_OFF_MAX: 100,
  /** Run records kept in the training settings (r5): the newest. */
  RUNS_MAX: 100,
  /** Starred starter drills kept at most (fix C). */
  FAVORITE_STARTERS_MAX: 200,
  EXPECTED_MAX: 200,
  ATTENDANCE_MAX: 100,
  DIAGRAM_ITEMS_MAX: 60,
  /** A player's number / letter, a coach's name tag, a text on the field, the highest arrow number. */
  DIAGRAM_LABEL_MAX: 3,
  DIAGRAM_TAG_MAX: 24,
  DIAGRAM_TEXT_MAX: 40,
  DIAGRAM_ORDER_MAX: 20,
  /** Frames of a phased drill, the first (the diagram itself) included (#33). */
  DIAGRAM_FRAMES_MAX: 6,
  /** Waypoints of one route arrow; pen strokes per drill and points per stroke. */
  DIAGRAM_VIA_MAX: 8,
  DIAGRAM_DRAWINGS_MAX: 30,
  DIAGRAM_STROKE_POINTS_MAX: 80,
  /** Focus tags per drill, and one own tag's length (073). */
  TAGS_MAX: 20,
  TAG_MAX: 40,
  PLAYERS_MAX: 99,
  /** A drill's age range in years (083). */
  AGE_MIN: 3,
  AGE_MAX: 25,
  /** "Helpota" / "Vaikeuta" text (083). */
  ADAPT_MAX: 1000,
} as const;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** A groups part's length: A = its harjoitteet one after another; B / C = pistes x rotation. */
export function groupsBlockMinutes(block: Pick<GroupsBlock, 'model' | 'drills' | 'rotationMinutes'>): number {
  if (block.model === 'same') return block.drills.reduce((sum, d) => sum + d.minutes, 0);
  return block.drills.length * block.rotationMinutes;
}

/** One unit's length. */
export const blockMinutes = (block: TrainingBlock): number =>
  block.type === 'groups' ? groupsBlockMinutes(block) : block.minutes;

/** The session's length: the coach's override, else the sum of its blocks. */
export function sessionDurationMinutes(session: Pick<TrainingSession, 'durationMinutes' | 'blocks'>): number {
  if (typeof session.durationMinutes === 'number') return session.durationMinutes;
  return session.blocks.reduce((sum, block) => sum + blockMinutes(block), 0);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * A real calendar date "YYYY-MM-DD". The round trip rejects an impossible day
 * ("2026-02-30"), which Date.parse rolls over but Postgres `date` refuses (T6):
 * such a session could never sync.
 */
export const isTrainingDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === value;
};

// ---------------------------------------------------------------------------
// Normalizers (storage / cloud -> app). Tolerant: drop what is malformed.
// ---------------------------------------------------------------------------

type Raw = Record<string, unknown>;

const isObject = (value: unknown): value is Raw =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const str = (value: unknown, max: number): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
};

const minutes = (value: unknown): number | undefined => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return Math.min(TRAINING_LIMITS.MINUTES_MAX, Math.max(0, Math.round(value)));
};

const coord = (value: unknown, max: number): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : undefined;

const oneOf = <T extends string>(allowed: readonly T[], value: unknown): T | undefined =>
  typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;

const stringList = (value: unknown, max: number = TRAINING_LIMITS.LIST_MAX): string[] =>
  Array.isArray(value)
    ? value
        .map((item) => str(item, TRAINING_LIMITS.SHORT_TEXT_MAX))
        .filter((item): item is string => item !== undefined)
        .slice(0, max)
    : [];

const idList = (value: unknown): string[] => [...new Set(stringList(value))];

const point = (value: unknown): [number, number] | undefined => {
  if (!Array.isArray(value) || value.length !== 2) return undefined;
  const x = coord(value[0], 68);
  const y = coord(value[1], 100);
  return x === undefined || y === undefined ? undefined : [x, y];
};

const optional = <K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> =>
  value === undefined ? {} : ({ [key]: value } as Record<K, V>);

/** A size multiple clamped to min..max (two decimals), or undefined for none / 1 / not a number. */
const sizeOf = (value: unknown, min: number, max: number): number | undefined => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const k = Math.round(Math.min(max, Math.max(min, value)) * 100) / 100;
  return k === 1 ? undefined : k;
};

/** Lukitse (owner r14): kept only as `true` (anything else reads as free, as data saved before it). */
const lockedOf = (item: Record<string, unknown>): { locked?: true } => (item.locked === true ? { locked: true } : {});

/** A gate's width (even units, see DrillDiagramObject.w): GATE_W_MIN..PITCH width, one decimal; else none. */
export const GATE_W_MIN = 1.5;
const gateWidth = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(Math.min(68, Math.max(GATE_W_MIN, value)) * 10) / 10 : undefined;

/** Degrees 0..359 (whole), or undefined for none / 0. */
const rotation = (value: unknown): number | undefined => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const deg = ((Math.round(value) % 360) + 360) % 360;
  return deg === 0 ? undefined : deg;
};

/**
 * A stored diagram, or null when it is not one. Version 1 is read as version 2
 * without loss: every version 1 field means the same in version 2 and the new
 * fields are optional (texts defaults to none), so a version 1 diagram draws
 * exactly as before. An unknown (newer) version is null.
 */
/** A hex colour a version 1 picture may hold ("#f80", "#ff8800", with alpha too). */
const HEX_COLOR_RE = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/**
 * A thing's colour (T15): a palette name, or a hex colour kept from a version 1
 * picture. Any other text ("toString", a CSS keyword) is dropped and the thing
 * draws in its own colour.
 */
const objectColor = (value: unknown): string | undefined => {
  const palette = oneOf(DIAGRAM_COLORS, value);
  if (palette) return palette;
  return typeof value === 'string' && HEX_COLOR_RE.test(value) ? value : undefined;
};

export function normalizeDrillDiagram(raw: unknown): DrillDiagram | null {
  if (!isObject(raw) || (raw.v !== 1 && raw.v !== DRILL_DIAGRAM_VERSION)) return null;
  const cap = TRAINING_LIMITS.DIAGRAM_ITEMS_MAX;
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value.slice(0, cap) : []);
  const colorOf = (value: unknown) => oneOf(DIAGRAM_COLORS, value);

  const players: DrillDiagramPlayer[] = [];
  const playerIds = new Set<string>();
  for (const p of list(raw.players)) {
    if (!isObject(p)) continue;
    const givenId = str(p.id, 64);
    const x = coord(p.x, 68);
    const y = coord(p.y, 100);
    const side = oneOf(['A', 'B', 'N'] as const, p.side);
    if (!givenId || x === undefined || y === undefined || !side) continue;
    // T14: a repeated id (malformed data, an AI draft) gets a free one, so every player stays drawn
    // and keys / phase positions are never ambiguous. The first keeps the id its phases name.
    let id = givenId;
    for (let n = 2; playerIds.has(id); n++) id = `${givenId.slice(0, 58)}~${n}`;
    playerIds.add(id);
    players.push({
      id,
      x,
      y,
      side,
      ...optional('label', str(p.label, TRAINING_LIMITS.DIAGRAM_LABEL_MAX)),
      ...(p.gk === true ? { gk: true as const } : {}),
      ...optional('scale', sizeOf(p.scale, DIAGRAM_ITEM_SCALE_MIN, DIAGRAM_ITEM_SCALE_MAX)),
      ...lockedOf(p),
    });
  }
  const ids = new Set(players.map((p) => p.id));
  const objects: DrillDiagramObject[] = [];
  for (const o of list(raw.objects)) {
    if (!isObject(o)) continue;
    const type = oneOf(DRILL_OBJECT_TYPES, o.type);
    const x = coord(o.x, 68);
    const y = coord(o.y, 100);
    if (!type || x === undefined || y === undefined) continue;
    // A thing's id (phases, #33): one per diagram, never a player's.
    const id = str(o.id, 64);
    const freeId = id !== undefined && !ids.has(id);
    if (freeId) ids.add(id);
    objects.push({
      ...(freeId ? { id } : {}),
      type,
      x,
      y,
      ...optional('color', objectColor(o.color)),
      ...optional('rot', rotation(o.rot)),
      ...(type === 'coach' ? optional('label', str(o.label, TRAINING_LIMITS.DIAGRAM_TAG_MAX)) : {}),
      ...optional('scale', sizeOf(o.scale, DIAGRAM_ITEM_SCALE_MIN, DIAGRAM_ITEM_SCALE_MAX)),
      ...(type === 'gate' || type === 'bench' ? optional('w', gateWidth(o.w)) : {}),
      ...(type === 'goal' ? optional('goalSize', oneOf(GOAL_SIZES, o.goalSize)) : {}),
      ...lockedOf(o),
    });
  }
  const arrows = normalizeArrows(list(raw.arrows));
  const zones: DrillDiagramZone[] = [];
  for (const z of list(raw.zones)) {
    if (!isObject(z)) continue;
    const color = colorOf(z.color);
    if (z.kind === 'line') {
      const x = coord(z.x, 68);
      const y = coord(z.y, 100);
      const x2 = coord(z.x2, 68);
      const y2 = coord(z.y2, 100);
      if (x === undefined || y === undefined || x2 === undefined || y2 === undefined || (x === x2 && y === y2)) continue;
      zones.push({ kind: 'line', x, y, x2, y2, ...optional('color', color), ...lockedOf(z) });
      continue;
    }
    if (z.kind !== 'rect' && z.kind !== 'circle') continue;
    const x = coord(z.x, 68);
    const y = coord(z.y, 100);
    const w = coord(z.w, 68);
    const h = coord(z.h, 100);
    if (x === undefined || y === undefined || !w || !h) continue;
    zones.push({
      kind: z.kind,
      x,
      y,
      w,
      h,
      ...optional('rot', rotation(z.rot)),
      ...optional('shade', oneOf(ZONE_SHADES, z.shade)),
      ...optional('color', color),
      ...lockedOf(z),
    });
  }
  const texts: DrillDiagramText[] = [];
  for (const t of list(raw.texts)) {
    if (!isObject(t)) continue;
    const x = coord(t.x, 68);
    const y = coord(t.y, 100);
    const text = str(t.text, TRAINING_LIMITS.DIAGRAM_TEXT_MAX);
    if (x === undefined || y === undefined || !text) continue;
    texts.push({
      x,
      y,
      text,
      ...optional('rot', rotation(t.rot)),
      ...optional('scale', sizeOf(t.scale, DIAGRAM_ITEM_SCALE_MIN, DIAGRAM_ITEM_SCALE_MAX)),
      ...lockedOf(t),
    });
  }
  const rawTeams = isObject(raw.teams) ? raw.teams : {};
  const teamA = colorOf(rawTeams.A);
  const teamB = colorOf(rawTeams.B);
  const phases = normalizePhases(raw.phases, players, objects);
  const drawings = normalizeDrawings(raw.drawings);
  const court: GameType = raw.court === 'futsal' ? 'futsal' : 'soccer';
  // A futsal drawing on a quarter or an eighth (never offered there): its half court.
  const area = areaOnCourt(oneOf(DRILL_DIAGRAM_AREAS, raw.area) ?? 'full', court);
  const diagram: DrillDiagram = {
    v: DRILL_DIAGRAM_VERSION,
    area,
    players,
    objects,
    arrows,
    zones,
    texts,
    ...(teamA || teamB ? { teams: { ...optional('A', teamA), ...optional('B', teamB) } } : {}),
    ...(phases.length > 0 ? { phases } : {}),
    ...(drawings.length > 0 ? { drawings } : {}),
    ...optional('itemScale', sizeOf(raw.itemScale, DIAGRAM_SIZE_MIN, DIAGRAM_SIZE_MAX)),
    // The lines style: kept only when not the default (an unknown value reads as `all`).
    ...(raw.lines === 'bounds' || raw.lines === 'faint' ? { lines: raw.lines } : {}),
    // Ruutu's size: kept only when valid and not the default 20 x 20 m.
    ...normalGridSize(raw.gridSize),
    // The r16 default sizes (absent = the sizes before r16).
    ...(raw.sizes === DIAGRAM_SIZES_CURRENT ? { sizes: DIAGRAM_SIZES_CURRENT } : {}),
    // The sport (owner r18): kept only for futsal (absent = soccer).
    ...(court === 'futsal' ? { court: 'futsal' as const } : {}),
    // The futsal court's size (owner r20): kept only on futsal, when valid and not the default 25 x 38 m.
    ...(court === 'futsal' ? normalCourtSize(raw.courtSize) : {}),
    // The piece of the pitch (owner r19): kept only on a quarter or an eighth.
    ...areaPartField(area, validAreaPart(area, raw.areaPart)),
  };
  // An eighth from before r19 (no piece stored) stood upright: its items turned onto today's board.
  // Accepted risk (reviewed 2026-12-14, training-planner-plan.md 13.8, the r19 bullet): an r17 / r18 preview build re-saving an r19
  // eighth drops the piece (it rebuilds from the fields it knows; no marker can survive), so it is
  // turned again here. Only those preview builds know the eighth; production reads it as full.
  return area === 'eighth' && (raw.areaPart === undefined || raw.areaPart === null) ? eighthFromUpright(diagram) : diagram;
}

/**
 * Things that point somewhere and can be turned (owner: goals, mannequins, ladders, hurdles; r14: a gate, a rebounder; r18: a bench).
 * Also an input of eighthFromUpright (r19): a new rotatable thing is turned with an old upright eighth too.
 */
export const ROTATABLE_OBJECTS: readonly DrillObjectType[] = ['goal', 'goal_small', 'mannequin', 'ladder', 'hurdle', 'gate', 'rebounder', 'bench'];

/**
 * An eighth drawn before r19 on today's eighth board (owner r19, 2026-12-14). It stood UPRIGHT then:
 * 26.25 m across (x 0 = the halfway line, x 68 = the cut across the quarter) x 34 m along (y 0 = the
 * touchline, y 100 = the long centre line). Today it is drawn as the lower half of the quarter's
 * picture: 34 m across (x 0 = the touchline) x 26.25 m along (y 100 = the halfway line) - the same
 * piece (2), so everything keeps its spot on the pitch: the drawing turns a quarter counter-clockwise.
 * Positions, arrows (their bends keep their side), lines, zones (a box swaps its sides and keeps its
 * tilt angle; a tilted box is a little skewed, the two scales differ), pen strokes and every frame's positions move; a thing with a facing turns with it (90
 * degrees less); texts stay upright; a gate's or a bench's length keeps its metres.
 */
export function eighthFromUpright(d: DrillDiagram): DrillDiagram {
  const r1 = (n: number) => Math.round(n * 10) / 10;
  // Old units: x 68 = 26.25 m, y 100 = 34 m. New units: x 68 = 34 m, y 100 = 26.25 m.
  const ACROSS = 68 / 100; // an old y unit in new x units
  const ALONG = 100 / 68; // an old x unit in new y units
  const pt = (x: number, y: number): [number, number] => [r1(Math.min(68, Math.max(0, y * ACROSS))), r1(Math.min(100, Math.max(0, (68 - x) * ALONG)))];
  const at = <I extends { x: number; y: number }>(item: I): I => {
    const [x, y] = pt(item.x, item.y);
    return { ...item, x, y };
  };
  const turned = (rot: number | undefined): number | undefined => rotation((rot ?? 0) - 90);
  const facing = <I extends { rot?: number }>(item: I, turns: boolean): I => {
    if (!turns) return item;
    const { rot: _r, ...rest } = item;
    const rot = turned(item.rot);
    return (rot === undefined ? rest : { ...rest, rot }) as I;
  };
  // A frame's position of a thing without a turn draws it at 0 (diagramAtFrame): it turns too.
  const turnsById = new Set(d.objects.filter((o) => o.id && ROTATABLE_OBJECTS.includes(o.type)).map((o) => o.id));
  const arrow = (a: DrillDiagramArrow): DrillDiagramArrow => ({
    ...a,
    from: pt(...a.from),
    to: pt(...a.to),
    ...(a.via ? { via: a.via.map(([x, y]) => pt(x, y)) } : {}),
  });
  const objects = d.objects.map((o) => {
    const moved = facing(at(o), ROTATABLE_OBJECTS.includes(o.type));
    // A gate's or a bench's length is in x units: the same metres on the wider units.
    return o.w !== undefined ? { ...moved, w: r1((o.w * 26.25) / 34) } : moved;
  });
  const zones = d.zones.map((z): DrillDiagramZone => {
    if (z.kind === 'line') {
      const [x, y] = pt(z.x, z.y);
      const [x2, y2] = pt(z.x2, z.y2);
      return { ...z, x, y, x2, y2 };
    }
    const [cx, cy] = pt(z.x + z.w / 2, z.y + z.h / 2);
    const w = r1(Math.min(68, z.h * ACROSS));
    const h = r1(Math.min(100, z.w * ALONG));
    return { ...z, x: r1(Math.min(68 - w, Math.max(0, cx - w / 2))), y: r1(Math.min(100 - h, Math.max(0, cy - h / 2))), w, h };
  });
  const out: DrillDiagram = {
    ...d,
    players: d.players.map(at),
    objects,
    arrows: d.arrows.map(arrow),
    zones,
    texts: d.texts.map(at),
    areaPart: defaultAreaPart('eighth'),
  };
  if (d.drawings) out.drawings = d.drawings.map((s) => ({ ...s, points: s.points.map(([x, y]) => pt(x, y)) }));
  if (d.phases) {
    out.phases = d.phases.map((f) => ({
      at: Object.fromEntries(Object.entries(f.at).map(([id, pos]) => [id, facing(at(pos), turnsById.has(id))])),
      arrows: f.arrows.map(arrow),
    }));
  }
  return out;
}

/**
 * The drawing on this sport's court (owner r18): the court set (or left out for soccer). Futsal has
 * no quarter or eighth, so one moves to the half court; its full-size and 8v8 goals become the
 * 3 x 2 m futsal goal (on futsal every goal is also drawn at that width, goalShapeOf; the stored size
 * says so too, so the drawing reads right anywhere). Going back to soccer keeps the area and the goals
 * as they are; the editor gives back the drawing from before a flip that nothing was drawn after
 * (diagramEditorReducer 'court').
 */
export function withCourt(d: DrillDiagram, court: GameType): DrillDiagram {
  if (courtOf(d) === court) return d;
  // The court's size is futsal's only: back on soccer it goes (the editor's flip-back gives it back).
  const { court: _c, courtSize: _s, ...rest } = d;
  if (court !== 'futsal') return rest;
  const area = areaOnCourt(d.area, 'futsal');
  const { areaPart: _p, ...unpieced } = rest;
  return {
    // The half court has no pieces (owner r19): a quarter's or an eighth's piece goes with it.
    ...(area === d.area ? rest : unpieced),
    area,
    objects: d.objects.map((o) => (o.type === 'goal' && o.goalSize !== 'small' ? { ...o, goalSize: 'small' as const } : o)),
    court: 'futsal',
  };
}

function normalCourtSize(value: unknown): { courtSize?: GridSize } {
  if (!value || typeof value !== 'object') return {};
  const g = courtSizeOf({ courtSize: value as GridSize });
  return g.w === FUTSAL_COURT_DEFAULT.w && g.h === FUTSAL_COURT_DEFAULT.h ? {} : { courtSize: g };
}

function normalGridSize(value: unknown): { gridSize?: GridSize } {
  if (!value || typeof value !== 'object') return {};
  const g = gridSizeOf({ gridSize: value as GridSize });
  return g === GRID_SIZE_DEFAULT || (g.w === GRID_SIZE_DEFAULT.w && g.h === GRID_SIZE_DEFAULT.h) ? {} : { gridSize: g };
}

/** Points on the board, capped; anything not a point is dropped. */
const pointList = (value: unknown, max: number): [number, number][] =>
  Array.isArray(value)
    ? value
        .slice(0, max * 2)
        .map(point)
        .filter((p): p is [number, number] => p !== undefined)
        .slice(0, max)
    : [];

/** Pen strokes: at most DIAGRAM_DRAWINGS_MAX, each with 2..DIAGRAM_STROKE_POINTS_MAX points and a palette colour. */
function normalizeDrawings(raw: unknown): DrillDiagramDrawing[] {
  if (!Array.isArray(raw)) return [];
  const out: DrillDiagramDrawing[] = [];
  for (const d of raw.slice(0, TRAINING_LIMITS.DIAGRAM_DRAWINGS_MAX * 2)) {
    if (out.length >= TRAINING_LIMITS.DIAGRAM_DRAWINGS_MAX) break;
    if (!isObject(d)) continue;
    const points = pointList(d.points, TRAINING_LIMITS.DIAGRAM_STROKE_POINTS_MAX);
    if (points.length < 2) continue;
    const color = oneOf(PEN_COLORS, d.color) ?? 'white';
    out.push({ points, color, ...(d.w === 2 ? { w: 2 as const } : {}), ...lockedOf(d) });
  }
  return out;
}

function normalizeArrows(items: unknown[]): DrillDiagramArrow[] {
  const arrows: DrillDiagramArrow[] = [];
  for (const a of items) {
    if (!isObject(a)) continue;
    const kind = oneOf(DRILL_ARROW_KINDS, a.kind);
    const from = point(a.from);
    const to = point(a.to);
    if (!kind || !from || !to) continue;
    // Waypoints win over a bend (an arrow is one or the other).
    const via = pointList(a.via, TRAINING_LIMITS.DIAGRAM_VIA_MAX);
    const bend =
      via.length === 0 && typeof a.bend === 'number' && Number.isFinite(a.bend)
        ? Math.round(Math.min(1, Math.max(-1, a.bend)) * 100) / 100
        : 0;
    const n =
      typeof a.n === 'number' && Number.isFinite(a.n) && a.n >= 1
        ? Math.min(TRAINING_LIMITS.DIAGRAM_ORDER_MAX, Math.round(a.n))
        : undefined;
    arrows.push({ kind, from, to, ...(bend !== 0 ? { bend } : {}), ...(via.length > 0 ? { via } : {}), ...optional('n', n), ...lockedOf(a) });
  }
  return arrows;
}

/**
 * Frames 2-6 (#33; up to 4 frames before phase 1 of the release): at most
 * DIAGRAM_FRAMES_MAX - 1 of them, extra ones dropped from the end (older data
 * has at most 3, so it reads as it was); a position kept
 * only for an id the diagram has (a player, or a thing with an id), on the
 * board; a turn only for a thing. Anything else is dropped.
 */
function normalizePhases(raw: unknown, players: DrillDiagramPlayer[], objects: DrillDiagramObject[]): DrillDiagramFrame[] {
  if (!Array.isArray(raw)) return [];
  const known = new Map<string, 'player' | 'object'>();
  for (const p of players) known.set(p.id, 'player');
  for (const o of objects) if (o.id) known.set(o.id, 'object');
  const cap = TRAINING_LIMITS.DIAGRAM_ITEMS_MAX;
  const frames: DrillDiagramFrame[] = [];
  for (const f of raw.slice(0, cap)) {
    if (frames.length >= TRAINING_LIMITS.DIAGRAM_FRAMES_MAX - 1) break;
    if (!isObject(f)) continue;
    const at: Record<string, DrillFramePosition> = {};
    if (isObject(f.at)) {
      for (const [id, pos] of Object.entries(f.at)) {
        const kind = known.get(id);
        if (!kind || !isObject(pos)) continue;
        const x = coord(pos.x, 68);
        const y = coord(pos.y, 100);
        if (x === undefined || y === undefined) continue;
        at[id] = { x, y, ...(kind === 'object' ? optional('rot', rotation(pos.rot)) : {}) };
      }
    }
    frames.push({ at, arrows: normalizeArrows(Array.isArray(f.arrows) ? f.arrows.slice(0, cap) : []) });
  }
  return frames;
}

function normalizeEquipment(raw: unknown): DrillEquipment[] {
  if (!Array.isArray(raw)) return [];
  const out: DrillEquipment[] = [];
  for (const item of raw.slice(0, TRAINING_LIMITS.LIST_MAX)) {
    if (!isObject(item)) continue;
    const type = str(item.type, TRAINING_LIMITS.SHORT_TEXT_MAX);
    if (!type) continue;
    const quantity = typeof item.quantity === 'number' && Number.isFinite(item.quantity)
      ? Math.min(999, Math.max(0, Math.round(item.quantity)))
      : 1;
    // The phase 1 fields as stored (P: Välineet); an older free-text row stays as it is
    // (the editor and the kit list read its fixed type from the text: equipment.ts resolveEquipment).
    const kind = isEquipmentKind(item.kind) ? item.kind : undefined;
    const perPlayer = kind !== undefined && item.perPlayer === true;
    const groups =
      typeof item.groups === 'number' && Number.isFinite(item.groups) && item.groups >= 2
        ? Math.min(EQUIPMENT_GROUPS_MAX, Math.round(item.groups))
        : undefined;
    out.push({
      type,
      quantity,
      ...optional('color', str(item.color, 32)),
      ...optional('kind', kind),
      ...(perPlayer ? { perPlayer: true as const } : {}),
      ...(kind !== undefined && item.auto === true ? { auto: true as const } : {}),
      ...optional('groups', groups),
    });
  }
  return out;
}

/** A player count end: an integer 1..99, else nothing. */
const playerCount = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.min(TRAINING_LIMITS.PLAYERS_MAX, Math.max(1, Math.round(value)))
    : undefined;

/** min..max with the ends in order (swapped when reversed); open ends stay open. */
export function normalizePlayerRange(min: unknown, max: unknown): { playersMin?: number; playersMax?: number } {
  let lo = playerCount(min);
  let hi = playerCount(max);
  if (lo !== undefined && hi !== undefined && lo > hi) [lo, hi] = [hi, lo];
  return { ...optional('playersMin', lo), ...optional('playersMax', hi) };
}

/** Tags trimmed, own tags capped in length, duplicates (case-insensitive) dropped, at most TAGS_MAX. */
export function normalizeFocusTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const tag = str(item, TRAINING_LIMITS.TAG_MAX);
    if (!tag) continue;
    const key = tag.toLocaleLowerCase('fi');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= TRAINING_LIMITS.TAGS_MAX) break;
  }
  return out;
}

/** An age end: whole years 3..25, else nothing. */
const ageYears = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.min(TRAINING_LIMITS.AGE_MAX, Math.max(TRAINING_LIMITS.AGE_MIN, Math.round(value)))
    : undefined;

/** An age range with the ends in order (swapped when reversed); open ends stay open. */
export function normalizeAgeRange(min: unknown, max: unknown): { ageMin?: number; ageMax?: number } {
  let lo = ageYears(min);
  let hi = ageYears(max);
  if (lo !== undefined && hi !== undefined && lo > hi) [lo, hi] = [hi, lo];
  return { ...optional('ageMin', lo), ...optional('ageMax', hi) };
}

/**
 * The range covered by old starter age groups ("6-8", "9-11"): the lowest
 * start to the highest end; nothing when none parses. Reads own copies made
 * before #31, which carried the starter's `ageGroups`.
 */
export function ageRangeOfGroups(raw: unknown): { ageMin?: number; ageMax?: number } {
  let lo: number | undefined;
  let hi: number | undefined;
  for (const item of Array.isArray(raw) ? raw : []) {
    const m = typeof item === 'string' ? /^\s*(\d{1,2})\s*[-–]\s*(\d{1,2})\s*$/.exec(item) : null;
    if (!m) continue;
    const a = Number(m[1]);
    const b = Number(m[2]);
    lo = lo === undefined ? Math.min(a, b) : Math.min(lo, a, b);
    hi = hi === undefined ? Math.max(a, b) : Math.max(hi, a, b);
  }
  return normalizeAgeRange(lo, hi);
}

/** "Helpota" / "Vaikeuta" text: trimmed, capped, nothing when empty. */
const adaptText = (value: unknown): string | undefined => str(value, TRAINING_LIMITS.ADAPT_MAX);

function normalizeSource(raw: unknown): DrillSource {
  if (raw === 'own' || raw === 'starter') return raw;
  if (typeof raw === 'string' && /^club:[^\s]{1,128}$/.test(raw)) return raw as DrillSource;
  return 'own';
}

const EPOCH = '1970-01-01T00:00:00.000Z';
const timestamp = (value: unknown): string =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : EPOCH;

/** An optional list (O10 technical / tactical): its texts, or nothing when it has none. */
const optionalList = <K extends string>(key: K, value: unknown): Partial<Record<K, string[]>> => {
  const list = stringList(value);
  return list.length > 0 ? ({ [key]: list } as Record<K, string[]>) : {};
};

/** A drill's drawing on its sport's court (null stays null). */
const drillDiagramOn = (d: DrillDiagram | null, court: GameType): DrillDiagram | null => (d ? withCourt(d, court) : null);

/** A stored drill, or null when it has no id or name. */
export function normalizeDrill(raw: unknown): Drill | null {
  if (!isObject(raw)) return null;
  const id = str(raw.id, 200);
  const name = str(raw.name, TRAINING_LIMITS.NAME_MAX);
  if (!id || !name) return null;
  const focusTags = normalizeFocusTags(raw.focusTags);
  // The range when stored; else an older copy's starter age groups.
  const hasRange = (raw.ageMin ?? null) !== null || (raw.ageMax ?? null) !== null;
  const ages = hasRange ? normalizeAgeRange(raw.ageMin, raw.ageMax) : ageRangeOfGroups(raw.ageGroups);
  return {
    id,
    name,
    category: oneOf(DRILL_CATEGORIES, raw.category) ?? 'other',
    durationMinutes: minutes(raw.durationMinutes) ?? 0,
    description: str(raw.description, TRAINING_LIMITS.TEXT_MAX) ?? '',
    coachingPoints: stringList(raw.coachingPoints),
    equipment: normalizeEquipment(raw.equipment),
    // The drawing is on the drill's own sport (owner r18): a futsal drill saved before the court
    // existed reads on the futsal court.
    diagram: drillDiagramOn(normalizeDrillDiagram(raw.diagram), raw.gameType === 'futsal' ? 'futsal' : 'soccer'),
    gameType: raw.gameType === 'futsal' ? 'futsal' : 'soccer',
    isFavorite: raw.isFavorite === true,
    source: normalizeSource(raw.source),
    ...ages,
    ...normalizePlayerRange(raw.playersMin, raw.playersMax),
    ...(focusTags.length > 0 ? { focusTags } : {}),
    ...optionalList('technicalPoints', raw.technicalPoints),
    ...optionalList('tacticalPoints', raw.tacticalPoints),
    ...optional('easier', adaptText(raw.easier)),
    ...optional('harder', adaptText(raw.harder)),
    createdAt: timestamp(raw.createdAt),
    updatedAt: timestamp(raw.updatedAt),
  };
}

function normalizeLevelVariants(raw: unknown): LevelVariant[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: LevelVariant[] = [];
  for (const item of raw.slice(0, TRAINING_LIMITS.LEVELS_MAX)) {
    if (!isObject(item)) continue;
    const levelId = str(item.levelId, 64);
    const text = str(item.text, TRAINING_LIMITS.TEXT_MAX);
    if (!levelId || !text || seen.has(levelId)) continue;
    seen.add(levelId);
    out.push({ levelId, text });
  }
  return out;
}

function normalizeDrillCopy(raw: Raw): DrillCopy {
  const coachingPoints = stringList(raw.coachingPoints);
  const levelVariants = normalizeLevelVariants(raw.levelVariants);
  return {
    drillId: str(raw.drillId, 200) ?? null,
    ...optional('title', str(raw.title, TRAINING_LIMITS.NAME_MAX)),
    ...(raw.diagram !== undefined ? { diagram: normalizeDrillDiagram(raw.diagram) } : {}),
    ...(coachingPoints.length > 0 ? { coachingPoints } : {}),
    ...optionalList('technicalPoints', raw.technicalPoints),
    ...optionalList('tacticalPoints', raw.tacticalPoints),
    ...optional('description', str(raw.description, TRAINING_LIMITS.LONG_TEXT_MAX)),
    ...optional('easier', adaptText(raw.easier)),
    ...optional('harder', adaptText(raw.harder)),
    ...(levelVariants.length > 0 ? { levelVariants } : {}),
  };
}

/**
 * A station's coaches: none, one or more (owner 2026-12-04). Older data may
 * hold a single coach (`coachId`, or `coachIds` as a plain string); it is
 * read as a one-item list.
 */
function coachIdsOf(raw: Raw): string[] {
  const list = typeof raw.coachIds === 'string' ? [raw.coachIds] : Array.isArray(raw.coachIds) ? raw.coachIds : [];
  return idList(typeof raw.coachId === 'string' ? [raw.coachId, ...list] : list);
}

/** Player ids of a group, each id in one group of the part only (`seen` is shared by the part). */
function groupPlayerIds(raw: unknown, seen: Set<string>): string[] {
  const ids: string[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const id = str(item, 200);
    if (!id || seen.has(id) || seen.size >= TRAINING_LIMITS.ATTENDANCE_MAX) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

const clampInt = (value: unknown, min: number, max: number): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : undefined;

/**
 * The warm-up plan's sections as one instruction text: "Title\ncontent",
 * sections separated by an empty line. Iteration 1 (#7) turns the old
 * warm-up block into an ordinary harjoite with this text - nothing is lost.
 */
export function warmupSectionsText(raw: unknown): string {
  const parts: string[] = [];
  for (const s of Array.isArray(raw) ? raw.slice(0, TRAINING_LIMITS.LIST_MAX) : []) {
    if (!isObject(s)) continue;
    const title = typeof s.title === 'string' ? s.title.trim() : '';
    const content = typeof s.content === 'string' ? s.content.trim() : '';
    const text = [title, content].filter(Boolean).join('\n');
    if (text) parts.push(text);
  }
  return parts.join('\n\n').slice(0, TRAINING_LIMITS.LONG_TEXT_MAX);
}

/**
 * A stored "stations" block (before iteration 1) as a groups part, model B:
 * every station a piste (its drill copy and coaches kept), the rotation kept,
 * the groups kept with their players. Ids are derived from the block's id so
 * reading the same stored block twice gives the same part.
 */
function groupsFromStations(raw: Raw, base: TrainingBlockBase): GroupsBlock {
  const drills: PartDrill[] = [];
  const rotationMinutes = minutes(raw.rotationMinutes) ?? 0;
  for (const s of Array.isArray(raw.stations) ? raw.stations.slice(0, TRAINING_LIMITS.STATIONS_MAX) : []) {
    if (!isObject(s)) continue;
    const id = str(s.id, 200);
    if (!id) continue;
    drills.push({
      id,
      minutes: rotationMinutes,
      coachIds: coachIdsOf(s),
      ...optional('focus', str(s.focus, TRAINING_LIMITS.SHORT_TEXT_MAX)),
      ...normalizeDrillCopy(s),
    });
  }
  const groupCount =
    clampInt(raw.groupCount, 1, TRAINING_LIMITS.GROUPS_MAX) ?? Math.max(drills.length, 1);
  const stored = Array.isArray(raw.groups) ? raw.groups : [];
  const seen = new Set<string>();
  const groups: TrainingGroup[] = Array.from({ length: groupCount }, (_, i) => ({
    id: `${base.id}-g${i + 1}`,
    playerIds: groupPlayerIds(stored[i], seen),
    coachIds: [],
  }));
  return { ...base, type: 'groups', model: 'rotate', drills, rotationMinutes, groups, minutes: drills.length * rotationMinutes };
}

function normalizeGroupsBlock(raw: Raw, base: TrainingBlockBase): GroupsBlock {
  const model = oneOf(GROUP_MODELS, raw.model) ?? 'rotate';
  const rotationMinutes = minutes(raw.rotationMinutes) ?? 0;
  const drills: PartDrill[] = [];
  const drillCap = model === 'same' ? TRAINING_LIMITS.PART_DRILLS_MAX : TRAINING_LIMITS.STATIONS_MAX;
  for (const d of Array.isArray(raw.drills) ? raw.drills.slice(0, drillCap) : []) {
    if (!isObject(d)) continue;
    const id = str(d.id, 200);
    if (!id) continue;
    drills.push({
      id,
      minutes: minutes(d.minutes) ?? 0,
      coachIds: coachIdsOf(d),
      ...optional('focus', str(d.focus, TRAINING_LIMITS.SHORT_TEXT_MAX)),
      ...normalizeDrillCopy(d),
    });
  }
  const seen = new Set<string>();
  const groups: TrainingGroup[] = [];
  for (const g of Array.isArray(raw.groups) ? raw.groups.slice(0, TRAINING_LIMITS.GROUPS_MAX) : []) {
    if (!isObject(g)) continue;
    const id = str(g.id, 200);
    if (!id) continue;
    groups.push({
      id,
      ...optional('name', str(g.name, 64)),
      playerIds: groupPlayerIds(g.playerIds, seen),
      coachIds: coachIdsOf(g),
      ...optional('levelId', str(g.levelId, 64)),
    });
  }
  const grouping = oneOf(GROUPING_MODES, raw.grouping);
  const block: GroupsBlock = {
    ...base,
    type: 'groups',
    model,
    drills,
    rotationMinutes,
    groups,
    ...(grouping ? { grouping } : {}),
  };
  return { ...block, minutes: Math.min(TRAINING_LIMITS.MINUTES_MAX, groupsBlockMinutes(block)) };
}

/**
 * Fields this app version does not know (r35 rule 24): carried through
 * unchanged, so a field a newer version adds survives a save by this one.
 * JSON values only, at most PASSTHROUGH_KEYS_MAX keys of at most
 * TRAINING_LIMITS.TEXT_MAX characters each; a checked field is never
 * overwritten (the checked fields are spread after these).
 */
const PASSTHROUGH_KEYS_MAX = 20;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
function unknownFields(raw: Raw, known: ReadonlySet<string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  let n = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (n >= PASSTHROUGH_KEYS_MAX) break;
    if (known.has(key) || UNSAFE_KEYS.has(key) || value === undefined || typeof value === 'function') continue;
    let json: string | undefined;
    try {
      json = JSON.stringify(value);
    } catch {
      continue;
    }
    if (json === undefined || json.length > TRAINING_LIMITS.TEXT_MAX) continue;
    out[key] = JSON.parse(json) as unknown;
    n += 1;
  }
  return out;
}

/** Every key a stored block may hold today or held in an older shape (never passed through). */
const BLOCK_KEYS: ReadonlySet<string> = new Set([
  'id', 'type', 'phase', 'minutes', 'focus', 'rasti',
  'drillId', 'title', 'diagram', 'coachingPoints', 'technicalPoints', 'tacticalPoints', 'description', 'easier', 'harder', 'levelVariants',
  'model', 'drills', 'rotationMinutes', 'groups', 'grouping', 'groupCount', 'stations', 'sections', 'coachId', 'coachIds',
  // Retired: dropped on read, never carried.
  'pointsHeading',
]);

/** Every key a stored session holds (never passed through). */
const SESSION_KEYS: ReadonlySet<string> = new Set([
  'id', 'teamId', 'seasonId', 'date', 'startTime', 'durationMinutes', 'location', 'theme', 'expectedCount',
  'coachIds', 'status', 'blocks', 'attendance', 'nextNote', 'linkedGameId', 'createdAt', 'updatedAt',
]);

/**
 * One stored unit as the current shape. Converted on read, without loss
 * (iteration 1, plan section 13 #7, like migrateAssessmentSliders): an old
 * "warmup" block becomes an ordinary harjoite whose instructions hold the
 * sections' text; an old "stations" block becomes a groups part, model B.
 * The stored record is rewritten in the new shape the next time it is saved.
 */
function normalizeBlock(raw: unknown): TrainingBlock | null {
  if (!isObject(raw)) return null;
  const id = str(raw.id, 200);
  if (!id) return null;
  const base: TrainingBlockBase = {
    id,
    phase: oneOf(TRAINING_BLOCK_PHASES, raw.phase) ?? 'main',
    minutes: minutes(raw.minutes) ?? 0,
    ...optional('focus', str(raw.focus, TRAINING_LIMITS.SHORT_TEXT_MAX)),
  };
  switch (raw.type) {
    case 'activity': {
      const rasti = normalizeRastiMark(raw.rasti);
      return {
        ...unknownFields(raw, BLOCK_KEYS),
        ...base,
        type: 'activity',
        ...normalizeDrillCopy(raw),
        ...(rasti && base.phase !== 'break' ? { rasti } : {}),
      };
    }
    case 'groups':
      return { ...unknownFields(raw, BLOCK_KEYS), ...normalizeGroupsBlock(raw, base) };
    case 'stations':
      return groupsFromStations(raw, base);
    case 'warmup': {
      const description = warmupSectionsText(raw.sections);
      return { ...base, phase: 'warmup', type: 'activity', drillId: null, ...(description ? { description } : {}) };
    }
    default:
      return null;
  }
}

function normalizeRastiMark(raw: unknown): RastiMark | undefined {
  if (!isObject(raw)) return undefined;
  const section = str(raw.section, 64);
  const groups = clampInt(raw.groups, TRAINING_LIMITS.GROUPS_MIN, TRAINING_LIMITS.GROUPS_MAX);
  return section && groups !== undefined ? { section, groups } : undefined;
}

/**
 * The rasti marks made consistent (owner 2026-12-18): a section is a run of
 * adjacent blocks with the same section id, two to STATIONS_MAX of them; a
 * shorter run loses its mark, a longer one keeps its first STATIONS_MAX. Every
 * block of a run takes the first block's group count. Returns the same array
 * when nothing changed.
 */
export function normalizeRastiMarks<B extends TrainingBlock>(blocks: B[]): B[] {
  let changed = false;
  const out = blocks.slice();
  let i = 0;
  while (i < out.length) {
    const first = out[i];
    const mark = first.type === 'activity' ? first.rasti : undefined;
    if (!mark) {
      i += 1;
      continue;
    }
    let end = i + 1;
    while (end < out.length) {
      const b = out[end];
      if (b.type !== 'activity' || b.rasti?.section !== mark.section) break;
      end += 1;
    }
    const length = end - i;
    for (let k = i; k < end; k++) {
      const b = out[k] as ActivityBlock;
      const keep = length >= TRAINING_LIMITS.STATIONS_MIN && k - i < TRAINING_LIMITS.STATIONS_MAX;
      if (!keep) {
        const { rasti: _drop, ...rest } = b;
        out[k] = rest as B;
        changed = true;
      } else if (b.rasti!.groups !== mark.groups) {
        out[k] = { ...b, rasti: { ...mark } } as B;
        changed = true;
      }
    }
    i = end;
  }
  return changed ? out : blocks;
}

function normalizeAttendance(raw: unknown): AttendanceEntry[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: AttendanceEntry[] = [];
  for (const entry of raw.slice(0, TRAINING_LIMITS.ATTENDANCE_MAX)) {
    if (!isObject(entry)) continue;
    const playerId = str(entry.playerId, 200);
    const status = oneOf(ATTENDANCE_STATUSES, entry.status);
    if (!playerId || !status || seen.has(playerId)) continue;
    seen.add(playerId);
    out.push({ playerId, status });
  }
  return out;
}

/** A stored session, or null when it has no id or valid date. The team is optional (#2). */
export function normalizeTrainingSession(raw: unknown): TrainingSession | null {
  if (!isObject(raw)) return null;
  const id = str(raw.id, 200);
  if (!id || !isTrainingDate(raw.date)) return null;
  const blocks = normalizeRastiMarks(
    (Array.isArray(raw.blocks) ? raw.blocks.slice(0, TRAINING_LIMITS.BLOCKS_MAX) : [])
      .map(normalizeBlock)
      .filter((block): block is TrainingBlock => block !== null),
  );
  return {
    ...unknownFields(raw, SESSION_KEYS),
    id,
    ...optional('teamId', str(raw.teamId, 200)),
    ...optional('seasonId', str(raw.seasonId, 200)),
    date: raw.date,
    startTime: typeof raw.startTime === 'string' && TIME_RE.test(raw.startTime) ? raw.startTime : '',
    ...optional('durationMinutes', minutes(raw.durationMinutes)),
    ...optional('location', str(raw.location, TRAINING_LIMITS.SHORT_TEXT_MAX)),
    ...optional('theme', str(raw.theme, TRAINING_LIMITS.SHORT_TEXT_MAX)),
    ...optional('expectedCount', clampInt(raw.expectedCount, 0, TRAINING_LIMITS.EXPECTED_MAX)),
    coachIds: idList(raw.coachIds),
    status: oneOf(TRAINING_SESSION_STATUSES, raw.status) ?? 'planned',
    blocks,
    attendance: normalizeAttendance(raw.attendance),
    ...optional('nextNote', str(raw.nextNote, TRAINING_LIMITS.TEXT_MAX)),
    ...optional('linkedGameId', str(raw.linkedGameId, 200)),
    createdAt: timestamp(raw.createdAt),
    updatedAt: timestamp(raw.updatedAt),
  };
}

/**
 * The coach's training settings, checked entry by entry (a JSONB column holds
 * whatever was last written). Undefined when nothing usable is set.
 */
export function normalizeTrainingSettings(raw: unknown): TrainingSettings | undefined {
  if (!isObject(raw)) return undefined;
  const levels: TrainingLevel[] = [];
  const levelIds = new Set<string>();
  for (const l of Array.isArray(raw.levels) ? raw.levels.slice(0, TRAINING_LIMITS.LEVELS_MAX) : []) {
    if (!isObject(l)) continue;
    const id = str(l.id, 64);
    const name = str(l.name, 40);
    if (!id || !name || levelIds.has(id)) continue;
    levelIds.add(id);
    levels.push({ id, name });
  }
  const playerLevels: Record<string, string> = {};
  if (isObject(raw.playerLevels)) {
    for (const [playerId, levelId] of Object.entries(raw.playerLevels).slice(0, 500)) {
      if (typeof levelId === 'string' && levelIds.has(levelId) && playerId.length <= 200) playerLevels[playerId] = levelId;
    }
  }
  const slots = normalizeSlots(raw.slots);
  const slotPeriod = normalizeSlotPeriod(raw.slotPeriod);
  const daysOff = normalizeDaysOff(raw.daysOff);
  const runs = normalizeRuns(raw.runs);
  const favoriteStarters = normalizeFavoriteStarters(raw.favoriteStarters);
  const out: TrainingSettings = {
    ...(typeof raw.attendanceEnabled === 'boolean' ? { attendanceEnabled: raw.attendanceEnabled } : {}),
    ...(levels.length > 0 ? { levels } : {}),
    ...(Object.keys(playerLevels).length > 0 ? { playerLevels } : {}),
    ...(slots.length > 0 ? { slots } : {}),
    ...(slotPeriod ? { slotPeriod } : {}),
    ...(daysOff.length > 0 ? { daysOff } : {}),
    ...(runs ? { runs } : {}),
    ...(favoriteStarters.length > 0 ? { favoriteStarters } : {}),
  };
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The starred starter drills (fix C): starter ids only, each once, at most FAVORITE_STARTERS_MAX. */
export function normalizeFavoriteStarters(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const ids = raw.filter((id): id is string => typeof id === 'string' && /^starter_[a-z0-9_]{1,80}$/.test(id));
  return [...new Set(ids)].slice(0, TRAINING_LIMITS.FAVORITE_STARTERS_MAX);
}

/** A sane epoch ms (2020 .. 2100). */
const epochMs = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 1_577_836_800_000 && value <= 4_102_444_800_000 ? Math.round(value) : undefined;

/** The run records (r5): each checked; a malformed one is dropped; at most RUNS_MAX, the newest kept. */
export function normalizeRuns(raw: unknown): Record<string, TrainingRunRecord> | undefined {
  if (!isObject(raw)) return undefined;
  const list: [string, TrainingRunRecord][] = [];
  for (const [id, r] of Object.entries(raw).slice(0, TRAINING_LIMITS.RUNS_MAX * 2)) {
    if (id.length < 1 || id.length > 200 || !isObject(r)) continue;
    const startedAt = epochMs(r.startedAt);
    const endedAt = epochMs(r.endedAt);
    if (startedAt === undefined || endedAt === undefined || endedAt < startedAt) continue;
    const done = [
      ...new Set(
        (Array.isArray(r.done) ? r.done : []).filter(
          (n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < TRAINING_LIMITS.BLOCKS_MAX,
        ),
      ),
    ].sort((a, b) => a - b);
    const rating = oneOf(TRAINING_RUN_RATINGS, r.rating);
    const savedAt = epochMs(r.savedAt);
    list.push([id, { startedAt, endedAt, done, ...(rating ? { rating } : {}), ...(savedAt !== undefined ? { savedAt } : {}) }]);
  }
  if (list.length === 0) return undefined;
  list.sort((a, b) => b[1].endedAt - a[1].endedAt);
  return Object.fromEntries(list.slice(0, TRAINING_LIMITS.RUNS_MAX));
}

/**
 * Final review S4: the practice results (`runs`) live in the settings row, and a queued settings
 * write that loses to a newer cloud copy used to replace them with the cloud's - a practice
 * finished offline on this device then lost its done-list and rating. This keeps both devices'
 * runs: per practice (session id) the one that ended later wins; at the same end the later saved
 * one (`savedAt`, a re-rating) when both have a save time, else one with a rating over one
 * without; otherwise the cloud's. The cloud's other training settings win as they
 * are (newer edit wins). Returns `changed: false` (and the cloud's value untouched) when this
 * device has no run the cloud lacks or holds older; at most RUNS_MAX are kept, the oldest dropped.
 */
export function mergeRunsAfterRefusedWrite(cloudRaw: unknown, localRaw: unknown): { training: unknown; changed: boolean } {
  const localRuns = isObject(localRaw) ? normalizeRuns(localRaw.runs) : undefined;
  if (!localRuns) return { training: cloudRaw, changed: false };
  const cloudRuns = isObject(cloudRaw) ? (normalizeRuns(cloudRaw.runs) ?? {}) : {};
  const merged: Record<string, TrainingRunRecord> = { ...cloudRuns };
  let changed = false;
  for (const [id, mine] of Object.entries(localRuns)) {
    const theirs = cloudRuns[id];
    // The save times decide only when both copies have one: an older app version strips savedAt,
    // and its rating must still beat an unrated copy.
    const bothSaved = mine.savedAt !== undefined && theirs?.savedAt !== undefined;
    const mineWins =
      !theirs ||
      mine.endedAt > theirs.endedAt ||
      (mine.endedAt === theirs.endedAt &&
        (bothSaved
          ? mine.savedAt! > theirs.savedAt!
          : !!mine.rating && !theirs.rating));
    if (mineWins) {
      merged[id] = mine;
      changed = true;
    }
  }
  if (!changed) return { training: cloudRaw, changed: false };
  const list = Object.entries(merged).sort((a, b) => b[1].endedAt - a[1].endedAt);
  const runs = Object.fromEntries(list.slice(0, TRAINING_LIMITS.RUNS_MAX));
  return { training: { ...(isObject(cloudRaw) ? cloudRaw : {}), runs }, changed: true };
}

/** HH:MM -> minutes from midnight (the format is checked by the caller). */
const clockMinutes = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** The slots (#26): each checked; a malformed one is dropped, the rest kept. Sorted Monday first, then by start. */
export function normalizeSlots(raw: unknown): TrainingSlot[] {
  const out: TrainingSlot[] = [];
  const ids = new Set<string>();
  for (const s of Array.isArray(raw) ? raw.slice(0, TRAINING_LIMITS.SLOTS_MAX) : []) {
    if (!isObject(s)) continue;
    const id = str(s.id, 64);
    const weekday = s.weekday;
    const start = typeof s.start === 'string' && TIME_RE.test(s.start) ? s.start : null;
    const end = typeof s.end === 'string' && TIME_RE.test(s.end) ? s.end : null;
    if (!id || ids.has(id) || typeof weekday !== 'number' || !Number.isInteger(weekday) || weekday < 1 || weekday > 7) continue;
    if (!start || !end || clockMinutes(end) <= clockMinutes(start)) continue;
    ids.add(id);
    const location = str(s.location, TRAINING_LIMITS.SHORT_TEXT_MAX);
    out.push({ id, weekday, start, end, ...(location ? { location } : {}) });
  }
  return out.sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start));
}

/** The slots' period: either end may be open; a reversed range is dropped. */
export function normalizeSlotPeriod(raw: unknown): TrainingSlotPeriod | undefined {
  if (!isObject(raw)) return undefined;
  const from = isTrainingDate(raw.from) ? raw.from : undefined;
  const to = isTrainingDate(raw.to) ? raw.to : undefined;
  if (!from && !to) return undefined;
  if (from && to && to < from) return undefined;
  return { ...(from ? { from } : {}), ...(to ? { to } : {}) };
}

/** The days off: single dates or ranges; a malformed or reversed one is dropped. Sorted by date. */
export function normalizeDaysOff(raw: unknown): TrainingDayOff[] {
  const out: TrainingDayOff[] = [];
  for (const d of Array.isArray(raw) ? raw.slice(0, TRAINING_LIMITS.DAYS_OFF_MAX) : []) {
    if (!isObject(d) || !isTrainingDate(d.from)) continue;
    const to = isTrainingDate(d.to) && d.to > d.from ? d.to : undefined;
    if (d.to != null && d.to !== d.from && !to) continue;
    out.push({ from: d.from, ...(to ? { to } : {}) });
  }
  return out.sort((a, b) => a.from.localeCompare(b.from));
}

/** The schedule part of the settings, always with lists (never undefined). */
export function trainingSchedule(settings: TrainingSettings | undefined): TrainingSchedule {
  return {
    slots: settings?.slots ?? [],
    ...(settings?.slotPeriod ? { period: settings.slotPeriod } : {}),
    daysOff: settings?.daysOff ?? [],
  };
}

// ---------------------------------------------------------------------------
// Validation on save (both stores): a clear error instead of a silent drop.
// ---------------------------------------------------------------------------

export function validateDrillForSave(drill: Drill): void {
  if (!drill.id?.trim()) throw new ValidationError('Drill id is required', 'id', drill.id);
  const name = drill.name?.trim();
  if (!name) throw new ValidationError('Drill name cannot be empty', 'name', drill.name);
  if (name.length > TRAINING_LIMITS.NAME_MAX) {
    throw new ValidationError(`Drill name cannot exceed ${TRAINING_LIMITS.NAME_MAX} characters`, 'name', drill.name);
  }
  if (drill.source === 'starter') {
    // Starter drills ship with the app; "Kopioi omaksi" saves an OWN copy.
    throw new ValidationError('Starter drills are read-only', 'source', drill.source);
  }
}

export function validateTrainingSessionForSave(session: TrainingSession): void {
  if (!session.id?.trim()) throw new ValidationError('Training session id is required', 'id', session.id);
  if (!isTrainingDate(session.date)) throw new ValidationError('Training session date must be YYYY-MM-DD', 'date', session.date);
  if ((session.blocks?.length ?? 0) > TRAINING_LIMITS.BLOCKS_MAX) {
    throw new ValidationError(`A training session can have at most ${TRAINING_LIMITS.BLOCKS_MAX} blocks`, 'blocks');
  }
}

/** Whether a session's date falls inside the range (both ends inclusive). */
export function isInTrainingRange(date: string, range?: TrainingSessionRange): boolean {
  if (!range) return true;
  if (range.from && date < range.from) return false;
  if (range.to && date > range.to) return false;
  return true;
}

/** Sessions in calendar order: date, then start time ('' last within a day). */
export function compareTrainingSessions(a: TrainingSession, b: TrainingSession): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  const at = a.startTime || '99:99';
  const bt = b.startTime || '99:99';
  return at === bt ? a.id.localeCompare(b.id) : at < bt ? -1 : 1;
}

// ---------------------------------------------------------------------------
// Cascades (plan section 4.2): a deleted player / personnel member leaves the
// sessions that mention them. Deleting a team keeps its sessions ("no team").
// ---------------------------------------------------------------------------

/**
 * The session without a deleted player: out of the attendance (children's
 * personal data) and out of every group. Null when the player is not in it,
 * so callers write only what changed.
 */
export function sessionWithoutPlayer(session: TrainingSession, playerId: string): TrainingSession | null {
  let changed = false;
  const attendance = session.attendance.filter((a) => a.playerId !== playerId);
  if (attendance.length !== session.attendance.length) changed = true;
  const blocks = session.blocks.map((block) => {
    if (block.type !== 'groups' || !block.groups.some((g) => g.playerIds.includes(playerId))) return block;
    changed = true;
    return { ...block, groups: block.groups.map((g) => ({ ...g, playerIds: g.playerIds.filter((id) => id !== playerId) })) };
  });
  return changed ? { ...session, attendance, blocks } : null;
}

/**
 * The session without a deleted personnel member: out of the session's
 * coaches, every piste's and every group's coaches. Null when they are not in it.
 */
export function sessionWithoutCoach(session: TrainingSession, personnelId: string): TrainingSession | null {
  let changed = false;
  const coachIds = session.coachIds.filter((id) => id !== personnelId);
  if (coachIds.length !== session.coachIds.length) changed = true;
  const drop = <X extends { coachIds: string[] }>(x: X): X =>
    x.coachIds.includes(personnelId) ? { ...x, coachIds: x.coachIds.filter((id) => id !== personnelId) } : x;
  const blocks = session.blocks.map((block) => {
    if (block.type !== 'groups') return block;
    const has = block.drills.some((d) => d.coachIds.includes(personnelId)) || block.groups.some((g) => g.coachIds.includes(personnelId));
    if (!has) return block;
    changed = true;
    return { ...block, drills: block.drills.map(drop), groups: block.groups.map(drop) };
  });
  return changed ? { ...session, coachIds, blocks } : null;
}
