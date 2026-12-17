/**
 * The picture of a drill sketch that goes to the coach's AI provider
 * ("Luonnostele (AI)", Treenit #35, owner decision 2026-12-09).
 *
 * Not the on-screen board: a PLAIN flat dark-green background with only the
 * area's lines (outline; on a half / full pitch the penalty and goal areas and
 * the halfway line; on a quarter their halves at the top right; on an eighth the centre circle's quarter at the bottom right) and the strokes in high-contrast colours. Flat colour
 * compresses to a few tens of KB where the textured grass took hundreds, and
 * the model reads the strokes better without the texture. The board on screen
 * is unchanged.
 *
 * PNG or JPEG, whichever data URL is shorter; at most SKETCH_IMAGE_MAX_PX on
 * the longer side. Coordinates as everywhere: x 0..68 across the drawn area,
 * y 0..100 along it (the goal at the top of a half pitch).
 */

import { EIGHTH_LENGTH_M, EIGHTH_WIDTH_M, diagramAspect, smoothBeziers, type DiagramPoint } from './diagram';
import { FUTSAL_COURT_DEFAULT, type DrillDiagramArea, type DrillDiagramDrawing, type PenColor } from './types';
import type { GameType } from '@/types/game';

/** The longer side, in pixels. */
export const SKETCH_IMAGE_MAX_PX = 768;
/** What an image should stay under (base64 data URL characters, ~120 KB). */
export const SKETCH_IMAGE_TARGET_CHARS = 160_000;

export const SKETCH_BACKGROUND = '#1b4d2e';
const LINE = 'rgba(255,255,255,0.55)';
/** Stronger than the board's palette: the model only has these pixels. */
export const SKETCH_INK: Record<PenColor, string> = { white: '#ffffff', yellow: '#ffd400', gold: '#ffd400', red: '#ff2d55' };

/** The picture's size in pixels for an area (the longer side SKETCH_IMAGE_MAX_PX). */
export function sketchImageSize(area: DrillDiagramArea, maxPx: number = SKETCH_IMAGE_MAX_PX, court: GameType = 'soccer'): { w: number; h: number } {
  const aspect = diagramAspect({ area, ...(court === 'futsal' ? { court } : {}) });
  return aspect >= 1 ? { w: maxPx, h: Math.round(maxPx / aspect) } : { w: Math.round(maxPx * aspect), h: maxPx };
}

/** The centre circle's radius (Laws of the Game). */
const CENTRE_CIRCLE_R_M = 9.15;

/**
 * The futsal court's lines (owner r18): the default court (owner r20: 25 x 38 m, its half 25 x 19 m;
 * the AI always sketches on the default size), 3 m goals, a 6 m penalty area.
 */
function futsalMarkings(area: DrillDiagramArea): ReturnType<typeof markings> {
  if (area !== 'half' && area !== 'full') return { boxes: [], lines: [] };
  const along = area === 'half' ? FUTSAL_COURT_DEFAULT.h / 2 : FUTSAL_COURT_DEFAULT.h;
  const ux = 68 / FUTSAL_COURT_DEFAULT.w;
  const uy = 100 / along;
  const goal = 1.5 * ux;
  // The 6 m penalty area as one arc round the goal (the model only needs where it is).
  const arc = (top: boolean): [number, number][] =>
    Array.from({ length: 17 }, (_, i) => {
      const a = Math.PI - (i / 16) * Math.PI;
      const y = Math.sin(a) * 6 * uy;
      return [34 + Math.cos(a) * (6 * ux + goal), top ? y : 100 - y];
    });
  const lines: [number, number, number, number][] = [[34 - goal, 0, 34 + goal, 0]];
  const curves = [arc(true)];
  if (area === 'full') {
    lines.push([0, 50, 68, 50], [34 - goal, 100, 34 + goal, 100]);
    curves.push(arc(false));
  }
  return { boxes: [], lines, curves };
}

