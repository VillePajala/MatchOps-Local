/**
 * The training pitch look ("Taktiikkataulu", owner-approved editor style A,
 * 2026-12-11): every drill picture in Treenit - the editor, the read view,
 * the run mode, the library cards and thumbnails, the share picture / PDF -
 * is painted with it. The match field (SoccerField), the match planner and
 * Pelikirja keep their own grass (src/utils/fieldDrawing.ts); this only
 * borrows its line drawing.
 *
 * - Grass #4a8550 with mowing bands PARALLEL to the goal line (in the board's
 *   own coordinates the goal is at the top, so the bands run across; a half
 *   pitch shown turned has them upright on the screen), white / black at a
 *   few per cent, and a fine cached grain.
 * - Outside the touch- and goal lines plain grass, clearly darker and with no
 *   mowing bands (the run-off; owner 2026-12-11), so the pitch stands out like
 *   a lit pitch inside a wider field.
 * - Crisp, slightly brighter white lines with a barely-there shadow, and the
 *   goal drawn as a frame with a net behind the goal line.
 *
 * Coordinates are the board's own (DrillDiagramBoard): `W` x `H`, the lines
 * LINE_MARGIN px inside the edges (as fieldDrawing draws them, so items keep
 * their place against the lines), a half pitch showing the top half of a
 * pitch twice as long. `fill` paints a wider (or narrower) part of the same
 * plane: the editor's full-screen run-off paints the whole screen in the
 * board's coordinates, so its bands and lines meet the board's with no seam.
 *
 * Cheap enough for long lists: a few rectangles, one cached grain tile, the
 * line drawing. No per-paint noise generation.
 */

import type { FieldConfig } from '@/types/fieldConfig';
import { drawFieldMarkings } from '@/utils/fieldDrawing';
import type { DrillDiagramArea } from './types';

/** The grass, the bands and the run-off (the approved mockup's values). */
export const TRAINING_GRASS = {
  base: '#4a8550',
  /** White over the light bands, black over the dark ones. */
  bandLight: 0.055,
  bandDark: 0.05,
  /** The run-off: this dark green at this alpha over the plain grass (no bands). */
  runoff: 'rgba(6, 26, 10, 0.42)',
  /** The run-off as one solid colour (a backing behind a picture that does not fill its box): base + runoff. */
  runoffSolid: '#2d5833',
} as const;

/** The lines' inset from the board's edges (px): the same as the match field's drawing. */
export const TRAINING_LINE_MARGIN = 5;
/** Mowing bands from a goal line to the halfway line. */
export const BANDS_PER_HALF = 9;
/** Bands across an area without lines (the free grid). */
const GRID_BANDS = 8;
const PITCH_WIDTH_M = 68;
const GOAL_WIDTH_M = 7.32;
const NET_DEPTH_M = 1.9;

/** The lines' width for a board this wide (crisp on the big views, fine on a thumbnail). */
export const trainingLineWidth = (W: number): number => Math.max(1, Math.min(1.8, W / 290));

/** Whether the area has a pitch's lines (a full or a half pitch; the grid is free grass). */
export const hasPitchLines = (area: DrillDiagramArea): boolean => area === 'full' || area === 'half';

/**
 * The lines' rectangle on a board (its own pixels): the pitch inside the run-off.
 * A half pitch ends at the halfway line on the board's bottom edge; the grid has no
 * lines, so the whole board is the pitch.
 */
export function trainingPitchRect(area: DrillDiagramArea, W: number, H: number): { x0: number; y0: number; x1: number; y1: number } {
  if (!hasPitchLines(area)) return { x0: 0, y0: 0, x1: W, y1: H };
  const m = TRAINING_LINE_MARGIN;
  return { x0: m, y0: m, x1: W - m, y1: area === 'half' ? H : H - m };
}

/** How far the goal's net reaches behind the goal line on a board this wide (px). */
export const trainingNetDepth = (W: number): number => (NET_DEPTH_M * W) / PITCH_WIDTH_M;

let grainTile: HTMLCanvasElement | null | undefined;
/** One small speckle tile, made once and repeated (no noise generated per paint). */
function grain(): HTMLCanvasElement | null {
  if (grainTile !== undefined) return grainTile;
  grainTile = null;
  if (typeof document === 'undefined') return null;
  const size = 64;
  const tile = document.createElement('canvas');
  tile.width = size;
  tile.height = size;
  const c = tile.getContext('2d');
  if (!c || typeof c.createImageData !== 'function') return null;
  const img = c.createImageData(size, size);
  // A fixed seed: the same grain on every paint and every device.
  let seed = 9;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < img.data.length; i += 4) {
    const v = rand() > 0.5 ? 255 : 0;
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = Math.round(rand() * 14);
  }
  c.putImageData(img, 0, 0);
  grainTile = tile;
  return tile;
}

/** The match field's line drawing with the training lines: brighter, crisper, no goal bar (the net is ours). */
function lineConfig(config: FieldConfig, W: number): FieldConfig {
  return {
    ...config,
    style: { ...config.style, grass: 'clean', lineColor: 'rgba(255, 255, 255, 0.94)', lineWidth: trainingLineWidth(W) },
    goal: { ...config.goal, height: 0 },
  };
}

