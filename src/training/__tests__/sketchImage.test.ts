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
