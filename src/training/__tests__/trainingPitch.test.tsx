/**
 * The training pitch look, match view style (owner r6c 2026-12-11): the match
 * view's own grass (seeded: deterministic) and lines, a goal net in the line
 * style instead of the white bar, visible lines on small thumbnails. The match
 * field, the match planner and Pelikirja are untouched.
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { render } from '@testing-library/react';
import { diagramAspect, displayTurned } from '../diagram';
import { SOCCER_FIELD_CONFIG, FUTSAL_FIELD_CONFIG } from '@/config/fieldConfigs';
import {
  TRAINING_GRASS_SEED,
  TRAINING_LINE_MARGIN,
  AREA_EDGE_ALPHA,
  paintTrainingPitch,
  trainingEdgeAlpha,
  trainingLineAlpha,
  trainingLineWidth,
  trainingNetDepth,
  trainingPitchRect,
} from '../trainingPitch';

jest.mock('@/utils/fieldDrawing', () => {
  const actual = jest.requireActual('@/utils/fieldDrawing');
  return { ...actual, drawFieldBackground: jest.fn(actual.drawFieldBackground), drawFieldMarkings: jest.fn(actual.drawFieldMarkings) };
});
jest.mock('../trainingPitch', () => {
  const actual = jest.requireActual('../trainingPitch');
  return { ...actual, paintTrainingPitch: jest.fn(actual.paintTrainingPitch) };
});

const fieldDrawing = require('@/utils/fieldDrawing') as { drawFieldBackground: jest.Mock; drawFieldMarkings: jest.Mock };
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

  /** Owner 2026-12-12: the small-sided pitch - its boundary and halfway line with a centre spot, no goals. */
  it('the small-sided pitch (quarter): boundary, halfway line and a centre spot in the line style; no goals or boxes', () => {
    const W = 340;
    const H = Math.round(W / diagramAspect('quarter'));
    const { ctx, strokes, arcs } = recordingContext();
    paintTrainingPitch(ctx, { W, H, area: 'quarter', config: SOCCER_FIELD_CONFIG });
    // Not the big pitch's drawing (its boxes and circle would be a full pitch's).
    expect(fieldDrawing.drawFieldMarkings).not.toHaveBeenCalled();
    const m = TRAINING_LINE_MARGIN;
    expect(strokes).toEqual([
      [
        [m, m],
        [W - m, m],
        [W - m, H - m],
        [m, H - m],
        [m, m],
      ],
      [
        [m, H / 2],
        [W - m, H / 2],
      ],
    ]);
    // Only the centre spot (no centre circle, no nets behind the goal lines).
    expect(arcs).toEqual([[W / 2, H / 2]]);
    expect(strokes.flat().every(([, y]) => y >= m && y <= H - m)).toBe(true);
    expect(ctx.lineWidth).toBe(trainingLineWidth(W));
    // Inside the lines' margin like the pitches; portrait (not turned on the screen).
    expect(trainingPitchRect('quarter', W, H)).toEqual({ x0: m, y0: m, x1: W - m, y1: H - m });
    expect(diagramAspect('quarter')).toBeCloseTo(34 / 52.5);
    expect(displayTurned('quarter')).toBe(false);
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
      const out = drawDiagram(diagram, 'soccer', 1000);
      // Turned: the picture is the board's height across and its width down, plus the frame all round.
      expect(out?.aspect).toBeCloseTo((H + 2 * b) / (400 + 2 * b), 5);
      expect(trainingPitch.paintTrainingPitch.mock.calls.at(-1)[1]).toMatchObject({ W: 400, H, turn: 90, fill: { x: -b, y: -b, w: 400 + 2 * b, h: H + 2 * b } });
    } finally {
      proto.getContext = original;
    }
  });
});
