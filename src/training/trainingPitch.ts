/**
 * The training pitch look, MATCH VIEW style (owner-approved r6c mockups,
 * 2026-12-11): every drill picture in Treenit - the editor, the read view, the
 * run mode, the library cards and thumbnails, the share picture / PDF - is
 * painted with it.
 *
 * - The grass and the lines are the match view's own drawing
 *   (src/utils/fieldDrawing.ts drawFieldBackground / drawFieldMarkings with the
 *   app's field config), so a drill sits on the same pitch as a match. The
 *   grass is painted with a FIXED SEED (seeded, cached noise tiles): the same
 *   drill always looks identical and a long list of thumbnails generates no
 *   noise per picture. The match view itself is unchanged (it passes no seed).
 * - The grass is painted upright on the SCREEN (its gradient, light and
 *   mowing stripes run as on the match view) even where the board is shown
 *   turned (`turn`); the lines are drawn in the board's own plane.
 * - No white goal bar: the goal is a thin NET in the line style behind the
 *   goal line.
 * - Small pictures keep their lines visible: a minimum line width and a
 *   brighter line colour below ~240 px (the 76 px picker thumbnails).
 * - A futsal court keeps its own floor (the futsal config's background).
 *
 * Coordinates are the board's own (DrillDiagramBoard): `W` x `H`, the lines
 * LINE_MARGIN px inside the edges (as fieldDrawing draws them, so items keep
 * their place against the lines), a half pitch showing the top half of a
 * pitch twice as long. `fill` paints a wider part of the same plane (a
 * picture's run-off frame).
 */

import { futsalCourtConfig, getFieldConfig } from '@/config/fieldConfigs';
import type { FieldConfig } from '@/types/fieldConfig';
import { drawFieldBackground, drawFieldBounds, drawFieldMarkings } from '@/utils/fieldDrawing';
import { areaOf, areaPartView, courtOfSpec, courtSizeOfSpec, gridSizeOfSpec, type AreaSpec, type DrillDiagramArea, type PitchLinesStyle } from './types';
import { FUTSAL_GOAL_WIDTH_M } from './diagram';

/** The fixed seed of every training picture's grass texture (deterministic, cached). */
export const TRAINING_GRASS_SEED = 7;

/** The navy round the grass where a picture does not fill its box (the match view's carbon). */
export const TRAINING_FRAME_NAVY = '#0f172a';

/** The lines' inset from the board's edges (px): the same as the match field's drawing. */
export const TRAINING_LINE_MARGIN = 5;
const PITCH_WIDTH_M = 68;
const PITCH_LENGTH_M = 105;
const GOAL_WIDTH_M = 7.32;
const NET_DEPTH_M = 2;
/** The futsal goal's net, about 1 m deep (the court's width: the drawing's courtSize, courtSizeOf). */
const FUTSAL_NET_DEPTH_M = 1;
/** Below this board width the lines get brighter and keep a minimum width (small thumbnails). */
const SMALL_BOARD_PX = 240;
/** The brightest the lines get on the smallest pictures. */
const SMALL_LINE_ALPHA = 0.92;

/**
 * "Himmeät" (owner-approved r10, 2026-12-13): every line at about 0.27 white, brightening on small
 * pictures only up to 0.50 (its own ceiling); a lighter shadow; the nets faded; the quarter's cut
 * edge 0.22 (0.40 on small pictures). The Ruutu square's edge never changes.
 */
const FAINT_LINE_ALPHA = 0.27;
const FAINT_SMALL_LINE_ALPHA = 0.5;
const FAINT_EDGE_ALPHA = 0.22;
const FAINT_SMALL_EDGE_ALPHA = 0.4;
const FAINT_LINE_SHADOW = { color: 'rgba(0, 0, 0, 0.12)', blur: 1, offsetY: 0.5 };

/** The nets' look per style: the mesh, the frame, the bar on the line (alpha of white), the shadow's blur. */
const NET_LOOK: Record<'normal' | 'faint', { mesh: number; frame: number; bar: number; blur: number }> = {
  normal: { mesh: 0.32, frame: 0.75, bar: 0.95, blur: 1.5 },
  faint: { mesh: 0.14, frame: 0.36, bar: 0.48, blur: 0.8 },
};