/** A goal at `y` on the goal line: the net behind it (`dir` -1 = up, 1 = down), its frame and the posts' bar. */
function drawGoal(ctx: CanvasRenderingContext2D, W: number, y: number, goalWidth: number, dir: -1 | 1) {
  const s = W / PITCH_WIDTH_M;
  const depth = NET_DEPTH_M * s;
  const x0 = W / 2 - goalWidth / 2;
  const x1 = W / 2 + goalWidth / 2;
  const back = y + dir * depth;
  const lw = trainingLineWidth(W);
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.3)';
  ctx.shadowBlur = 1;
  ctx.shadowOffsetY = 0.6;
  // The net: a fine grid between the frame's sides.
  const step = Math.max(2.4, s * 0.44);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
  ctx.lineWidth = Math.max(0.5, lw * 0.4);
  ctx.beginPath();
  for (let x = x0 + step; x < x1 - 0.5; x += step) {
    ctx.moveTo(x, y);
    ctx.lineTo(x, back);
  }
  for (let d = step; d < depth - 0.5; d += step) {
    ctx.moveTo(x0, y + dir * d);
    ctx.lineTo(x1, y + dir * d);
  }
  ctx.stroke();
  // The frame round the net.
  ctx.beginPath();
  ctx.moveTo(x0, y);
  ctx.lineTo(x0, back);
  ctx.lineTo(x1, back);
  ctx.lineTo(x1, y);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.lineWidth = Math.max(0.8, lw * 0.7);
  ctx.lineJoin = 'round';
  ctx.stroke();
  // The posts and the bar on the line.
  ctx.beginPath();
  ctx.moveTo(x0, y);
  ctx.lineTo(x1, y);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = lw * 2;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();
}

export interface TrainingPitchPaint {
  /** The board's own size (px). */
  W: number;
  H: number;
  area: DrillDiagramArea;
  config: FieldConfig;
  /** The part of the board's plane to paint (default the board). May reach beyond it (the editor's run-off). */
  fill?: { x: number; y: number; w: number; h: number };
  /** Draw the lines and the goals (default: where the area has them). */
  lines?: boolean;
}

/**
 * Paints the training grass, its run-off and (where the area has them) the
 * lines and goals onto `ctx`, in the board's own coordinates (the caller sets
 * any transform: the device pixel ratio, the editor's turn).
 */
export function paintTrainingPitch(ctx: CanvasRenderingContext2D, { W, H, area, config, fill, lines }: TrainingPitchPaint): void {
  const f = fill ?? { x: 0, y: 0, w: W, h: H };
  const markings = hasPitchLines(area);
  const half = area === 'half';
  const paintH = half ? H * 2 : H;
  const m = markings ? TRAINING_LINE_MARGIN : 0;
  const futsal = config.gameType === 'futsal';

  // The grass (an indoor futsal court keeps its own floor colour, with no bands).
  ctx.fillStyle = futsal ? config.style.fieldColor : TRAINING_GRASS.base;
  ctx.fillRect(f.x, f.y, f.w, f.h);
  if (!futsal) {
    // Bands parallel to the goal line, counted from the goal line, on the pitch only (the run-off is plain).
    const bandH = markings ? (paintH / 2 - m) / BANDS_PER_HALF : H / GRID_BANDS;
    const pr = trainingPitchRect(area, W, H);
    const bx0 = Math.max(f.x, pr.x0);
    const bx1 = Math.min(f.x + f.w, pr.x1);
    const by0 = Math.max(f.y, pr.y0);
    const by1 = Math.min(f.y + f.h, pr.y1);
    if (bandH > 0 && bx1 > bx0 && by1 > by0) {
      const k0 = Math.floor((by0 - m) / bandH);
      const k1 = Math.ceil((by1 - m) / bandH);
      for (let k = k0; k < k1; k++) {
        const light = ((k % 2) + 2) % 2 === 0;
        const y0 = Math.max(by0, m + k * bandH);
        const y1 = Math.min(by1, m + (k + 1) * bandH);
        if (y1 <= y0) continue;
        ctx.fillStyle = light ? `rgba(255, 255, 255, ${TRAINING_GRASS.bandLight})` : `rgba(0, 0, 0, ${TRAINING_GRASS.bandDark})`;
        ctx.fillRect(bx0, y0, bx1 - bx0, y1 - y0);
      }
    }
    const tile = grain();
    const pattern = tile ? ctx.createPattern(tile, 'repeat') : null;
    if (pattern) {
      ctx.fillStyle = pattern;
      ctx.fillRect(f.x, f.y, f.w, f.h);
    }
  }

  // The run-off: everything outside the lines clearly darker.
  const r = trainingPitchRect(area, W, H);
  ctx.beginPath();
  ctx.rect(f.x, f.y, f.w, f.h);
  ctx.rect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
  ctx.fillStyle = TRAINING_GRASS.runoff;
  ctx.fill('evenodd');

  if (!markings || lines === false) return;
  const lw = trainingLineWidth(W);
  ctx.save();
  if (half) {
    // Only this half: the other half's lines would show in the run-off past the halfway line.
    ctx.beginPath();
    ctx.rect(f.x, f.y, f.w, Math.max(0, H + lw - f.y));
    ctx.clip();
  }
  drawFieldMarkings(ctx, W, paintH, lineConfig(config, W));
  ctx.restore();
  const goalWidth = futsal ? W * config.goal.width : (GOAL_WIDTH_M * W) / PITCH_WIDTH_M;
  drawGoal(ctx, W, m, goalWidth, -1);
  if (!half) drawGoal(ctx, W, paintH - m, goalWidth, 1);
}
