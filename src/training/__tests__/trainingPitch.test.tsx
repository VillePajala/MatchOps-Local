/**
 * The training pitch look, match view style (owner r6c 2026-12-11): the match
 * view's own grass (seeded: deterministic) and lines, a goal net in the line
 * style instead of the white bar, visible lines on small thumbnails. The match
 * field, the match planner and Pelikirja are untouched.
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { diagramAspect, displayTurned } from '../diagram';
import { SOCCER_FIELD_CONFIG, FUTSAL_FIELD_CONFIG, futsalCourtConfig } from '@/config/fieldConfigs';
import {
  TRAINING_GRASS_SEED,
  TRAINING_LINE_MARGIN,
  AREA_EDGE_ALPHA,
  drawQuarterPitch,
  paintTrainingPitch,
  quarterCutDash,
  trainingEdgeAlpha,
  trainingLineAlpha,
  trainingLineWidth,
  trainingNetDepth,
  trainingPitchRect,
  hasGoals,
  hasPitchLines,
  pitchEdgeLines,
  metresPerPx,
  roundMetres,
  trainingFieldConfig,
} from '../trainingPitch';

jest.mock('@/utils/fieldDrawing', () => {
  const actual = jest.requireActual('@/utils/fieldDrawing');
  return {
    ...actual,
    drawFieldBackground: jest.fn(actual.drawFieldBackground),
    drawFieldMarkings: jest.fn(actual.drawFieldMarkings),
    drawFieldBounds: jest.fn(actual.drawFieldBounds),
  };
});
jest.mock('../trainingPitch', () => {
  const actual = jest.requireActual('../trainingPitch');
  return { ...actual, paintTrainingPitch: jest.fn(actual.paintTrainingPitch) };
});

const fieldDrawing = require('@/utils/fieldDrawing') as { drawFieldBackground: jest.Mock; drawFieldMarkings: jest.Mock; drawFieldBounds: jest.Mock };
const trainingPitch = require('../trainingPitch') as { paintTrainingPitch: jest.Mock };

/** A 2D context that records the rectangles filled and the paths stroked (their points, untransformed). */
function recordingContext() {
  const fills: { style: unknown; rect: number[] }[] = [];
  const evenodd: unknown[] = [];
  const strokes: [number, number][][] = [];
  const arcs: [number, number][] = [];
  let path: [number, number][] = [];
  let pathParts: [number, number][][] = [];
  let fillStyle: unknown = '';
  const noop = () => undefined;
  const ctx = {
    get fillStyle() {
      return fillStyle;
    },
    set fillStyle(v: unknown) {
      fillStyle = v;
    },
    strokeStyle: '',
    lineWidth: 1,
    lineJoin: 'miter',
    lineCap: 'butt',
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetY: 0,
    fillRect: (...rect: number[]) => fills.push({ style: fillStyle, rect }),
    fill: (rule?: string) => {
      if (rule === 'evenodd') evenodd.push(fillStyle);
    },
    createPattern: () => null,
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    beginPath: () => {
      path = [];
      pathParts = [];
    },
    rect: noop,
    clip: noop,
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    moveTo: (x: number, y: number) => {
      path = [[x, y]];
      pathParts.push(path);
    },
    lineTo: (x: number, y: number) => path.push([x, y]),
    closePath: () => {
      if (path.length) path.push(path[0]);
    },
    stroke: () => strokes.push(...pathParts.map((p) => [...p])),
    strokeRect: noop,
    arc: (x: number, y: number) => arcs.push([x, y]),
    setLineDash: noop,
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, fills, evenodd, strokes, arcs };
}

/** A 2D context recording the quarter's drawing: rectangles, arcs, clips, transforms and each stroke's dash. */
function quarterRecorder() {
  const rects: number[][] = [];
  const arcs: { x: number; y: number; r: number; start: number; end: number }[] = [];
  const clips: number[][] = [];
  const transforms: [string, number, number][] = [];
  const matrices: number[][] = [];
  const strokes: { points: [number, number][]; dash: number[]; style: string }[] = [];
  let pending: number[][] = [];
  let parts: [number, number][][] = [];
  let path: [number, number][] = [];
  let dash: number[] = [];
  const noop = () => undefined;
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineJoin: 'miter',
    lineCap: 'butt',
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetY: 0,
    save: noop,
    restore: noop,
    fill: noop,
    fillRect: noop,
    beginPath: () => {
      pending = [];
      parts = [];
    },
    rect: (...r: number[]) => pending.push(r),
    clip: () => clips.push(...pending),
    strokeRect: (...r: number[]) => rects.push(r),
    moveTo: (x: number, y: number) => {
      path = [[x, y]];
      parts.push(path);
    },
    lineTo: (x: number, y: number) => path.push([x, y]),
    closePath: noop,
    arc: (x: number, y: number, r: number, start: number, end: number) => arcs.push({ x, y, r, start, end }),
    stroke() {
      rects.push(...pending);
      for (const p of parts) strokes.push({ points: [...p], dash: [...dash], style: String(this.strokeStyle) });
    },
    setLineDash: (d: number[]) => {
      dash = d;
    },
    translate: (x: number, y: number) => transforms.push(['translate', x, y]),
    scale: (x: number, y: number) => transforms.push(['scale', x, y]),
    rotate: noop,
    transform: (...t: number[]) => matrices.push(t),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, rects, arcs, clips, transforms, strokes, matrices };
}