/** How far toward the small-picture brightness a board this wide is (0 on large boards, 1 at 60 px). */
const smallT = (W: number): number => (W >= SMALL_BOARD_PX ? 0 : Math.min(1, (SMALL_BOARD_PX - Math.max(0, W)) / (SMALL_BOARD_PX - 60)));

/**
 * The lines' width for a board this wide: the match view's 2 px on the editor's
 * board, finer on cards, never under 1 px (a 76 px thumbnail keeps its lines).
 */
export const trainingLineWidth = (W: number): number => Math.max(1, Math.min(2, W / 200));

/**
 * The lines' brightness (alpha of white) for a board this wide: the match
 * view's own value on large boards, brighter on small ones so the thin lines
 * still read at 76 px.
 */
export function trainingLineAlpha(W: number, config: FieldConfig, style: PitchLinesStyle = 'all'): number {
  if (style === 'faint') return FAINT_LINE_ALPHA + (FAINT_SMALL_LINE_ALPHA - FAINT_LINE_ALPHA) * smallT(W);
  const base = config.style.lineOpacity ?? 0.6;
  if (W >= SMALL_BOARD_PX) return base;
  const t = Math.min(1, (SMALL_BOARD_PX - Math.max(0, W)) / (SMALL_BOARD_PX - 60));
  return Math.max(base, Math.min(SMALL_LINE_ALPHA, base + (SMALL_LINE_ALPHA - base) * t));
}

/**
 * Whether the area has a pitch's lines: a full or a half pitch, the quarter (a true quarter of a
 * full pitch, drawQuarterPitch) and the eighth (drawEighthPitch). The grid is free grass with a soft edge (drawAreaEdge).
 */
export const hasPitchLines = (area: DrillDiagramArea): boolean => area !== 'grid';


/** How bright the soft edge of an area without pitch lines is (alpha of white): fainter than the lines. */
export const AREA_EDGE_ALPHA = 0.38;
/** The brightest the soft edge gets on the smallest pictures. */
const SMALL_EDGE_ALPHA = 0.6;

/** The soft edge's brightness for a board this wide: brighter on small pictures, like the lines. */
export function trainingEdgeAlpha(W: number, style: PitchLinesStyle = 'all'): number {
  // (Only the quarter's cut edge passes a style: the Ruutu square's edge is the same in every style.)
  if (style === 'faint') return FAINT_EDGE_ALPHA + (FAINT_SMALL_EDGE_ALPHA - FAINT_EDGE_ALPHA) * smallT(W);
  if (W >= SMALL_BOARD_PX) return AREA_EDGE_ALPHA;
  const t = Math.min(1, (SMALL_BOARD_PX - Math.max(0, W)) / (SMALL_BOARD_PX - 60));
  return AREA_EDGE_ALPHA + (SMALL_EDGE_ALPHA - AREA_EDGE_ALPHA) * t;
}

/**
 * The grid's square (an area without pitch lines): a thin soft white line just inside
 * the board's edges (owner 2026-12-12: the free grass round it hid where items stop). The lines'
 * width (2 px on the editor's board, never under 1 px), fainter than the pitch lines; no cones.
 */