/** The area's lines in diagram units: rectangles [x, y, w, h] and lines [x1, y1, x2, y2]. */
function markings(area: DrillDiagramArea): {
  boxes: [number, number, number, number][];
  lines: [number, number, number, number][];
  /** Thin curves as points (the eighth's quarter of the centre circle). */
  curves?: [number, number][][];
} {
  if (area === 'eighth') {
    // The eighth (r19; the sketch is always on its default piece): the lower half of the quarter's
    // picture, 34 m across x 26.25 m along; the touchline on the left, the halfway line at the bottom,
    // a quarter of the centre circle (9.15 m) round the bottom-right corner (the centre spot).
    const rx = (CENTRE_CIRCLE_R_M / EIGHTH_WIDTH_M) * 68;
    const ry = (CENTRE_CIRCLE_R_M / EIGHTH_LENGTH_M) * 100;
    const arc: [number, number][] = Array.from({ length: 13 }, (_, i) => {
      const a = (i / 12) * (Math.PI / 2);
      return [68 - Math.cos(a) * rx, 100 - Math.sin(a) * ry];
    });
    return { boxes: [], lines: [], curves: [arc] };
  }
  if (area === 'quarter') {
    // A true quarter (option A): the goal end's left half, 34 m across (x 2 units a metre) x 52.5 m
    // along. The goal and its boxes are cut in half on the right edge (the pitch's long centre line);
    // the halfway line is the bottom edge (the outline).
    const y = (m: number) => (m / 52.5) * 100;
    return {
      boxes: [
        [68 - 2 * 20.16, 0, 2 * 20.16, y(16.5)],
        [68 - 2 * 9.16, 0, 2 * 9.16, y(5.5)],
      ],
      lines: [[68 - 2 * 3.66, 0, 68, 0]],
    };
  }
  if (area !== 'half' && area !== 'full') return { boxes: [], lines: [] };
  // Metres across (68) are diagram x units; along, the area is 52.5 m (half) or 105 m (full).
  const along = area === 'half' ? 52.5 : 105;
  const y = (m: number) => (m / along) * 100;
  const pen: [number, number, number, number] = [34 - 20.16, 0, 40.32, y(16.5)];
  const goalArea: [number, number, number, number] = [34 - 9.16, 0, 18.32, y(5.5)];
  const boxes = [pen, goalArea];
  const lines: [number, number, number, number][] = [[34 - 3.66, 0, 34 + 3.66, 0]];
  if (area === 'full') {
    boxes.push([pen[0], 100 - pen[3], pen[2], pen[3]], [goalArea[0], 100 - goalArea[3], goalArea[2], goalArea[3]]);
    lines.push([0, 50, 68, 50], [34 - 3.66, 100, 34 + 3.66, 100]);
  }
  return { boxes, lines };
}

/** Paints the sketch onto a context of `w` x `h` pixels. */
export function paintSketch(
  ctx: CanvasRenderingContext2D,
  area: DrillDiagramArea,
  strokes: readonly DrillDiagramDrawing[],
  w: number,
  h: number,
  court: GameType = 'soccer',
): void {
  const px = ([x, y]: DiagramPoint): DiagramPoint => [(x / 68) * w, (y / 100) * h];
  ctx.fillStyle = SKETCH_BACKGROUND;
  ctx.fillRect(0, 0, w, h);

  const unit = Math.min(w, h) / 100;
  ctx.strokeStyle = LINE;
  ctx.lineWidth = Math.max(1.5, unit * 0.5);
  ctx.strokeRect(ctx.lineWidth / 2, ctx.lineWidth / 2, w - ctx.lineWidth, h - ctx.lineWidth);
  const { boxes, lines, curves = [] } = court === 'futsal' ? futsalMarkings(area) : markings(area);
  for (const c of curves) {
    ctx.beginPath();
    c.map(px).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
  }
  for (const [x, y, bw, bh] of boxes) {
    const [x0, y0] = px([x, y]);
    const [x1, y1] = px([x + bw, y + bh]);
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
  }
  ctx.lineWidth = Math.max(3, unit * 1.2);
  for (const [x1, y1, x2, y2] of lines) {
    ctx.beginPath();
    const a = px([x1, y1]);
    const b = px([x2, y2]);
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  }

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of strokes) {
    if (s.points.length < 2) continue;
    const pts = s.points.map(px);
    ctx.strokeStyle = SKETCH_INK[s.color] ?? SKETCH_INK.white;
    ctx.lineWidth = unit * (s.w === 2 ? 1.8 : 1.1);
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (const [, c1, c2, end] of smoothBeziers(pts)) ctx.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], end[0], end[1]);
    ctx.stroke();
  }
}

/**
 * The sketch as a data URL (the shorter of PNG and JPEG), or null without
 * strokes or without a canvas. Shrinks once when the first try is over the
 * target.
 */
export function renderSketchImage(area: DrillDiagramArea, strokes: readonly DrillDiagramDrawing[], court: GameType = 'soccer'): string | null {
  if (strokes.length === 0 || typeof document === 'undefined') return null;
  for (const maxPx of [SKETCH_IMAGE_MAX_PX, Math.round(SKETCH_IMAGE_MAX_PX * 0.67)]) {
    const { w, h } = sketchImageSize(area, maxPx, court);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    paintSketch(ctx, area, strokes, w, h, court);
    const candidates = [canvas.toDataURL('image/png'), canvas.toDataURL('image/jpeg', 0.82)].filter((u) =>
      /^data:image\/(png|jpeg);base64,/.test(u),
    );
    if (candidates.length === 0) return null;
    const best = candidates.reduce((a, b) => (b.length < a.length ? b : a));
    if (best.length <= SKETCH_IMAGE_TARGET_CHARS) return best;
    if (maxPx !== SKETCH_IMAGE_MAX_PX) return best;
  }
  return null;
}