describe('paintTrainingPitch', () => {
  beforeEach(() => jest.clearAllMocks());

  /** @critical the drill pictures sit on the match view's own grass and lines (owner r6c). */
  it("a half pitch: the match view's grass (fixed seed), its lines with no goal bar, and a net in the line style", () => {
    const W = 340;
    const H = 250;
    const { ctx, strokes } = recordingContext();
    paintTrainingPitch(ctx, { W, H, area: 'half', config: SOCCER_FIELD_CONFIG });
    // The grass: the match drawing over the whole board, seeded (deterministic).
    expect(fieldDrawing.drawFieldBackground).toHaveBeenCalledTimes(1);
    expect(fieldDrawing.drawFieldBackground).toHaveBeenCalledWith(ctx, W, H, SOCCER_FIELD_CONFIG, { seed: TRAINING_GRASS_SEED });
    // The lines: the match field's drawing, a half of a pitch twice as long, no white goal bar.
    expect(fieldDrawing.drawFieldMarkings).toHaveBeenCalledTimes(1);
    const [, mw, mh, cfg] = fieldDrawing.drawFieldMarkings.mock.calls[0];
    expect([mw, mh]).toEqual([W, 2 * H]);
    expect(cfg.goal.height).toBe(0);
    expect(cfg.style.grass).toBe(SOCCER_FIELD_CONFIG.style.grass);
    expect(cfg.style.lineWidth).toBe(trainingLineWidth(W));
    // The net: its bar along the goal line (y = the lines' margin), centred, 7.32 m of the 68 m wide.
    const goalW = (7.32 * (W - 2 * TRAINING_LINE_MARGIN)) / 68;
    const bar = strokes.find((s) => s.length === 2 && s[0][1] === TRAINING_LINE_MARGIN && s[1][1] === TRAINING_LINE_MARGIN);
    expect(bar).toBeDefined();
    expect(bar![0][0]).toBeCloseTo(W / 2 - goalW / 2, 5);
    expect(bar![1][0]).toBeCloseTo(W / 2 + goalW / 2, 5);
    // The net reaches behind the goal line (up, out of the pitch).
    const behind = strokes.flat().filter(([, y]) => y < TRAINING_LINE_MARGIN);
    expect(Math.min(...behind.map(([, y]) => y))).toBeCloseTo(TRAINING_LINE_MARGIN - trainingNetDepth(W), 5);
  });

  /**
   * Owner r24 (futsal): a dotted piece on one touchline (the match view's substitution zones) and the
   * touchlines of a half running past the halfway line. Drill pictures draw no substitution zones,
   * and a half's lines are clipped at the halfway line's outer edge.
   */
  it('futsal: no substitution zones on a drill picture; a half stops its lines at the halfway line', () => {
    const W = 340;
    const H = 250;
    const { ctx } = recordingContext();
    const rects: number[][] = [];
    (ctx as unknown as { rect: (...r: number[]) => void }).rect = (...r: number[]) => rects.push(r);
    paintTrainingPitch(ctx, { W, H, area: 'half', config: FUTSAL_FIELD_CONFIG });
    expect(FUTSAL_FIELD_CONFIG.substitutionZone?.enabled).toBe(true);
    const [, , , cfg] = fieldDrawing.drawFieldMarkings.mock.calls[0];
    expect(cfg.substitutionZone).toBeUndefined();
    const clip = rects[0];
    expect(clip[1] + clip[3]).toBeCloseTo(H + trainingLineWidth(W) / 2, 5);
    jest.clearAllMocks();
    paintTrainingPitch(recordingContext().ctx, { W, H: 2 * H, area: 'full', config: FUTSAL_FIELD_CONFIG });
    expect(fieldDrawing.drawFieldMarkings.mock.calls[0][3].substitutionZone).toBeUndefined();
  });

  it('a full pitch has a net at both goal lines; the grid has no lines; lines: false paints the grass only', () => {
    const { ctx, strokes } = recordingContext();
    paintTrainingPitch(ctx, { W: 340, H: 520, area: 'full', config: SOCCER_FIELD_CONFIG });
    const bars = strokes.filter((s) => s.length === 2 && s[0][1] === s[1][1] && (s[0][1] === 5 || s[0][1] === 515));
    expect(new Set(bars.map((s) => s[0][1]))).toEqual(new Set([5, 515]));
    jest.clearAllMocks();
    paintTrainingPitch(recordingContext().ctx, { W: 200, H: 200, area: 'grid', config: SOCCER_FIELD_CONFIG });
    expect(fieldDrawing.drawFieldMarkings).not.toHaveBeenCalled();
    expect(fieldDrawing.drawFieldBackground).toHaveBeenCalledTimes(1);
    jest.clearAllMocks();
    paintTrainingPitch(recordingContext().ctx, { W: 340, H: 250, area: 'half', config: SOCCER_FIELD_CONFIG, lines: false });
    expect(fieldDrawing.drawFieldMarkings).not.toHaveBeenCalled();
    jest.clearAllMocks();
    paintTrainingPitch(recordingContext().ctx, { W: 340, H: 250, area: 'half', config: SOCCER_FIELD_CONFIG, grass: false });
    expect(fieldDrawing.drawFieldBackground).not.toHaveBeenCalled();
    expect(fieldDrawing.drawFieldMarkings).toHaveBeenCalledTimes(1);
    expect(trainingPitchRect('grid', 200, 200)).toEqual({ x0: 0, y0: 0, x1: 200, y1: 200 });
    expect(trainingPitchRect('half', 340, 250)).toEqual({ x0: 5, y0: 5, x1: 335, y1: 250 });
    expect(trainingPitchRect('full', 340, 500)).toEqual({ x0: 5, y0: 5, x1: 335, y1: 495 });
  });

  /** Owner 2026-12-12: the grid square's edge was invisible on free grass (items stop at it). */
  it('the grid: a thin soft edge just inside the board, fainter than the lines, no cones', () => {
    {
      jest.clearAllMocks();
      const { ctx, strokes } = recordingContext();
      paintTrainingPitch(ctx, { W: 400, H: 400, area: 'grid', config: SOCCER_FIELD_CONFIG });
      expect(fieldDrawing.drawFieldMarkings).not.toHaveBeenCalled();
      // One closed outline, the line's width inside the edges (the whole stroke shows).
      expect(strokes).toEqual([
        [
          [1, 1],
          [399, 1],
          [399, 399],
          [1, 399],
          [1, 1],
        ],
      ]);
      expect(ctx.lineWidth).toBe(2);
      expect(ctx.strokeStyle).toBe(`rgba(255, 255, 255, ${AREA_EDGE_ALPHA.toFixed(2)})`);
    }
    // Fainter than the match lines.
    expect(AREA_EDGE_ALPHA).toBeLessThan(SOCCER_FIELD_CONFIG.style.lineOpacity ?? 0.6);
    // A small picture: at least 1 px and a bit brighter.
    const { ctx, strokes } = recordingContext();
    paintTrainingPitch(ctx, { W: 76, H: 76, area: 'grid', config: SOCCER_FIELD_CONFIG });
    expect(ctx.lineWidth).toBe(1);
    expect(strokes[0][0]).toEqual([0.5, 0.5]);
    expect(trainingEdgeAlpha(76)).toBeGreaterThan(AREA_EDGE_ALPHA);
    expect(trainingEdgeAlpha(76)).toBeLessThanOrEqual(0.6);
    // lines: false leaves it out; the pitches have no such edge (their own lines).
    const off = recordingContext();
    paintTrainingPitch(off.ctx, { W: 400, H: 400, area: 'grid', config: SOCCER_FIELD_CONFIG, lines: false });
    expect(off.strokes).toEqual([]);
  });

  /**
   * Owner 2026-12-12, option A "Oikea neljännes": a true quarter of a full pitch, its goal end at the
   * top - the match view's own markings of the whole pitch, clipped to the top-left quarter, half a
   * goal with its net on the cut edge, and a faint dashed line where the quarter was cut.
   * @critical
   */
  it('the quarter: real markings of a full pitch cut to its top-left quarter, half the goal, a dashed cut edge', () => {
    const W = 340;
    const H = Math.round(W / diagramAspect('quarter'));
    const m = TRAINING_LINE_MARGIN;
    const lw = trainingLineWidth(W);
    const cut = W - m;
    const whole = { w: 2 * W - 2 * m, h: 2 * H - 2 * m };
    const rec = quarterRecorder();
    paintTrainingPitch(rec.ctx, { W, H, area: 'quarter', config: SOCCER_FIELD_CONFIG, grass: false });
    // The whole pitch's markings (the match drawing, training line style, no goal bar): its long
    // centre line on the right lines' edge, its halfway line on the bottom one.
    expect(fieldDrawing.drawFieldMarkings).toHaveBeenCalledTimes(1);
    const [, mw, mh, cfg] = fieldDrawing.drawFieldMarkings.mock.calls[0];
    expect([mw, mh]).toEqual([whole.w, whole.h]);
    expect(cfg.goal.height).toBe(0);
    expect(cfg.style.lineWidth).toBe(lw);
    expect(mw / 2).toBe(cut);
    expect(mh / 2).toBe(H - m);
    // ... cut to this quarter: nothing past the cut edge or below the halfway line's stroke.
    expect(rec.clips).toEqual([[0, 0, cut, H - m + lw / 2]]);
    const c = SOCCER_FIELD_CONFIG;
    // Half the penalty area and half the goal area, at the top, ending on the cut edge.
    const pen = rec.rects.find((r) => r[1] === m && Math.abs(r[3] - whole.h * c.penaltyArea.height) < 1e-6);
    expect(pen).toBeDefined();
    expect(pen![0]).toBeCloseTo(cut - (whole.w * c.penaltyArea.width) / 2, 6);
    expect(pen![0] + pen![2]).toBeGreaterThan(cut);
    const goalArea = rec.rects.find((r) => r[1] === m && Math.abs(r[3] - whole.h * c.goalArea.height) < 1e-6);
    expect(goalArea![0]).toBeCloseTo(cut - (whole.w * c.goalArea.width) / 2, 6);
    // The corner arc at the top-left corner; a quarter of the centre circle at the bottom-right inner corner.
    expect(rec.arcs).toContainEqual(expect.objectContaining({ x: m, y: m, start: 0, end: Math.PI / 2 }));
    expect(rec.arcs).toContainEqual(expect.objectContaining({ x: cut, y: H - m, r: Math.min(whole.w, whole.h) * c.centerCircle.radius }));
    // The penalty spot on the cut edge, 11 m out; half the penalty arc centred on the cut edge.
    expect(rec.arcs).toContainEqual(expect.objectContaining({ x: cut, y: m + whole.h * c.penaltySpotDistance }));
    expect(rec.arcs).toContainEqual(expect.objectContaining({ x: cut, y: m + whole.h * c.penaltyArea.height, start: 0, end: Math.PI }));
    // Half the goal: its bar on the goal line centred on the cut edge (7.32 m of the 68 m), the net behind it.
    const goalW = (7.32 * (whole.w - 2 * m)) / 68;
    const bar = rec.strokes.find((s) => s.points.length === 2 && s.points[0][1] === m && s.points[1][1] === m && s.points[0][0] < cut && s.points[1][0] > cut);
    expect(bar!.points[0][0]).toBeCloseTo(cut - goalW / 2, 6);
    expect(bar!.points[1][0]).toBeCloseTo(cut + goalW / 2, 6);
    const behind = rec.strokes.flatMap((s) => s.points).filter(([, y]) => y < m);
    // The net as deep on the screen as a full pitch's on a board this wide (owner 2026-12-12: not doubled).
    expect(Math.min(...behind.map(([, y]) => y))).toBeCloseTo(m - trainingNetDepth(W), 6);
    const full = quarterRecorder();
    paintTrainingPitch(full.ctx, { W, H: 2 * H, area: 'full', config: SOCCER_FIELD_CONFIG, grass: false });
    const fullBehind = full.strokes.flatMap((s) => s.points).filter(([, y]) => y < m);
    expect(Math.min(...behind.map(([, y]) => y))).toBeCloseTo(Math.min(...fullBehind.map(([, y]) => y)), 6);
    // The cut edge: one faint dashed line just inside the right edge, top to bottom lines.
    const dashed = rec.strokes.filter((s) => s.dash.length > 0);
    expect(dashed.map((s) => s.points)).toEqual([
      [
        [cut - lw / 2, m],
        [cut - lw / 2, H - m],
      ],
    ]);
    expect(dashed[0].dash).toEqual(quarterCutDash(W));
    expect(dashed[0].style).toBe(`rgba(255, 255, 255, ${trainingEdgeAlpha(W).toFixed(2)})`);
    // The halfway line at the bottom is a real (solid) marking, not a cut.
    expect(rec.strokes.some((s) => s.dash.length === 0 && s.points.some(([x, y]) => x === m && y === H - m))).toBe(true);
    // Upright, never turned on the screen; the lines' rectangle (where items stop) is unchanged.
    expect(trainingPitchRect('quarter', W, H)).toEqual({ x0: m, y0: m, x1: W - m, y1: H - m });
    expect(diagramAspect('quarter')).toBeCloseTo(34 / 52.5);
    expect(displayTurned('quarter')).toBe(false);
  });

  /**
   * Owner r19 (2026-12-14): the eighth is drawn as HALF OF THE QUARTER'S OWN PICTURE, in the quarter's
   * orientation - landscape, 34 m across x 26.25 m along: the halfway-line eighth (the default piece)
   * is the quarter's lower half (touchline left, halfway line at the bottom, the centre circle's quarter
   * bottom-right), the goal-end eighth its upper half (goal line at the top, half the goal and its net).
   */
  it('the halfway-line eighth (default piece): the quarter picture moved up by its own length and clipped below the cut across', () => {
    const W = 340;
    const H = Math.round(W / diagramAspect('eighth'));
    const m = TRAINING_LINE_MARGIN;
    const lw = trainingLineWidth(W);
    const QH = 2 * H - 2 * m;
    const rec = quarterRecorder();
    paintTrainingPitch(rec.ctx, { W, H, area: 'eighth', config: SOCCER_FIELD_CONFIG, grass: false });
    // The whole pitch's markings at the quarter's scale for a quarter twice this eighth's length.
    expect(fieldDrawing.drawFieldMarkings).toHaveBeenCalledTimes(1);
    const [, mw, mh, cfg] = fieldDrawing.drawFieldMarkings.mock.calls[0];
    expect(mw).toBeCloseTo(2 * W - 2 * m, 6);
    expect(mh).toBeCloseTo(2 * QH - 2 * m, 6);
    expect(cfg.goal.height).toBe(0);
    // Moved up by the eighth's length (H - 2m): the quarter's halfway line (QH - m) lands on H - m.
    expect(rec.transforms).toEqual([['translate', 0, -(H - 2 * m)]]);
    expect(QH - m - (H - 2 * m)).toBeCloseTo(H - m, 6);
    // Nothing above the cut across the quarter (its top), then the quarter's own clip.
    expect(rec.clips[0]).toEqual([0, m + lw / 2, W, H - m - lw / 2]);
    // The cuts, dashed: the long centre line down the right (the quarter's) and across the top.
    const dashed = rec.strokes.filter((st) => st.dash.length > 0).map((st) => st.points);
    expect(dashed).toContainEqual([
      [m, m + lw / 2],
      [W - m, m + lw / 2],
    ]);
    expect(dashed).toContainEqual([
      [W - m - lw / 2, m],
      [W - m - lw / 2, QH - m],
    ]);
    // No goal: no net, no goal run-off.
    expect(hasGoals('eighth', null)).toBe(false);
    expect(hasGoals('eighth', 2)).toBe(false);
    expect(hasPitchLines('eighth')).toBe(true);
    expect(trainingPitchRect('eighth', W, H)).toEqual({ x0: m, y0: m, x1: W - m, y1: H - m });
    expect(diagramAspect('eighth')).toBeCloseTo(34 / 26.25);
    // Stored landscape, shown turned like the half pitch (owner r21): every piece, its goal end on the right.
    expect(displayTurned('eighth')).toBe(true);
    for (let part = 0; part < 8; part++) expect(displayTurned({ area: 'eighth', areaPart: part })).toBe(true);
  });

  it('the goal-end eighth: the quarter picture\'s upper half, its half goal and net at the cut; the cut across at the bottom', () => {
    const W = 340;
    const H = Math.round(W / diagramAspect('eighth'));
    const m = TRAINING_LINE_MARGIN;
    const lw = trainingLineWidth(W);
    const rec = quarterRecorder();
    paintTrainingPitch(rec.ctx, { W, H, area: 'eighth', part: 0, config: SOCCER_FIELD_CONFIG, grass: false, fill: { x: -10, y: -10, w: W + 20, h: H + 20 } });
    expect(rec.transforms).toEqual([['translate', 0, 0]]);
    // The run-off above the goal line shows (its net); nothing below the cut across.
    expect(rec.clips[0]).toEqual([-10, -10, W + 20, H - m - lw / 2 + 10]);
    // Half the goal on the long centre line, its bar on the goal line.
    const whole = 2 * W - 2 * m;
    const gw = (7.32 * (whole - 2 * m)) / 68;
    expect(rec.strokes.map((st) => st.points)).toContainEqual([
      [W - m - gw / 2, m],
      [W - m + gw / 2, m],
    ]);
    expect(rec.strokes.filter((st) => st.dash.length > 0).map((st) => st.points)).toContainEqual([
      [m, H - m - lw / 2],
      [W - m, H - m - lw / 2],
    ]);
    expect(hasGoals('eighth', 0)).toBe(true);
    expect(hasGoals('eighth', 7)).toBe(true);
  });

  it('every piece: the quarters and the eighths mirror on the far side of the long centre line, turned round in the far half', () => {
    const mirrored = (area: 'quarter' | 'eighth', part: number) => {
      const W = 200;
      const H = Math.round(W / diagramAspect(area));
      const rec = quarterRecorder();
      paintTrainingPitch(rec.ctx, { W, H, area, part, config: SOCCER_FIELD_CONFIG, grass: false });
      return rec.transforms.some(([k, x]) => k === 'scale' && x === -1);
    };
    // Quarters: top-left, top-right, bottom-left (turned round: touchline right), bottom-right.
    expect([0, 1, 2, 3].map((p) => mirrored('quarter', p))).toEqual([false, true, true, false]);
    // Eighths: rows of two from the top goal line; the bottom half turned round.
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((p) => mirrored('eighth', p))).toEqual([false, true, false, true, true, false, true, false]);
  });

  it('the eighth takes every lines style: Vain rajat draws the touchline and the halfway line; the cut edges stay', () => {
    const W = 300;
    const H = Math.round(W / diagramAspect('eighth'));
    const rec = quarterRecorder();
    paintTrainingPitch(rec.ctx, { W, H, area: 'eighth', config: SOCCER_FIELD_CONFIG, grass: false, linesStyle: 'bounds' });
    expect(fieldDrawing.drawFieldBounds).toHaveBeenCalledTimes(1);
    expect(fieldDrawing.drawFieldMarkings).not.toHaveBeenCalled();
    // The quarter's cut down the side and the cut across.
    expect(rec.strokes.filter((st) => st.dash.length > 0)).toHaveLength(2);
    const faint = quarterRecorder();
    paintTrainingPitch(faint.ctx, { W, H, area: 'eighth', config: SOCCER_FIELD_CONFIG, grass: false, linesStyle: 'faint' });
    expect(fieldDrawing.drawFieldMarkings.mock.calls[0][3].style.lineOpacity).toBeCloseTo(trainingLineAlpha(W, SOCCER_FIELD_CONFIG, 'faint'), 6);
    expect(faint.strokes.filter((st) => st.dash.length > 0).every((st) => st.style === `rgba(255, 255, 255, ${trainingEdgeAlpha(W, 'faint').toFixed(2)})`)).toBe(true);
  });

  /** The quarter's mirror (owner r19: the drawing's piece, areaPart), off by default. */
  it('the quarter drawing takes a mirror flag, false by default (the left-hand quarter)', () => {
    const W = 200;
    const H = Math.round(W / diagramAspect('quarter'));
    const plain = quarterRecorder();
    drawQuarterPitch(plain.ctx, W, H, SOCCER_FIELD_CONFIG);
    expect(plain.transforms).toEqual([]);
    const explicit = quarterRecorder();
    drawQuarterPitch(explicit.ctx, W, H, SOCCER_FIELD_CONFIG, { mirror: false });
    expect(explicit.strokes).toEqual(plain.strokes);
    expect(explicit.arcs).toEqual(plain.arcs);
    const mirrored = quarterRecorder();
    drawQuarterPitch(mirrored.ctx, W, H, SOCCER_FIELD_CONFIG, { mirror: true });
    // The same drawing in a plane flipped about the board's width (touchline right, goal half top-left).
    expect(mirrored.transforms).toEqual([
      ['translate', W, 0],
      ['scale', -1, 1],
    ]);
    expect(mirrored.strokes).toEqual(plain.strokes);
    // paintTrainingPitch draws the default piece (the left-hand quarter) without a stored one.
    const painted = quarterRecorder();
    paintTrainingPitch(painted.ctx, { W, H, area: 'quarter', config: SOCCER_FIELD_CONFIG, grass: false });
    expect(painted.transforms.filter(([k]) => k === 'scale')).toEqual([]);
  });

  it('a turned picture paints its grass upright on the screen (the wider part across); a futsal court keeps its floor', () => {
    const { ctx } = recordingContext();
    paintTrainingPitch(ctx, { W: 340, H: 250, area: 'half', config: SOCCER_FIELD_CONFIG, turn: 90, fill: { x: -10, y: -10, w: 360, h: 270 } });
    // Turned: the screen box is the board's height across and its width down.
    expect(fieldDrawing.drawFieldBackground).toHaveBeenCalledWith(ctx, 270, 360, SOCCER_FIELD_CONFIG, { seed: TRAINING_GRASS_SEED });
    jest.clearAllMocks();
    paintTrainingPitch(ctx, { W: 200, H: 400, area: 'full', config: FUTSAL_FIELD_CONFIG });
    expect(fieldDrawing.drawFieldBackground).toHaveBeenCalledWith(ctx, 200, 400, FUTSAL_FIELD_CONFIG, { seed: TRAINING_GRASS_SEED });
    expect(fieldDrawing.drawFieldMarkings.mock.calls[0][3].gameType).toBe('futsal');
  });

  /** @critical a 76 px picker thumbnail keeps its lines: a minimum width, brighter white. */
  it('small pictures keep visible lines: at least 1 px and brighter; large boards use the match view lines', () => {
    const base = SOCCER_FIELD_CONFIG.style.lineOpacity ?? 0.6;
    expect(trainingLineWidth(500)).toBe(2);
    expect(trainingLineAlpha(500, SOCCER_FIELD_CONFIG)).toBe(base);
    // The 76 px thumbnail: its board is ~80 px wide.
    expect(trainingLineWidth(80)).toBeGreaterThanOrEqual(1);
    expect(trainingLineAlpha(80, SOCCER_FIELD_CONFIG)).toBeGreaterThanOrEqual(0.85);
    // Brighter the smaller, never dimmer than the match lines.
    expect(trainingLineAlpha(160, SOCCER_FIELD_CONFIG)).toBeGreaterThan(base);
    expect(trainingLineAlpha(160, SOCCER_FIELD_CONFIG)).toBeLessThan(trainingLineAlpha(80, SOCCER_FIELD_CONFIG));
    const { ctx } = recordingContext();
    paintTrainingPitch(ctx, { W: 80, H: 62, area: 'half', config: SOCCER_FIELD_CONFIG });
    const cfg = fieldDrawing.drawFieldMarkings.mock.calls.at(-1)[3];
    expect(cfg.style.lineWidth).toBeGreaterThanOrEqual(1);
    expect(cfg.style.lineColor).toBe(`rgba(255, 255, 255, ${trainingLineAlpha(80, SOCCER_FIELD_CONFIG).toFixed(2)})`);
    expect(trainingNetDepth(690)).toBeCloseTo(20, 5);
  });
});