export function drawAreaEdge(ctx: CanvasRenderingContext2D, W: number, H: number): void {
  if (!(W > 0 && H > 0)) return;
  const lw = trainingLineWidth(W);
  const i = lw / 2;
  ctx.save();
  ctx.strokeStyle = `rgba(255, 255, 255, ${trainingEdgeAlpha(W).toFixed(2)})`;
  ctx.lineWidth = lw;
  ctx.lineJoin = 'miter';
  ctx.beginPath();
  ctx.moveTo(i, i);
  ctx.lineTo(W - i, i);
  ctx.lineTo(W - i, H - i);
  ctx.lineTo(i, H - i);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

/**
 * The lines' rectangle on a board (its own pixels). A half pitch ends at the
 * halfway line on the board's bottom edge; the grid has no lines, so the whole
 * board is the pitch.
 */
export function trainingPitchRect(area: DrillDiagramArea, W: number, H: number): { x0: number; y0: number; x1: number; y1: number } {
  if (!hasPitchLines(area)) return { x0: 0, y0: 0, x1: W, y1: H };
  const m = TRAINING_LINE_MARGIN;
  return { x0: m, y0: m, x1: W - m, y1: area === 'half' ? H : H - m };
}

/**
 * How far the goal's net reaches behind the goal line on a board this wide (px): every area, the
 * quarter too. On the futsal court (owner r18) about 1 m of its width (`futsalWidthM`, the drawing's
 * courtSize; absent = a soccer pitch).
 */
export const trainingNetDepth = (W: number, futsalWidthM?: number): number =>
  Math.max(3, ((futsalWidthM ? FUTSAL_NET_DEPTH_M : NET_DEPTH_M) * (W - 2 * TRAINING_LINE_MARGIN)) / (futsalWidthM || PITCH_WIDTH_M));

/** One line config per futsal court size. Small and bounded: whole metres, 15..25 wide x 25..42 long. */
const futsalConfigs = new Map<string, FieldConfig>();

/**
 * The line config of a drawing's court: the soccer pitch, or the futsal court at the drawing's own
 * size (owner r20: courtSize, the markings at their real sizes; futsalCourtConfig). One object per
 * size, so a memo keyed on it holds.
 */
export function trainingFieldConfig(spec: AreaSpec): FieldConfig {
  if (courtOfSpec(spec) !== 'futsal') return getFieldConfig('soccer');
  const { w, h } = courtSizeOfSpec(spec);
  const key = `${w}x${h}`;
  let config = futsalConfigs.get(key);
  if (!config) {
    config = futsalCourtConfig(w, h);
    futsalConfigs.set(key, config);
  }
  return config;
}

/**
 * The futsal court's width (m) of a line config, for the net's depth; undefined on soccer. Read back
 * from its 3 m goal's share of the width (futsalCourtConfig) and rounded: every court width is whole metres.
 */
const futsalWidthOf = (config: FieldConfig): number | undefined =>
  config.gameType === 'futsal' ? Math.round(FUTSAL_GOAL_WIDTH_M / config.goal.width) : undefined;

/**
 * Whether the area's markings have a goal (a net behind a goal line): the full and the half pitch,
 * the quarter (half a goal) and an eighth at the goal end (owner r19: the quarter's half goal). Not
 * an eighth at the halfway line nor Ruutu. `part` = the piece (areaPartOf; null = the default). It is
 * required on purpose: an eighth at the goal end has a goal, so a caller that forgot it would be wrong.
 */
export const hasGoals = (area: DrillDiagramArea, part: number | null): boolean =>
  area === 'eighth' ? areaPartView(area, part).goalEnd : area !== 'grid';

/**
 * The whole pitch a quarter board is cut from (px): its long centre line on the board's right
 * lines' edge (x = W - margin), its halfway line on the bottom one (y = H - margin).
 */
const quarterPitchSize = (W: number, H: number): { w: number; h: number } => ({
  w: 2 * W - 2 * TRAINING_LINE_MARGIN,
  h: 2 * H - 2 * TRAINING_LINE_MARGIN,
});


/** The match view's line drawing with the training line width / brightness and no goal bar (the net is ours). */
export function trainingLineConfig(config: FieldConfig, W: number, style: PitchLinesStyle = 'all'): FieldConfig {
  const alpha = trainingLineAlpha(W, config, style);
  return {
    ...config,
    style: {
      ...config.style,
      lineColor: `rgba(255, 255, 255, ${alpha.toFixed(2)})`,
      lineOpacity: alpha,
      lineWidth: trainingLineWidth(W),
      ...(style === 'faint' ? { lineShadow: FAINT_LINE_SHADOW } : {}),
    },
    goal: { ...config.goal, height: 0 },
    // Owner r24: the futsal substitution zones (dashes on a touchline) read as a broken line on a drill
    // picture; the match view keeps them.
    substitutionZone: undefined,
  };
}

/**
 * The grass of a `w` x `h` box, upright on the screen: the match view's
 * background with the training seed (deterministic). Futsal paints its floor.
 */
export function paintTrainingGrass(ctx: CanvasRenderingContext2D, w: number, h: number, config: FieldConfig): void {
  if (!(w > 0 && h > 0)) return;
  drawFieldBackground(ctx, w, h, config, { seed: TRAINING_GRASS_SEED });
}

/**
 * A goal at `y` on the goal line, in the match line style: a fine soft mesh
 * behind the line (`dir` -1 = up, 1 = down), its frame, and the posts' bar on
 * the line in the lines' own white. Centred on `cx` (default the board's middle;
 * a quarter's goal sits on its cut edge), `depth` px deep.
 */
function drawNet(
  ctx: CanvasRenderingContext2D,
  W: number,
  y: number,
  goalWidth: number,
  dir: -1 | 1,
  cx: number = W / 2,
  style: PitchLinesStyle = 'all',
  depth: number = trainingNetDepth(W),
) {
  const look = NET_LOOK[style === 'faint' ? 'faint' : 'normal'];
  const sc = trainingLineWidth(W) / 2;
  const x0 = cx - goalWidth / 2;
  const x1 = cx + goalWidth / 2;
  const back = y + dir * depth;
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
  ctx.shadowBlur = look.blur * sc;
  ctx.shadowOffsetY = 0.5;
  const step = Math.max(1.6, 2.6 * sc);
  ctx.strokeStyle = `rgba(255, 255, 255, ${look.mesh})`;
  ctx.lineWidth = Math.max(0.5, 0.7 * sc);
  ctx.beginPath();
  for (let x = x0 + step; x < x1 - 0.5; x += step) {
    ctx.moveTo(x, y);
    ctx.lineTo(x, back);
  }
  for (let d = step; d < depth - 0.3; d += step) {
    ctx.moveTo(x0, y + dir * d);
    ctx.lineTo(x1, y + dir * d);
  }
  ctx.stroke();
  ctx.strokeStyle = `rgba(255, 255, 255, ${look.frame})`;
  ctx.lineWidth = Math.max(1, 1.6 * sc);
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x0, y);
  ctx.lineTo(x0, back);
  ctx.lineTo(x1, back);
  ctx.lineTo(x1, y);
  ctx.stroke();
  ctx.strokeStyle = `rgba(255, 255, 255, ${look.bar})`;
  ctx.lineWidth = Math.max(1.4, 2.4 * sc);
  ctx.beginPath();
  ctx.moveTo(x0, y);
  ctx.lineTo(x1, y);
  ctx.stroke();
  ctx.restore();
}

