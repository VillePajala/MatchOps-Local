/**
 * The training pitch look (editor style A "Taktiikkataulu", owner 2026-12-11):
 * mowing bands parallel to the goal line, the run-off a shade darker, crisp
 * lines and a goal with a net - only on Treenit's drill pictures. The match
 * field, the match planner and Pelikirja keep their own grass.
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { render } from '@testing-library/react';
import { SOCCER_FIELD_CONFIG, FUTSAL_FIELD_CONFIG } from '@/config/fieldConfigs';
import {
  BANDS_PER_HALF,
  TRAINING_GRASS,
  TRAINING_LINE_MARGIN,
  paintTrainingPitch,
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

/** A 2D context that records the rectangles filled and the fill colour each was filled with. */
function recordingContext() {
  const fills: { style: unknown; rect: number[] }[] = [];
  const evenodd: unknown[] = [];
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
    beginPath: noop,
    rect: noop,
    clip: noop,
    save: noop,
    restore: noop,
    moveTo: noop,
    lineTo: noop,
    stroke: noop,
    strokeRect: noop,
    arc: noop,
    setLineDash: noop,
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, fills, evenodd };
}

describe('paintTrainingPitch', () => {
  beforeEach(() => jest.clearAllMocks());

  it('a half pitch: the grass, bands parallel to the goal line from the goal line, the run-off, the lines and the net', () => {
    const W = 340;
    const H = 250;
    const { ctx, fills, evenodd } = recordingContext();
    paintTrainingPitch(ctx, { W, H, area: 'half', config: SOCCER_FIELD_CONFIG });
    expect(fills[0]).toEqual({ style: TRAINING_GRASS.base, rect: [0, 0, W, H] });
    // Bands: full width (parallel to the goal line at the top), counted from the goal line.
    const bandH = (H - TRAINING_LINE_MARGIN) / BANDS_PER_HALF;
    const bands = fills.filter((f) => typeof f.style === 'string' && /rgba\((255|0), (255|0), (255|0), 0\.05/.test(f.style as string));
    expect(bands.length).toBeGreaterThanOrEqual(BANDS_PER_HALF);
    for (const b of bands) {
      expect(b.rect[0]).toBe(0);
      expect(b.rect[2]).toBe(W);
      expect(b.rect[3]).toBeCloseTo(bandH, 5);
      expect((b.rect[1] - TRAINING_LINE_MARGIN) / bandH).toBeCloseTo(Math.round((b.rect[1] - TRAINING_LINE_MARGIN) / bandH), 5);
    }
    // Light and dark bands alternate.
    expect(new Set(bands.map((b) => b.style)).size).toBe(2);
    // Outside the lines a shade darker.
    expect(evenodd).toEqual([TRAINING_GRASS.runoff]);
    // The match field's line drawing with crisper, brighter lines and no goal bar (the net is drawn instead).
    expect(fieldDrawing.drawFieldMarkings).toHaveBeenCalledTimes(1);
    const cfg = fieldDrawing.drawFieldMarkings.mock.calls[0][3];
    expect(cfg.style.lineColor).toBe('rgba(255, 255, 255, 0.94)');
    expect(cfg.style.grass).toBe('clean');
    expect(cfg.goal.height).toBe(0);
    // The match grass is never painted.
    expect(fieldDrawing.drawFieldBackground).not.toHaveBeenCalled();
  });

  it('paints a wider part of the same plane (the editor run-off) with the bands running on', () => {
    const { ctx, fills } = recordingContext();
    paintTrainingPitch(ctx, { W: 340, H: 250, area: 'half', config: SOCCER_FIELD_CONFIG, fill: { x: -40, y: -100, w: 420, h: 500 }, lines: false });
    expect(fills[0].rect).toEqual([-40, -100, 420, 500]);
    const bandTops = fills.slice(1).filter((f) => f.rect[2] === 420).map((f) => f.rect[1]);
    expect(Math.min(...bandTops)).toBeLessThanOrEqual(-100);
    expect(Math.max(...bandTops)).toBeGreaterThan(350);
    expect(fieldDrawing.drawFieldMarkings).not.toHaveBeenCalled();
  });

  it('the grid has no lines (the whole board is the pitch); a futsal court keeps its floor, no bands', () => {
    expect(trainingPitchRect('grid', 200, 200)).toEqual({ x0: 0, y0: 0, x1: 200, y1: 200 });
    expect(trainingPitchRect('half', 340, 250)).toEqual({ x0: 5, y0: 5, x1: 335, y1: 250 });
    expect(trainingPitchRect('full', 340, 500)).toEqual({ x0: 5, y0: 5, x1: 335, y1: 495 });
    const { ctx, fills } = recordingContext();
    paintTrainingPitch(ctx, { W: 200, H: 400, area: 'full', config: FUTSAL_FIELD_CONFIG });
    expect(fills[0].style).toBe(FUTSAL_FIELD_CONFIG.style.fieldColor);
    expect(fills.filter((f) => typeof f.style === 'string' && (f.style as string).includes('0.05'))).toHaveLength(0);
    expect(trainingNetDepth(680)).toBeCloseTo(19, 5);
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
    expect(fieldDrawing.drawFieldBackground).not.toHaveBeenCalled();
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
});