/**
 * @critical deterministic grass: a seeded paint gives the same texture every time from cached tiles;
 * the match view (no seed) keeps its random noise exactly as before.
 */
describe('the seeded grass (fieldDrawing drawFieldBackground options.seed)', () => {
  function noiseContext() {
    const images: Uint8ClampedArray[] = [];
    const ctx = new Proxy(
      {
        createImageData: (w: number, h: number) => {
          const data = new Uint8ClampedArray(w * h * 4);
          images.push(data);
          return { data };
        },
        putImageData: () => undefined,
        createPattern: () => ({}),
        createLinearGradient: () => ({ addColorStop: () => undefined }),
        createRadialGradient: () => ({ addColorStop: () => undefined }),
      } as Record<string, unknown>,
      {
        get: (target, key) => (key in target ? target[key as string] : typeof key === 'string' && /^[a-z]/.test(key) ? () => undefined : undefined),
        set: (target, key, value) => {
          target[key as string] = value;
          return true;
        },
      },
    );
    return { ctx, images };
  }

  it('the same seed paints the same texture, its tiles made once; no seed stays random', () => {
    const actual = jest.requireActual('@/utils/fieldDrawing') as typeof import('@/utils/fieldDrawing');
    const { ctx, images } = noiseContext();
    // Swapped by hand (jest-canvas-mock's getContext is itself a mock: a spy's restore would empty it).
    const proto = HTMLCanvasElement.prototype as unknown as { getContext: unknown };
    const original = proto.getContext;
    proto.getContext = () => ctx;
    const random = jest.spyOn(Math, 'random');
    try {
      actual.drawFieldBackground(ctx as never, 300, 400, SOCCER_FIELD_CONFIG, { seed: 4242 });
      const made = images.length;
      expect(made).toBeGreaterThan(0);
      expect(random).not.toHaveBeenCalled();
      const first = images.map((d) => Array.from(d.slice(0, 64)));
      // Painted again: the cached tiles, no new noise.
      actual.drawFieldBackground(ctx as never, 300, 400, SOCCER_FIELD_CONFIG, { seed: 4242 });
      expect(images.length).toBe(made);
      expect(random).not.toHaveBeenCalled();
      // Another seed: other tiles with other noise.
      actual.drawFieldBackground(ctx as never, 300, 400, SOCCER_FIELD_CONFIG, { seed: 4243 });
      expect(images.length).toBe(2 * made);
      expect(images.slice(made).map((d) => Array.from(d.slice(0, 64)))).not.toEqual(first);
      const seeded = images.length;
      // The match view: no seed, random noise per paint (unchanged).
      actual.drawFieldBackground(ctx as never, 300, 400, SOCCER_FIELD_CONFIG);
      expect(random).toHaveBeenCalled();
      expect(images.length).toBeGreaterThan(seeded);
    } finally {
      proto.getContext = original;
      random.mockRestore();
    }
  });

  it('the match field and the planner still call the grass with no seed (their look is unchanged)', () => {
    for (const file of ['src/components/SoccerField.tsx', 'src/components/PlanFieldBackdrop.tsx']) {
      const source = fs.readFileSync(path.join(process.cwd(), file), 'utf8');
      expect(source).not.toMatch(/seed/);
    }
  });
});