/** The faint dashed line where the quarter was cut from the pitch: its brightness is the grid's soft edge (trainingEdgeAlpha). */
export const quarterCutDash = (W: number): [number, number] => {
  const lw = trainingLineWidth(W);
  return [3.5 * lw, 3 * lw];
};

export interface QuarterPitchOptions {
  /** The part of the board's plane being painted (a run-off frame round the board); the net may show in it. */
  fill?: { x: number; y: number; w: number; h: number };
  /**
   * Draw the quarter mirrored (touchline on the right, the goal's half at the top-left): the pieces
   * whose areaPartView says so (owner r19, the drawing's `areaPart`). Default false: the left-hand
   * quarter. The board's coordinates do not change (the same 34 x 52.5 m rectangle).
   */
  mirror?: boolean;
  /** The lines' style (the drill's "Kentän viivat"). */
  style?: PitchLinesStyle;
}

/** The quarter's board height (px) that has an eighth's board of this height inside it at the same scale (owner r19). */
const quarterOfEighthH = (H: number): number => 2 * H - 2 * TRAINING_LINE_MARGIN;

/**
 * The quarter (owner-approved option A "Oikea neljännes", 2026-12-12): a TRUE quarter of a full
 * pitch, its goal end at the top, always upright. The match view's own markings of the whole
 * pitch (drawFieldMarkings at twice the board's lines size) clipped to the top-left quarter, so it
 * reads exactly as that part of a full pitch: the touchline (left), half the goal line with the
 * corner arc (top-left), half the goal and its net (top-right, the goal cut by the long centre
 * line), half the penalty area, goal area and penalty arc, the penalty spot, the halfway line
 * (bottom) and a quarter of the centre circle (bottom-right). The right edge, where the quarter was
 * cut from the pitch, is a faint dashed line, not a marking. Same line style as the other pitches.
 */
