/**
 * The picture of a drill sketch sent to the coach's AI provider (Treenit #35):
 * a plain flat background with the area's lines and high-contrast strokes, the
 * shorter of PNG and JPEG, at most SKETCH_IMAGE_MAX_PX. jsdom has no canvas, so
 * a recording 2D context stands in for it.
 */
import {
  SKETCH_BACKGROUND,
  SKETCH_IMAGE_MAX_PX,
  SKETCH_IMAGE_TARGET_CHARS,
  SKETCH_INK,
  paintSketch,
  renderSketchImage,
  sketchImageSize,
} from '../sketchImage';
import type { DrillDiagramDrawing } from '../types';

type Call = [string, ...unknown[]];

/** A 2D context that records what is drawn and the colours in force. */
function recorder() {
  const calls: Call[] = [];
  const state: Record<string, unknown> = {};
  const ctx = new Proxy(state, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      return (...args: unknown[]) => {
        calls.push([prop, ...args, { stroke: target.strokeStyle, fill: target.fillStyle, width: target.lineWidth }]);
      };
    },
    set(target, prop: string, value) {
      target[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}

const strokes: DrillDiagramDrawing[] = [
  { points: [[10, 20], [30, 40], [50, 30]], color: 'yellow', w: 2 },
  { points: [[5, 5], [6, 90]], color: 'red' },
];

describe('sketchImage', () => {
  it('sizes the picture by the area, the longer side at most the cap', () => {
    expect(sketchImageSize('half')).toEqual({ w: SKETCH_IMAGE_MAX_PX, h: Math.round(SKETCH_IMAGE_MAX_PX / 1.36) });
    const full = sketchImageSize('full');
    expect(full.h).toBe(SKETCH_IMAGE_MAX_PX);
    expect(full.w).toBeLessThan(SKETCH_IMAGE_MAX_PX);
    expect(SKETCH_IMAGE_MAX_PX).toBeLessThanOrEqual(1024);
  });

  /** @critical a flat background (no grass texture or image) and the strokes in the strong palette. */
  it('paints a flat background, the area lines and the strokes in high-contrast colours', () => {
    const { ctx, calls } = recorder();
    paintSketch(ctx, 'half', strokes, 680, 500);
    expect(calls[0][0]).toBe('fillRect');
    expect((calls[0][calls[0].length - 1] as { fill: string }).fill).toBe(SKETCH_BACKGROUND);
    expect(calls.some(([name]) => name === 'drawImage' || name === 'createPattern')).toBe(false);
    // Outline + penalty area + goal area.
    expect(calls.filter(([name]) => name === 'strokeRect')).toHaveLength(3);
    const inked = calls.filter(([name]) => name === 'stroke').map((c) => (c[c.length - 1] as { stroke: string }).stroke);
    expect(inked).toEqual(expect.arrayContaining([SKETCH_INK.yellow, SKETCH_INK.red]));
    // A thick stroke is wider than a thin one.
    const width = (ink: string) => (calls.find((c) => c[0] === 'stroke' && (c[c.length - 1] as { stroke: string }).stroke === ink)!.slice(-1)[0] as { width: number }).width;
    expect(width(SKETCH_INK.yellow)).toBeGreaterThan(width(SKETCH_INK.red));
  });

  it('a grid has only its outline; a full pitch both ends and the halfway line', () => {
    const grid = recorder();
    paintSketch(grid.ctx, 'grid', [], 500, 500);
    expect(grid.calls.filter(([n]) => n === 'strokeRect')).toHaveLength(1);
    const full = recorder();
    paintSketch(full.ctx, 'full', [], 340, 500);
    expect(full.calls.filter(([n]) => n === 'strokeRect')).toHaveLength(5);
  });

  /** The quarter (option A, owner 2026-12-12): its halves of the goal end, at the top right. */
  it('a quarter has half the penalty and goal areas and half the goal at the top right, ending on its right edge', () => {
    const { ctx, calls } = recorder();
    const w = 340;
    const h = 525;
    paintSketch(ctx, 'quarter', [], w, h);
    const rects = calls.filter(([n]) => n === 'strokeRect').map((c) => c.slice(1, 5) as number[]);
    // Outline + half the penalty area + half the goal area.
    expect(rects).toHaveLength(3);
    const px = (x: number) => (x / 68) * w;
    const py = (m: number) => (m / 52.5) * h;
    const [, pen, goalArea] = rects;
    expect(pen[0]).toBeCloseTo(px(68 - 2 * 20.16), 6);
    expect(pen[0] + pen[2]).toBeCloseTo(w, 6);
    expect(pen[3]).toBeCloseTo(py(16.5), 6);
    expect(goalArea[0]).toBeCloseTo(px(68 - 2 * 9.16), 6);
    expect(goalArea[3]).toBeCloseTo(py(5.5), 6);
    // Half the goal on the goal line, from the post to the right edge.
    const moves = calls.filter(([n]) => n === 'moveTo' || n === 'lineTo').map((c) => c.slice(0, 3));
    expect(moves).toEqual([
      ['moveTo', px(68 - 2 * 3.66), 0],
      ['lineTo', w, 0],
    ]);
  });

  /** Owner r17: the eighth - its outline and a quarter of the centre circle round the bottom-left corner. */
  it('an eighth (r19, the default piece) has its outline and the centre circle\'s quarter at the bottom right, no boxes or goal', () => {
    const { ctx, calls } = recorder();
    const w = 340;
    const h = Math.round(w / (34 / 26.25));
    paintSketch(ctx, 'eighth', [], w, h);
    expect(calls.filter(([n]) => n === 'strokeRect')).toHaveLength(1);
    const pts = calls.filter(([n]) => n === 'moveTo' || n === 'lineTo').map((c) => [c[1], c[2]] as [number, number]);
    // From the halfway line 9.15 m left of the centre spot round to the long centre line 9.15 m up.
    expect(pts[0][0]).toBeCloseTo(w - (9.15 / 34) * w, 6);
    expect(pts[0][1]).toBeCloseTo(h, 6);
    expect(pts[pts.length - 1][0]).toBeCloseTo(w, 6);
    expect(pts[pts.length - 1][1]).toBeCloseTo(h - (9.15 / 26.25) * h, 6);
  });

  it('sends the shorter of PNG and JPEG; nothing without strokes or a canvas', () => {
    const { ctx } = recorder();
    const getContext = jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
    const toDataURL = jest
      .spyOn(HTMLCanvasElement.prototype, 'toDataURL')
      .mockImplementation((type?: string) => (type === 'image/jpeg' ? `data:image/jpeg;base64,${'j'.repeat(900)}` : `data:image/png;base64,${'p'.repeat(400)}`));
    try {
      expect(renderSketchImage('half', strokes)).toMatch(/^data:image\/png;base64,p+$/);
      toDataURL.mockImplementation((type?: string) => (type === 'image/jpeg' ? `data:image/jpeg;base64,${'j'.repeat(300)}` : `data:image/png;base64,${'p'.repeat(400)}`));
      expect(renderSketchImage('half', strokes)).toMatch(/^data:image\/jpeg;base64,j+$/);
      // Over the target: one smaller try, whose result is used.
      toDataURL.mockClear();
      toDataURL.mockImplementation(() => `data:image/png;base64,${'p'.repeat(SKETCH_IMAGE_TARGET_CHARS + 10)}`);
      expect(renderSketchImage('half', strokes)).not.toBeNull();
      expect(toDataURL).toHaveBeenCalledTimes(4);
      expect(renderSketchImage('half', [])).toBeNull();
      getContext.mockReturnValue(null);
      expect(renderSketchImage('half', strokes)).toBeNull();
    } finally {
      getContext.mockRestore();
      toDataURL.mockRestore();
    }
  });
});