/**
 * @critical the training look is opt-in: only the drill pictures use it; the match field,
 * the planner and Pelikirja paint their grass as before.
 */
describe('the training look only on training renders', () => {
  beforeEach(() => jest.clearAllMocks());

  it('a drill picture paints the training pitch, not the match grass', async () => {
    const { default: DrillDiagramBoard } = await import('../DrillDiagramBoard');
    render(<DrillDiagramBoard diagram={{ version: 1, area: 'half', players: [], arrows: [], objects: [], zones: [] } as never} width={300} still />);
    expect(trainingPitch.paintTrainingPitch).toHaveBeenCalled();
    expect(trainingPitch.paintTrainingPitch.mock.calls[0][1]).toMatchObject({ W: 300, area: 'half' });
    // The match view's grass, always with the training seed (deterministic pictures).
    for (const call of fieldDrawing.drawFieldBackground.mock.calls) expect(call[4]).toEqual({ seed: TRAINING_GRASS_SEED });
  });

  /**
   * Owner 2026-12-11: a picture with rounded corners cut the goal's net and the keeper on the goal
   * line. With `runoff` the board keeps a run-off frame inside the same width: the grass, the run-off
   * and the net run on into it and the items may reach into it.
   * @critical
   */
  it('DisplayBoard runoff: the same width, a run-off frame round the board, the net and edge items never cut', async () => {
    const { DisplayBoard, displayBleed } = await import('../DrillDiagramBoard');
    const diagram = {
      version: 1,
      area: 'half',
      players: [{ id: 'gk', x: 34, y: 0, side: 'B', gk: true }],
      arrows: [],
      objects: [],
      zones: [],
    } as never;
    for (const boxWidth of [380, 328, 180]) {
      jest.clearAllMocks();
      const { container, unmount } = render(<DisplayBoard diagram={diagram} boxWidth={boxWidth} still runoff />);
      const outer = container.querySelector('[data-testid="display-board"]') as HTMLElement;
      const board = container.querySelector('[data-testid="drill-diagram-thumb"]') as HTMLElement;
      const b = Number(board.getAttribute('data-bleed'));
      expect(b).toBe(displayBleed(diagram, boxWidth, true));
      expect(b).toBeGreaterThan(0);
      // The picture keeps its width (one rounding pixel); the board is drawn inside the frame.
      expect(Math.abs(parseFloat(outer.style.width) - boxWidth)).toBeLessThanOrEqual(1);
      const svg = board.querySelector('svg') as SVGElement;
      expect(svg.style.left).toBe(`${b}px`);
      expect(svg.style.overflow).toBe('visible');
      // The frame holds the net behind the goal line and a disc on the line.
      const W = parseFloat(svg.getAttribute('width')!);
      expect(b).toBeGreaterThanOrEqual(Math.min(Math.round(boxWidth * 0.08), trainingNetDepth(W) - 5));
      // The grass is painted over the whole frame, in the board's own plane.
      const call = trainingPitch.paintTrainingPitch.mock.calls[0][1];
      expect(call).toMatchObject({ W, area: 'half', fill: { x: -b, y: -b } });
      unmount();
    }
  });

  /** An old quarter diagram (stored before option A) opens as it was, on the new markings; nothing is rewritten. */
  it('an old quarter diagram renders upright with the new quarter markings and room for the net of its half goal', async () => {
    const { DisplayBoard, displayBleed } = await import('../DrillDiagramBoard');
    const diagram = {
      area: 'quarter',
      players: [
        { id: 'p1', x: 20, y: 30, side: 'A' },
        { id: 'p2', x: 50, y: 70, side: 'B' },
      ],
      arrows: [],
      objects: [],
      zones: [],
    } as never;
    const stored = JSON.stringify(diagram);
    const { container } = render(<DisplayBoard diagram={diagram} boxWidth={300} still runoff />);
    // Upright: drawn as stored, never in the turned wrapper.
    expect(container.querySelector('[data-turned]')).toBeNull();
    const board = container.querySelector('[data-testid="drill-diagram-thumb"]') as HTMLElement;
    const b = Number(board.getAttribute('data-bleed'));
    expect(b).toBe(displayBleed(diagram, 300, true));
    expect(screen.getAllByTestId('diagram-player')).toHaveLength(2);
    const call = trainingPitch.paintTrainingPitch.mock.calls[0][1];
    expect(call).toMatchObject({ area: 'quarter' });
    // The new markings: the whole pitch's drawing at twice the board (cut to its quarter).
    const [, mw] = fieldDrawing.drawFieldMarkings.mock.calls.at(-1);
    expect(mw).toBe(2 * call.W - 2 * TRAINING_LINE_MARGIN);
    // The run-off frame keeps the half goal's net (as deep as the other pitches' nets).
    expect(b).toBeGreaterThanOrEqual(Math.min(Math.round(300 * 0.08), Math.ceil(trainingNetDepth(call.W) - TRAINING_LINE_MARGIN)));
    expect(JSON.stringify(diagram)).toBe(stored);
  });

  /**
   * A goal on a line (owner 2026-12-12): its posts on the drawn line, its net out of the pitch, the
   * net and the selection outline whole - never cut at the picture's edge, at the normal and larger sizes.
   * @critical
   */
  it('a goal on a line: posts on the line, the net outside, drawn whole inside the outer frame (cards, share, editor)', async () => {
    const { default: DrillDiagramBoard, DisplayBoard, boardDiscRadius } = await import('../DrillDiagramBoard');
    const { GOAL_SHAPE_R, GOAL_SELECTION_PAD_R } = await import('../diagram');
    const base = { version: 1, players: [], arrows: [], zones: [] };
    const cases = [
      { area: 'quarter', objects: [{ type: 'goal', x: 34, y: 0 }], edge: 'top' },
      { area: 'quarter', objects: [{ type: 'goal', x: 68, y: 50, rot: 90, scale: 1.6 }], itemScale: 1.5, edge: 'right' },
      { area: 'grid', objects: [{ type: 'goal_small', x: 0, y: 40, rot: 270 }], edge: 'left' },
      { area: 'full', objects: [{ type: 'goal', x: 34, y: 100, rot: 180 }], edge: 'bottom' },
    ];
    for (const c of cases) {
      const diagram = { ...base, ...c } as never as import('../types').DrillDiagram;
      const o = diagram.objects[0] as { type: 'goal' | 'goal_small'; scale?: number };
      const os = (diagram.itemScale ?? 1) * (o.scale ?? 1);
      for (const boxWidth of [340, 180]) {
        for (const runoff of [true, false]) {
          const { container, unmount } = render(<DisplayBoard diagram={diagram} boxWidth={boxWidth} still runoff={runoff} />);
          const board = container.querySelector('[data-testid="drill-diagram-thumb"]') as HTMLElement;
          const b = Number(board.getAttribute('data-bleed') ?? 0);
          const svg = board.querySelector('svg') as SVGElement;
          const W = parseFloat(svg.getAttribute('width')!);
          const H = parseFloat(svg.getAttribute('height')!);
          const g = screen.getByTestId('diagram-object');
          expect(g).toHaveAttribute('data-goal-line', c.edge);
          // The posts on the drawn line (5 px in from the board's edge; the grid's square edge is the board's).
          const m = c.area === 'grid' ? 0 : TRAINING_LINE_MARGIN;
          const at = { top: [null, m], bottom: [null, H - m], left: [m, null], right: [W - m, null] }[c.edge]!;
          const [tx, ty] = g.getAttribute('transform')!.match(/^translate\(([-\d.]+) ([-\d.]+)\)/)!.slice(1).map(Number);
          if (at[0] !== null) expect(tx).toBeCloseTo(at[0], 0);
          if (at[1] !== null) expect(ty).toBeCloseTo(at[1], 0);
          // The net reaches its depth past the line; it stays inside the frame (the board plus b all round).
          const depth = GOAL_SHAPE_R[o.type].depth * boardDiscRadius(W, true, c.area as never) * os;
          const reach = depth - m;
          expect(reach).toBeLessThanOrEqual(b + 0.5);
          expect(b).toBeGreaterThan(0);
          expect(svg.style.overflow).toBe('visible');
          unmount();
        }
      }
    }
    // The editor's board lets the net (and the selection outline) reach into its grass band.
    const diagram = { ...base, area: 'quarter', objects: [{ type: 'goal', x: 34, y: 0 }] } as never;
    const { container } = render(<DrillDiagramBoard diagram={diagram} width={377} selected={[{ list: 'objects', index: 0 }]} spill />);
    const svg = container.querySelector('svg') as SVGElement;
    expect(svg.style.overflow).toBe('visible');
    const sel = screen.getByTestId('diagram-selected');
    // The tight outline round the goal (a ring would reach much further into the top bar). r25: no pad
    // past the net's back (local -y), so its top is never cut off under the editor's top bar; the
    // posts' side keeps its pad.
    const r = boardDiscRadius(377, false, 'quarter');
    const sw = Math.max(2, r * 0.12);
    const depth = GOAL_SHAPE_R.goal.depth * r;
    expect(Number(sel.getAttribute('y'))).toBeCloseTo(-depth / 2 + sw / 2, 1);
    expect(Number(sel.getAttribute('y')) + Number(sel.getAttribute('height'))).toBeCloseTo(depth / 2 + GOAL_SELECTION_PAD_R * r, 1);
  });

  it("Pelikirja's grass (GrassCanvas with no painter) is the match grass, unchanged", async () => {
    const { GrassCanvas } = await import('@/playbook/PlaybookPitch');
    render(<GrassCanvas width={200} height={300} />);
    expect(fieldDrawing.drawFieldBackground).toHaveBeenCalledWith(expect.anything(), 200, 300, SOCCER_FIELD_CONFIG);
    expect(fieldDrawing.drawFieldMarkings).toHaveBeenCalledWith(expect.anything(), 200, 300, SOCCER_FIELD_CONFIG);
    expect(trainingPitch.paintTrainingPitch).not.toHaveBeenCalled();
  });

  it('the match field and the match planner do not use the training look', () => {
    for (const file of ['src/components/SoccerField.tsx', 'src/components/PlanFieldBackdrop.tsx', 'src/playbook/PlaybookPitch.tsx']) {
      const source = fs.readFileSync(path.join(process.cwd(), file), 'utf8');
      expect(source).not.toMatch(/from ['"][^'"]*trainingPitch['"]/);
      expect(source).not.toMatch(/paintTrainingPitch|painter=/);
    }
  });
  /** The share picture keeps the same run-off frame: its net and the keeper on the goal line whole. @critical */
  it('the share picture: a run-off frame round the board, the grass painted over it', async () => {
    const { drawDiagram } = await import('../sharePractice');
    const { displayBleed, boardHeight } = await import('../DrillDiagramBoard');
    const gradient = () => ({ addColorStop: () => undefined });
    const ctx = new Proxy({ createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), getTransform: () => ({ a: 1 }), createLinearGradient: gradient, createRadialGradient: gradient } as Record<string, unknown>, {
      get: (target, key) => (key in target ? target[key as string] : typeof key === 'string' && /^[a-z]/.test(key) ? () => undefined : undefined),
      set: (target, key, value) => {
        target[key as string] = value;
        return true;
      },
    });
    // Swapped by hand (jest-canvas-mock's getContext is itself a mock: a spy's restore would empty it).
    const proto = HTMLCanvasElement.prototype as unknown as { getContext: unknown };
    const original = proto.getContext;
    proto.getContext = () => ctx;
    try {
      const diagram = { version: 1, area: 'half', players: [{ id: 'gk', x: 34, y: 0, side: 'B' }], arrows: [], objects: [], zones: [] } as never;
      const H = boardHeight(diagram, 400);
      const b = displayBleed(diagram, H, true);
      expect(b).toBeGreaterThan(0);
      const out = drawDiagram(diagram, 1000);
      // Turned: the picture is the board's height across and its width down, plus the frame all round.
      expect(out?.aspect).toBeCloseTo((H + 2 * b) / (400 + 2 * b), 5);
      expect(trainingPitch.paintTrainingPitch.mock.calls.at(-1)[1]).toMatchObject({ W: 400, H, turn: 90, fill: { x: -b, y: -b, w: 400 + 2 * b, h: H + 2 * b } });
    } finally {
      proto.getContext = original;
    }
  });
});