export function drawQuarterPitch(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  config: FieldConfig,
  { fill, mirror = false, style = 'all' }: QuarterPitchOptions = {},
): void {
  if (!(W > 0 && H > 0)) return;
  const m = TRAINING_LINE_MARGIN;
  const lw = trainingLineWidth(W);
  const whole = quarterPitchSize(W, H);
  const cut = W - m;
  const f = fill ?? { x: 0, y: 0, w: W, h: H };
  // The painted part in the (possibly mirrored) drawing plane: reaching left as far as it does either way.
  const left = Math.min(f.x, W - (f.x + f.w));
  ctx.save();
  if (mirror) {
    ctx.translate(W, 0);
    ctx.scale(-1, 1);
  }
  // The real markings: only this quarter (the run-off above keeps the net; nothing past the cut or the halfway line).
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, f.y, cut - left, Math.max(0, H - m + lw / 2 - f.y));
  ctx.clip();
  // "Vain rajat": the whole pitch's boundary and halfway line, clipped to the quarter: its touchline,
  // goal line and halfway line (the cut edge is drawn below in every style).
  (style === 'bounds' ? drawFieldBounds : drawFieldMarkings)(ctx, whole.w, whole.h, trainingLineConfig(config, W, style));
  const futsal = config.gameType === 'futsal';
  const goalWidth = futsal ? whole.w * config.goal.width : (GOAL_WIDTH_M * (whole.w - 2 * m)) / PITCH_WIDTH_M;
  // The net as deep on the screen as on the other pitches of this board width (owner 2026-12-12: not
  // doubled by the 2x drawing), so its run-off matches theirs; the goal's width is to scale.
  drawNet(ctx, W, m, goalWidth, -1, cut, style);
  ctx.restore();
  // The cut edge: the pitch's long centre line, just inside the board (the whole stroke shows).
  ctx.strokeStyle = `rgba(255, 255, 255, ${trainingEdgeAlpha(W, style).toFixed(2)})`;
  ctx.lineWidth = Math.max(1, lw * 0.9);
  ctx.setLineDash(quarterCutDash(W));
  ctx.beginPath();
  ctx.moveTo(cut - lw / 2, m);
  ctx.lineTo(cut - lw / 2, H - m);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

/**
 * The eighth (owner r17; redrawn r19, 2026-12-14): a quarter cut across, 34 m across x 26.25 m along,
 * drawn as one HALF OF THE QUARTER'S OWN PICTURE (drawQuarterPitch, at twice the board's height less
 * a margin, so the scale is the same), so it reads in the quarter's orientation: the touchline at the
 * side, and either the goal line at the top (`goalEnd`: the corner arc, the goal area, the edge of the
 * penalty area and its arc, the penalty spot and half the goal with its net, as on the quarter) or the
 * halfway line at the bottom (a quarter of the centre circle at the bottom corner). `mirror` puts the
 * touchline on the right (areaPartView). The two edges where it was cut (the pitch's long centre line
 * at the side; across the quarter, at the bottom or the top) are faint dashed lines in every lines
 * style, as the quarter's cut edge. This is the board's own (stored) orientation; since r21 every
 * surface shows it turned, portrait, its goal end on the right (displayTurned).
 */
export function drawEighthPitch(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  config: FieldConfig,
  { fill, mirror = false, goalEnd = false, style = 'all' }: QuarterPitchOptions & { goalEnd?: boolean } = {},
): void {
  if (!(W > 0 && H > 0)) return;
  const m = TRAINING_LINE_MARGIN;
  const lw = trainingLineWidth(W);
  const f = fill ?? { x: 0, y: 0, w: W, h: H };
  // The quarter's picture this eighth is half of, and how far up it is drawn (the halfway half: by the eighth's own length).
  const QH = quarterOfEighthH(H);
  const shift = goalEnd ? 0 : -(H - 2 * m);
  // The cut across the quarter: at the bottom of a goal-end eighth, at the top of a halfway one.
  const cutY = goalEnd ? H - m - lw / 2 : m + lw / 2;
  ctx.save();
  // Only this eighth: nothing past the cut across (the goal end keeps its net's run-off above).
  ctx.beginPath();
  if (goalEnd) ctx.rect(f.x, f.y, f.w, Math.max(0, cutY - f.y));
  else ctx.rect(f.x, cutY, f.w, Math.max(0, f.y + f.h - cutY));
  ctx.clip();
  ctx.translate(0, shift);
  drawQuarterPitch(ctx, W, QH, config, { fill: { ...f, y: f.y - shift }, mirror, style });
  ctx.restore();
  // The cut across the quarter (the quarter drew the side one, the long centre line).
  ctx.save();
  ctx.strokeStyle = `rgba(255, 255, 255, ${trainingEdgeAlpha(W, style).toFixed(2)})`;
  ctx.lineWidth = Math.max(1, lw * 0.9);
  ctx.setLineDash(quarterCutDash(W));
  ctx.beginPath();
  ctx.moveTo(m, cutY);
  ctx.lineTo(W - m, cutY);
  ctx.stroke();
  ctx.restore();
}

export interface TrainingPitchPaint {
  /** The board's own size (px). */
  W: number;
  H: number;
  area: DrillDiagramArea;
  config: FieldConfig;
  /** The part of the board's plane to paint (default the board). May reach beyond it (a run-off frame). */
  fill?: { x: number; y: number; w: number; h: number };
  /** Draw the lines and the goals (default: where the area has them). */
  lines?: boolean;
  /** Paint the grass (default true). False: the lines only, over grass painted by someone else. */
  grass?: boolean;
  /**
   * The board is shown turned this much clockwise (a half pitch): the grass is painted upright on the
   * screen all the same (its light and stripes as on the match view).
   */
  turn?: 0 | 90;
  /** The drill's lines style ("Kentän viivat"; default all). The Ruutu square ignores it. */
  linesStyle?: PitchLinesStyle;
  /** Which piece of the pitch a quarter or an eighth is (owner r19: areaPartOf; null / absent = the default piece). */
  part?: number | null;
}

/**
 * Paints the training grass over `fill` and (where the area has them) the
 * lines and the goals' nets onto `ctx`, in the board's own coordinates (the
 * caller sets any transform: the device pixel ratio, a picture's turn).
 */
export function paintTrainingPitch(ctx: CanvasRenderingContext2D, { W, H, area, config, fill, lines, grass = true, turn = 0, linesStyle = 'all', part = null }: TrainingPitchPaint): void {
  const f = fill ?? { x: 0, y: 0, w: W, h: H };
  if (grass) {
    ctx.save();
    if (turn === 90) {
      // Board (x, y) shows at screen (H - y, x): paint the screen's upright box back into the board's plane.
      ctx.translate(f.x, f.y + f.h);
      ctx.rotate(-Math.PI / 2);
      paintTrainingGrass(ctx, f.h, f.w, config);
    } else {
      ctx.translate(f.x, f.y);
      paintTrainingGrass(ctx, f.w, f.h, config);
    }
    ctx.restore();
  }

  if (lines === false) return;
  // The grid square has no pitch lines: a soft edge shows where the area ends.
  if (!hasPitchLines(area)) {
    drawAreaEdge(ctx, W, H);
    return;
  }
  if (area === 'quarter') {
    drawQuarterPitch(ctx, W, H, config, { fill: f, style: linesStyle, mirror: areaPartView(area, part).mirror });
    return;
  }
  if (area === 'eighth') {
    drawEighthPitch(ctx, W, H, config, { fill: f, style: linesStyle, ...areaPartView(area, part) });
    return;
  }
  const half = area === 'half';
  const paintH = half ? H * 2 : H;
  const lw = trainingLineWidth(W);
  ctx.save();
  if (half) {
    // Only this half: the other half's lines would show past the halfway line. The clip ends at the
    // halfway line's outer edge (H + lw / 2), so the touchlines stop exactly at it (owner r24: they ran
    // half a line width past it).
    ctx.beginPath();
    ctx.rect(f.x, f.y, f.w, Math.max(0, H + lw / 2 - f.y));
    ctx.clip();
  }
  (linesStyle === 'bounds' ? drawFieldBounds : drawFieldMarkings)(ctx, W, paintH, trainingLineConfig(config, W, linesStyle));
  ctx.restore();
  const futsal = config.gameType === 'futsal';
  const goalWidth = futsal ? W * config.goal.width : (GOAL_WIDTH_M * (W - 2 * TRAINING_LINE_MARGIN)) / PITCH_WIDTH_M;
  const m = TRAINING_LINE_MARGIN;
  const depth = trainingNetDepth(W, futsalWidthOf(config));
  drawNet(ctx, W, m, goalWidth, -1, W / 2, linesStyle, depth);
  if (!half) drawNet(ctx, W, paintH - m, goalWidth, 1, W / 2, linesStyle, depth);
}