/**
 * "Kentän viivat" (owner-approved r10, 2026-12-13): Kaikki / Vain rajat / Himmeät, drawn by the one
 * pitch painter everywhere.
 */
describe('the pitch lines style', () => {
  /** A real (mocked) 2D context that remembers every stroke colour set. */
  const strokeLog = () => {
    const ctx = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
    const seen: string[] = [];
    let current = '';
    Object.defineProperty(ctx, 'strokeStyle', {
      get: () => current,
      set: (v: string) => {
        current = v;
        seen.push(String(v));
      },
      configurable: true,
    });
    return { ctx, seen };
  };
  const alphas = (seen: string[]) => seen.map((c) => /rgba\(255, ?255, ?255, ?([0-9.]+)\)/.exec(c)?.[1]).filter(Boolean).map(Number);
  beforeEach(() => {
    fieldDrawing.drawFieldMarkings.mockClear();
    fieldDrawing.drawFieldBounds.mockClear();
  });

  it('Vain rajat draws only the boundary and the halfway line on every pitch; the nets stay; Kaikki and Himmeät every marking', () => {
    for (const area of ['full', 'half', 'quarter'] as const) {
      fieldDrawing.drawFieldMarkings.mockClear();
      fieldDrawing.drawFieldBounds.mockClear();
      const { ctx, seen } = strokeLog();
      paintTrainingPitch(ctx, { W: 340, H: 400, area, config: SOCCER_FIELD_CONFIG, grass: false, linesStyle: 'bounds' });
      expect([area, fieldDrawing.drawFieldBounds.mock.calls.length, fieldDrawing.drawFieldMarkings.mock.calls.length]).toEqual([area, 1, 0]);
      // The net's frame and bar (0.75 / 0.95) are drawn as on Kaikki.
      expect(alphas(seen)).toEqual(expect.arrayContaining([0.75, 0.95]));
      for (const style of ['all', 'faint'] as const) {
        fieldDrawing.drawFieldMarkings.mockClear();
        fieldDrawing.drawFieldBounds.mockClear();
        paintTrainingPitch(strokeLog().ctx, { W: 340, H: 400, area, config: SOCCER_FIELD_CONFIG, grass: false, linesStyle: style });
        expect([area, style, fieldDrawing.drawFieldBounds.mock.calls.length, fieldDrawing.drawFieldMarkings.mock.calls.length]).toEqual([area, style, 0, 1]);
      }
    }
    // The bounds themselves: the boundary rectangle and the halfway line, no circle, arcs or spots.
    const ctx = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
    const arc = jest.spyOn(ctx, 'arc');
    const rect = jest.spyOn(ctx, 'strokeRect');
    const line = jest.spyOn(ctx, 'lineTo');
    jest.requireActual<typeof import('@/utils/fieldDrawing')>('@/utils/fieldDrawing').drawFieldBounds(ctx, 340, 520, SOCCER_FIELD_CONFIG);
    expect(arc).not.toHaveBeenCalled();
    expect(rect).toHaveBeenCalledWith(5, 5, 330, 510);
    expect(line).toHaveBeenCalledWith(335, 260);
  });

  it('Himmeät: the lines at 0.27 (up to 0.50 on small pictures, never more), a light shadow, faded nets, a fainter cut edge', () => {
    expect(trainingLineAlpha(340, SOCCER_FIELD_CONFIG, 'faint')).toBeCloseTo(0.27, 5);
    expect(trainingLineAlpha(76, SOCCER_FIELD_CONFIG, 'faint')).toBeLessThanOrEqual(0.5);
    expect(trainingLineAlpha(60, SOCCER_FIELD_CONFIG, 'faint')).toBeCloseTo(0.5, 5);
    expect(trainingLineAlpha(150, SOCCER_FIELD_CONFIG, 'faint')).toBeGreaterThan(0.27);
    // Kaikki keeps its own (brighter) small-picture rule.
    expect(trainingLineAlpha(60, SOCCER_FIELD_CONFIG, 'all')).toBeCloseTo(0.92, 5);
    expect(trainingEdgeAlpha(340, 'faint')).toBeCloseTo(0.22, 5);
    expect(trainingEdgeAlpha(60, 'faint')).toBeCloseTo(0.4, 5);
    const { ctx, seen } = strokeLog();
    fieldDrawing.drawFieldMarkings.mockClear();
    paintTrainingPitch(ctx, { W: 340, H: 400, area: 'quarter', config: SOCCER_FIELD_CONFIG, grass: false, linesStyle: 'faint' });
    const cfg = fieldDrawing.drawFieldMarkings.mock.calls[0][3] as typeof SOCCER_FIELD_CONFIG;
    expect(cfg.style.lineColor).toBe('rgba(255, 255, 255, 0.27)');
    expect(cfg.style.lineShadow).toEqual({ color: 'rgba(0, 0, 0, 0.12)', blur: 1, offsetY: 0.5 });
    const a = alphas(seen);
    expect(a).toEqual(expect.arrayContaining([0.14, 0.36, 0.48, 0.22]));
    expect(a).not.toContain(0.95);
    expect(a).not.toContain(0.75);
  });

  it('the Ruutu square is the same in every style (its 0.38 edge)', () => {
    const runs = (['all', 'bounds', 'faint'] as const).map((style) => {
      const { ctx, seen } = strokeLog();
      fieldDrawing.drawFieldMarkings.mockClear();
      fieldDrawing.drawFieldBounds.mockClear();
      paintTrainingPitch(ctx, { W: 340, H: 340, area: 'grid', config: SOCCER_FIELD_CONFIG, grass: false, linesStyle: style });
      expect(fieldDrawing.drawFieldMarkings).not.toHaveBeenCalled();
      expect(fieldDrawing.drawFieldBounds).not.toHaveBeenCalled();
      return seen;
    });
    expect(runs[0]).toEqual([`rgba(255, 255, 255, ${AREA_EDGE_ALPHA.toFixed(2)})`]);
    expect(runs[1]).toEqual(runs[0]);
    expect(runs[2]).toEqual(runs[0]);
  });

  it('the board (every view: cards, read view, editor, share picture) draws with the drill\'s style', async () => {
    trainingPitch.paintTrainingPitch.mockClear();
    const { default: DrillDiagramBoard } = await import('../DrillDiagramBoard');
    render(<DrillDiagramBoard diagram={{ v: 2, area: 'quarter', players: [], objects: [], arrows: [], zones: [], texts: [], lines: 'faint' }} width={200} still />);
    expect(trainingPitch.paintTrainingPitch.mock.calls.at(-1)?.[1]).toMatchObject({ linesStyle: 'faint' });
  });
});

describe('owner r11: drawn sizes and corners', () => {
  it('a text draws at its own size; an "Alue" rectangle has sharp corners (the circle is unchanged)', async () => {
    const { default: DrillDiagramBoard } = await import('../DrillDiagramBoard');
    const base = { v: 2 as const, area: 'half' as const, players: [], objects: [], arrows: [] };
    const { container, rerender } = render(
      <DrillDiagramBoard
        diagram={{ ...base, zones: [{ kind: 'rect', x: 10, y: 10, w: 20, h: 20 }, { kind: 'circle', x: 40, y: 40, w: 10, h: 10 }], texts: [{ x: 30, y: 30, text: 'A' }] }}
        width={300}
      />,
    );
    const rect = container.querySelector('[data-zone-kind="rect"] rect');
    expect(rect).not.toBeNull();
    expect(rect).not.toHaveAttribute('rx');
    expect(container.querySelector('[data-zone-kind="circle"] ellipse')).not.toBeNull();
    const fontOf = () => parseFloat(/([0-9.]+)px/.exec((container.querySelector('[data-testid="diagram-text"] text') as SVGTextElement).style.font)![1]);
    const normal = fontOf();
    rerender(<DrillDiagramBoard diagram={{ ...base, zones: [], texts: [{ x: 30, y: 30, text: 'A', scale: 1.5 }] }} width={300} />);
    expect(fontOf()).toBeCloseTo(normal * 1.5, 1);
  });
});