/**
 * The whole pitch (px) a board's lines are drawn from: the full one itself, twice the board's height
 * for a half, twice both for the quarter (its top-left part shows), and for a goal-end eighth twice
 * the quarter of it (owner r19: the quarter's upper half).
 */
function paintedPitch(area: DrillDiagramArea, W: number, H: number): { PW: number; PH: number } {
  const m = TRAINING_LINE_MARGIN;
  const QH = area === 'eighth' ? quarterOfEighthH(H) : H;
  return {
    PW: area === 'quarter' || area === 'eighth' ? 2 * W - 2 * m : W,
    PH: area === 'full' ? H : area === 'half' ? 2 * H : 2 * QH - 2 * m,
  };
}

/**
 * The landmarks a dragged item lines up with (owner 2026-12-13, smart guides), in the board's own
 * pixels (`W` x `H`, unturned): the area's own centre lines, and on a pitch the long centre line, the
 * penalty spots, the middles of the penalty and goal areas (as painted by drawSoccerMarkings /
 * drawFutsalMarkings) and the centre circle's middle where it is inside the area. Points on the
 * area's edge are left out (the halfway line of a half, the quarter's cut edge).
 */
export function pitchLandmarks(area: DrillDiagramArea, W: number, H: number, config: FieldConfig, part: number | null = null): { xs: number[]; ys: number[] } {
  const xs = [W / 2];
  const ys = [H / 2];
  if (!hasPitchLines(area) || !(W > 0 && H > 0)) return { xs, ys };
  // An eighth at the halfway line has no spots or boxes inside it (the centre spot is on its corner): its own middles.
  if (area === 'eighth' && !areaPartView(area, part).goalEnd) return { xs, ys };
  const m = TRAINING_LINE_MARGIN;
  const { PW, PH } = paintedPitch(area, W, H);
  const box = config.penaltyArea.type === 'rectangle';
  const fromTop: number[] = [];
  if (config.gameType === 'futsal') {
    const half = (PW * config.goal.width) / 2;
    const arc = Math.min(PH * config.penaltyArea.height, Math.max(0, PW / 2 - half - m));
    fromTop.push(Math.min(PH * config.penaltySpotDistance, arc));
  } else {
    fromTop.push(PH * config.penaltySpotDistance);
    if (box) fromTop.push((PH * config.penaltyArea.height) / 2);
    if (config.goalArea.enabled) fromTop.push((PH * config.goalArea.height) / 2);
  }
  const inside = (v: number, max: number) => v > m + 1 && v < max - m - 1;
  for (const d of fromTop) {
    const top = m + d;
    if (inside(top, H)) ys.push(top);
    if (area === 'full') ys.push(PH - m - d);
  }
  // The long centre line (the full pitch and the half: the area's own middle; the quarter: its cut edge).
  if (area === 'full') ys.push(PH / 2);
  return { xs: xs.filter((x) => inside(x, W)), ys: ys.filter((y) => inside(y, H)) };
}