/** Owner r13: an area's edge snaps to the pitch's lines; its size reads in metres while it is resized. */
describe('area edges and metres (r13)', () => {
  const m = TRAINING_LINE_MARGIN;
  const soccer = SOCCER_FIELD_CONFIG;

  it('pitchEdgeLines: the touchlines, goal lines, halfway line and the boxes\' lines, as painted', () => {
    const W = 340;
    const H = 500;
    const full = pitchEdgeLines('full', W, H, soccer);
    expect(full.xs).toEqual(expect.arrayContaining([m, W - m, (W - W * soccer.penaltyArea.width) / 2, W - (W - W * soccer.penaltyArea.width) / 2]));
    expect(full.ys).toEqual(expect.arrayContaining([m, H - m, H / 2, m + H * soccer.penaltyArea.height, H - m - H * soccer.penaltyArea.height]));
    // The half: the halfway line is the board's bottom edge; the box from the goal line at the top.
    const half = pitchEdgeLines('half', W, 250, soccer);
    expect(half.ys).toEqual(expect.arrayContaining([m, 250, m + 2 * 250 * soccer.penaltyArea.height]));
    // The quarter: its touchline, the cut (the long centre line) and the halfway line.
    const q = pitchEdgeLines('quarter', 300, 470, soccer);
    expect(q.xs).toEqual(expect.arrayContaining([m, 300 - m]));
    expect(q.ys).toEqual(expect.arrayContaining([m, 470 - m]));
    // Ruutu: its border.
    expect(pitchEdgeLines('grid', 300, 300, soccer)).toEqual({ xs: [0, 300], ys: [0, 300] });
    // The eighth at the halfway line (the default piece): its touchline, halfway line and two cut edges; no boxes inside it.
    expect(pitchEdgeLines('eighth', 300, 232, soccer)).toEqual({ xs: [m, 300 - m], ys: [m, 232 - m] });
    // At the goal end (owner r19): the goal line, the boxes' lines (the quarter's) and the cut across at the bottom.
    const ge = pitchEdgeLines('eighth', 300, 232, soccer, 0);
    const qh = 2 * 232 - 2 * m;
    const pw = 2 * 300 - 2 * m;
    const ph = 2 * qh - 2 * m;
    const boxLeft = (pw - pw * soccer.penaltyArea.width) / 2;
    expect(ge.xs).toEqual(expect.arrayContaining([m, 300 - m, boxLeft]));
    expect(ge.ys).toEqual(expect.arrayContaining([m, m + ph * soccer.penaltyArea.height, 232 - m]));
    // A mirrored piece: every line across mirrors (the box's edge measured from the right).
    const mirrored = pitchEdgeLines('eighth', 300, 232, soccer, 1);
    expect(mirrored.xs).toEqual(expect.arrayContaining([m, 300 - m, 300 - boxLeft]));
    expect(mirrored.xs).not.toContain(boxLeft);
    expect(pitchEdgeLines('quarter', 300, 470, soccer, 1).xs).toEqual(q.xs.map((x) => 300 - x).sort((a, b) => a - b));
    // Every line on the board, sorted.
    for (const l of [full, half, q]) {
      expect([...l.xs].sort((a, b) => a - b)).toEqual(l.xs);
      expect(l.xs.every((x) => x >= 0 && x <= W)).toBe(true);
    }
    // Futsal has no box lines (its penalty area is an arc).
    expect(pitchEdgeLines('full', W, H, FUTSAL_FIELD_CONFIG).xs).toEqual([m, W - m]);
  });

  it('metresPerPx: the real pitch between its painted lines (full 68 x 105, half, quarter 34 x 52.5, eighth 34 x 26.25; Ruutu 20 x 20)', () => {
    expect(metresPerPx('full', 340, 500)).toEqual([68 / (340 - 2 * m), 105 / (500 - 2 * m)]);
    expect(metresPerPx('half', 340, 250)).toEqual([68 / (340 - 2 * m), 52.5 / (250 - m)]);
    expect(metresPerPx('quarter', 300, 470)).toEqual([34 / (300 - 2 * m), 52.5 / (470 - 2 * m)]);
    // Owner r19: the eighth, 34 m across (touchline to the long centre line) x 26.25 m along (goal or halfway line to the cut).
    expect(metresPerPx('eighth', 300, 232)).toEqual([34 / (300 - 2 * m), 26.25 / (232 - 2 * m)]);
    expect(metresPerPx('grid', 300, 300)).toEqual([20 / 300, 20 / 300]);
  });

  it('roundMetres: whole metres, halves below 10 m', () => {
    expect(roundMetres(20.4)).toBe(20);
    expect(roundMetres(14.6)).toBe(15);
    expect(roundMetres(7.3)).toBe(7.5);
    expect(roundMetres(7.2)).toBe(7);
    expect(roundMetres(9.8)).toBe(10);
    expect(roundMetres(0.1)).toBe(0.5);
  });
});

describe('the futsal court size (owner r20): the markings keep their real sizes', () => {
  it('20 x 40 m gives the match view\'s futsal markings exactly (the match view keeps its own config)', () => {
    const c = futsalCourtConfig(20, 40);
    for (const k of ['penaltyArea', 'centerCircle', 'cornerArc', 'penaltySpotDistance', 'substitutionZone', 'secondPenaltySpot'] as const) {
      expect(c[k]).toEqual(FUTSAL_FIELD_CONFIG[k]);
    }
    expect(c.goal).toEqual(FUTSAL_FIELD_CONFIG.goal);
  });

  it('on 25 x 38 m the 6 m arc, the spots, the 3 m circle and the 3 m goal are the same metres', () => {
    const c = futsalCourtConfig(25, 38);
    expect(c.goal.width * 25).toBeCloseTo(3, 6);
    expect(c.centerCircle.radius * 25).toBeCloseTo(3, 6);
    expect(c.penaltyArea.height * 38).toBeCloseTo(6, 6);
    expect(c.penaltySpotDistance * 38).toBeCloseTo(6, 6);
    expect(c.secondPenaltySpot!.distance * 38).toBeCloseTo(10, 6);
    expect(c.substitutionZone!.length * 38).toBeCloseTo(5, 6);
  });

  it('trainingFieldConfig: soccer as before; futsal by the drawing\'s size, one object per size', () => {
    expect(trainingFieldConfig({ area: 'full' })).toBe(SOCCER_FIELD_CONFIG);
    const a = trainingFieldConfig({ area: 'full', court: 'futsal' });
    expect(a).toBe(trainingFieldConfig({ area: 'half', court: 'futsal' }));
    expect(a.goal.width).toBeCloseTo(3 / 25, 6);
    expect(trainingFieldConfig({ area: 'full', court: 'futsal', courtSize: { w: 20, h: 40 } }).goal.width).toBeCloseTo(0.15, 6);
  });

  it('the net is about 1 m of the court\'s own width', () => {
    expect(trainingNetDepth(260, 25)).toBeCloseTo((1 * 250) / 25, 6);
    expect(trainingNetDepth(210, 20)).toBeCloseTo((1 * 200) / 20, 6);
  });
});