/**
 * The pitch's lines an area's edge lines up with (owner r13), in the board's own pixels (`W` x `H`,
 * unturned), sorted: the touchlines and goal lines, the halfway line, and on a soccer pitch the
 * penalty and goal areas' lines (as drawSoccerMarkings paints them). The quarter: its touchline, its
 * cut edge (the long centre line) and the halfway line. Ruutu: its border.
 */
export function pitchEdgeLines(area: DrillDiagramArea, W: number, H: number, config: FieldConfig, part: number | null = null): { xs: number[]; ys: number[] } {
  if (!(W > 0 && H > 0)) return { xs: [], ys: [] };
  if (!hasPitchLines(area)) return { xs: [0, W], ys: [0, H] };
  const m = TRAINING_LINE_MARGIN;
  const view = areaPartView(area, part);
  // An eighth at the halfway line: its touchline and halfway line, and its two cut edges (no box reaches it).
  if (area === 'eighth' && !view.goalEnd) return { xs: [m, W - m], ys: [m, H - m] };
  const { PW, PH } = paintedPitch(area, W, H);
  const xs = [m, PW - m];
  const ys = [m, PH - m, PH / 2];
  // The quarter's (and the eighth's) cut edge is the long centre line, drawn (dashed) at its right;
  // the goal-end eighth's other cut is across, at its bottom.
  if (area === 'quarter' || area === 'eighth') xs.push(PW / 2);
  if (area === 'eighth') ys.push(H - m);
  const boxes: { w: number; h: number }[] = [];
  if (config.gameType !== 'futsal') {
    if (config.penaltyArea.type === 'rectangle') boxes.push({ w: config.penaltyArea.width, h: config.penaltyArea.height });
    if (config.goalArea.enabled) boxes.push({ w: config.goalArea.width, h: config.goalArea.height });
  }
  for (const b of boxes) {
    const left = (PW - PW * b.w) / 2;
    xs.push(left, PW - left);
    ys.push(m + PH * b.h, PH - m - PH * b.h);
  }
  const keep = (v: number[], max: number) => [...new Set(v.filter((n) => n >= 0 && n <= max + 1e-6))].sort((a, b) => a - b);
  // A mirrored piece (owner r19) has its touchline on the right: every line across mirrors with it.
  return { xs: keep(view.mirror ? xs.map((x) => W - x) : xs, W), ys: keep(ys, H) };
}

/**
 * Metres per board pixel across and along (owner r13: an area's size while it is resized), from the
 * real pitch between its painted lines: the full pitch 68 x 105 m, the half 68 x 52.5, the quarter
 * 34 x 52.5 (touchline to its cut, goal line to the halfway line), the eighth 34 x 26.25 (touchline
 * to the long centre line, its goal line or halfway line to the cut across); the futsal court at its own
 * size (owner r20: courtSize, 25 x 38 m by default) and its half court; Ruutu its own size (gridSizeOf, 20 x 20 m unless the coach set it - the
 * square has no lines to measure by).
 */
export function metresPerPx(spec: AreaSpec, W: number, H: number): [number, number] {
  const m = TRAINING_LINE_MARGIN;
  const futsal = courtOfSpec(spec) === 'futsal';
  const court = courtSizeOfSpec(spec);
  const across = futsal ? court.w : PITCH_WIDTH_M;
  const along = futsal ? court.h : PITCH_LENGTH_M;
  switch (areaOf(spec)) {
    case 'full':
      return [across / (W - 2 * m), along / (H - 2 * m)];
    case 'half':
      return [across / (W - 2 * m), along / 2 / (H - m)];
    case 'quarter':
      return [PITCH_WIDTH_M / 2 / (W - 2 * m), PITCH_LENGTH_M / 2 / (H - 2 * m)];
    case 'eighth':
      return [PITCH_WIDTH_M / 2 / (W - 2 * m), PITCH_LENGTH_M / 4 / (H - 2 * m)];
    case 'grid': {
      const g = gridSizeOfSpec(spec);
      return [g.w / W, g.h / H];
    }
  }
}

/** A size in metres as shown: whole metres, halves below 10 m (never 0). */
export function roundMetres(v: number): number {
  const r = v < 10 ? Math.round(v * 2) / 2 : Math.round(v);
  return Math.max(0.5, r);
}
