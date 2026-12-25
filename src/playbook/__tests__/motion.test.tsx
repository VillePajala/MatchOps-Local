import React from 'react';
import { act, render } from '@testing-library/react';
import {
  bendControl,
  easeStandard,
  MAX_MOVE_MS,
  MIN_MOVE_MS,
  MOVE_MS_PER_UNIT,
  moveDuration,
  planMotion,
  pointOnPath,
  quadPoint,
  PATH_MATCH_TOLERANCE,
  STOP_BESIDE_GAP,
  stepEnd,
  type StepPlaces,
} from '../motion';
import { readFileSync } from 'fs';
import path from 'path';
import { BUILT_IN_COLLECTIONS } from '../builtInPlaybooks';
import { resolveStep } from '../resolveStep';
import { validateConcept } from '../validateConcept';
import ConceptBoard, { MARKS_FADE_MS, type ConceptTransition } from '../ConceptBoard';
import { conceptDiscRadius } from '../conceptDiagram';
import { GrassCanvas } from '@/training/boardDrawing';
import { CANVAS_REPAINT_LATE_MS } from '@/hooks/useCanvasRepaint';
import { LINT_DISC_RADIUS } from '../validateConcept';
import { DISC_RADIUS_RATIO, OPP_DISC_SCALE, PITCH_LENGTH, PITCH_WIDTH, type Concept, type Point } from '../types';

/** a runs round x on a curve; the ball goes with a long ball to b, then a carries it. */
const concept = (): Concept => ({
  id: 'm1',
  title: 'Motion',
  phase: 'Hyökkääminen',
  format: '5v5',
  version: 1,
  players: [
    { id: 'gk', side: 'us', role: 'gk', start: [34, 95] },
    { id: 'a', side: 'us', start: [20, 70] },
    { id: 'b', side: 'us', start: [48, 70] },
    { id: 'x', side: 'opp', start: [26, 55] },
  ],
  steps: [
    {
      title: 'One',
      text: '',
      ball: 'gk',
      arrows: [
        { kind: 'run', from: 'a', to: [20, 40], bend: 0.3 },
        { kind: 'long', from: 'gk', to: 'b' },
      ],
    },
    { title: 'Two', text: '', positions: { a: [20, 40] }, ball: 'b', arrows: [{ kind: 'pass', from: 'b', to: 'a' }] },
    { title: 'Three', text: '', ball: 'a', arrows: [{ kind: 'drib', from: 'a', to: [20, 20] }] },
    { title: 'Four', text: '', positions: { a: [20, 20] } },
  ],
});

const dist = (p: Point, q: Point) => Math.hypot(p[0] - q[0], p[1] - q[1]);

describe('bendControl / easeStandard', () => {
  it('bends to the same side whichever way the chord is walked with the bend negated', () => {
    const p: Point = [0, 0];
    const q: Point = [0, 10];
    expect(bendControl(p, q, 0.3)).toEqual([-3, 5]);
    expect(bendControl(q, p, -0.3)).toEqual([-3, 5]);
    expect(bendControl(p, q, 0)).toEqual([0, 5]);
  });

  it('eases from 0 to 1, monotonic, slow-out fast-in like cubic-bezier(.4,0,.2,1)', () => {
    expect(easeStandard(0)).toBe(0);
    expect(easeStandard(1)).toBe(1);
    let prev = 0;
    for (let i = 1; i <= 20; i++) {
      const v = easeStandard(i / 20);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
    // Past halfway at half time (decelerating curve), but not done.
    expect(easeStandard(0.5)).toBeGreaterThan(0.6);
    expect(easeStandard(0.5)).toBeLessThan(0.9);
  });
});

describe('planMotion', () => {
  /** @critical a player follows the arrow's curve, not a straight line across the board */
  it('a run arrow that ends where the player goes is the player\'s path (its bend)', () => {
    const m = planMotion(concept(), 0, 1);
    expect(m.players.a).toEqual({ from: [20, 70], to: [20, 40], bend: 0.3 });
    // Mid-way the player is off the straight line, on the arrow's side.
    const mid = pointOnPath(m.players.a, 0.5);
    expect(mid[0]).toBeCloseTo(20 + 0.3 * 30 / 2, 5);
    expect(Object.keys(m.players)).toEqual(['a']);
  });

  it('going back retraces the same curve', () => {
    const fwd = planMotion(concept(), 0, 1).players.a;
    const back = planMotion(concept(), 1, 0).players.a;
    expect(back.from).toEqual(fwd.to);
    expect(back.to).toEqual(fwd.from);
    for (const t of [0.25, 0.5, 0.75]) {
      const a = pointOnPath(fwd, t);
      const b = pointOnPath(back, 1 - t);
      expect(a[0]).toBeCloseTo(b[0], 6);
      expect(a[1]).toBeCloseTo(b[1], 6);
    }
  });

  it('the ball follows a long ball\'s curve, and its carrier\'s path; a dribble goes straight', () => {
    const pass = planMotion(concept(), 0, 1).ball;
    expect(pass).toMatchObject({ from: [34, 95], to: [48, 70], bend: 0.18, fromHolder: 'gk', toHolder: 'b' });
    const carried = planMotion(concept(), 2, 3);
    expect(carried.players.a.bend).toBe(0);
    expect(carried.ball).toMatchObject({ from: [20, 40], to: [20, 20], bend: 0, fromHolder: 'a', toHolder: 'a' });
  });

  it('moves straight when the arrow does not end where the player goes, or over a jump of several steps', () => {
    const c = concept();
    c.steps[1].positions = { a: [30, 40] }; // not where the arrow points
    expect(planMotion(c, 0, 1).players.a.bend).toBe(0);
    expect(planMotion(concept(), 0, 3).players.a.bend).toBe(0);
  });

  it('nothing moves between a step and itself', () => {
    expect(planMotion(concept(), 2, 2)).toEqual({ players: {}, ball: null, durationMs: MIN_MOVE_MS });
  });

  /** Long runs are not rushed; an explicit duration wins. */
  it('scales the duration with the longest move, clamped; the step\'s own durationMs wins', () => {
    expect(moveDuration(undefined, 0)).toBe(MIN_MOVE_MS);
    expect(moveDuration(undefined, 20)).toBe(MIN_MOVE_MS + 20 * MOVE_MS_PER_UNIT);
    expect(moveDuration(undefined, 500)).toBe(MAX_MOVE_MS);
    expect(moveDuration(1500, 500)).toBe(1500);

    const short = planMotion(concept(), 2, 3).durationMs; // 20 units
    const long = planMotion(concept(), 0, 1).durationMs; // a curved 30-unit run, the long ball ~29
    expect(long).toBeGreaterThan(short);
    expect(short).toBe(MIN_MOVE_MS + 20 * MOVE_MS_PER_UNIT);

    const c = concept();
    c.steps[1].durationMs = 2500;
    expect(planMotion(c, 0, 1).durationMs).toBe(2500);
  });
});

describe('ConceptBoard motion (the concept on the drill board)', () => {
  const W = 340;
  // The full pitch's board: 68 x 100.
  const H = Math.round(W / (PITCH_WIDTH / PITCH_LENGTH));
  const px = (p: Point): Point => [(p[0] / PITCH_WIDTH) * W, (p[1] / PITCH_LENGTH) * H];
  const translateOf = (el: Element): Point => {
    const m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(el.getAttribute('transform') ?? '');
    if (!m) throw new Error(`no translate in "${el.getAttribute('transform')}"`);
    return [Number(m[1]), Number(m[2])];
  };

  let frames: FrameRequestCallback[];
  let rafSpy: jest.SpyInstance;
  let cafSpy: jest.SpyInstance;
  const runFrame = (now: number) => {
    const due = frames;
    frames = [];
    act(() => due.forEach((cb) => cb(now)));
  };
  const setReducedMotion = (reduce: boolean) => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query: string) => ({ matches: reduce && query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} }),
    });
  };

  beforeEach(() => {
    frames = [];
    rafSpy = jest.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      frames.push(cb);
      return frames.length;
    });
    cafSpy = jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {
      frames = [];
    });
    setReducedMotion(false);
  });
  afterEach(() => {
    rafSpy.mockRestore();
    cafSpy.mockRestore();
  });

  const c = concept();
  const board = (step: number, transition: ConceptTransition | null) => <ConceptBoard concept={c} index={step} width={W} transition={transition} />;
  const discOf = (container: HTMLElement, id: string) => container.querySelector(`[data-player="${id}"]`) as Element;

  /** @critical the disc travels along the run arrow's curve, eased, in sync with the plan */
  it('moves a disc along the curve at mid-animation, and lands on its place', () => {
    const { rerender, container } = render(board(0, null));
    const motion = planMotion(c, 0, 1);
    rerender(board(1, { motion }));

    // Before the first frame it is still where it started.
    expect(dist(translateOf(discOf(container, 'a')), px([20, 70]))).toBeLessThan(0.2);

    runFrame(1000);
    runFrame(1000 + motion.durationMs / 2);
    const p0 = px([20, 70]);
    const p1 = px([20, 40]);
    const expected = quadPoint(p0, bendControl(p0, p1, 0.3), p1, easeStandard(0.5));
    const at = translateOf(discOf(container, 'a'));
    expect(dist(at, expected)).toBeLessThan(0.2);
    // Clearly off the straight line between the two places (x stays 20 on it).
    expect(at[0] - p0[0]).toBeGreaterThan(10);

    runFrame(1000 + motion.durationMs + 16);
    expect(dist(translateOf(discOf(container, 'a')), p1)).toBeLessThan(0.2);
    // The new step's arrows fade in after the move, then the loop stops.
    runFrame(1000 + motion.durationMs + MARKS_FADE_MS + 50);
    expect(frames).toHaveLength(0);
    expect(container.querySelector('[data-testid="playbook-board"]')).not.toHaveAttribute('data-moving');
  });

  it('the run arrow is drawn white, on the same curve the disc follows, and leaves from the disc', () => {
    const { container } = render(board(0, null));
    const run = container.querySelector('[data-arrow-kind="run"] [data-testid="diagram-teach-shaft"]') as SVGPathElement;
    expect(run).toHaveAttribute('stroke', '#ffffff');
    const n = (run.getAttribute('d') ?? '').match(/-?[\d.]+/g)!.map(Number);
    const p0 = px([20, 70]);
    const p1 = px([20, 40]);
    const ctl = bendControl(p0, p1, 0.3);
    const closest = (pt: Point) => Math.min(...Array.from({ length: 401 }, (_, i) => dist(quadPoint(p0, ctl, p1, i / 400), pt)));
    const first: Point = [n[0], n[1]];
    const last: Point = [n[n.length - 2], n[n.length - 1]];
    expect(closest(first)).toBeLessThan(0.8);
    expect(closest(last)).toBeLessThan(0.8);
    // It starts off the disc, not under its centre.
    expect(dist(first, p0)).toBeGreaterThan(conceptDiscRadius(W) * 0.9);
  });

  it("the ball follows the long ball's curve", () => {
    const { rerender, container } = render(board(0, null));
    const motion = planMotion(c, 0, 1);
    rerender(board(1, { motion }));
    runFrame(0);
    runFrame(motion.durationMs / 2);
    const ball = translateOf(container.querySelector('[data-testid="diagram-teach-ball"]') as Element);
    // The straight line from the keeper to b would be the chord; the curve is off it.
    const a = px([34, 95]);
    const b = px([48, 70]);
    const cross = Math.abs((b[0] - a[0]) * (ball[1] - a[1]) - (b[1] - a[1]) * (ball[0] - a[0])) / dist(a, b);
    expect(cross).toBeGreaterThan(5);
  });

  it('prefers-reduced-motion: the disc is at its place at once, no frames', () => {
    setReducedMotion(true);
    const { rerender, container } = render(board(0, null));
    rerender(board(1, { motion: planMotion(c, 0, 1) }));
    expect(dist(translateOf(discOf(container, 'a')), px([20, 40]))).toBeLessThan(0.2);
    expect(frames).toHaveLength(0);
  });

  it('a jump (no motion, e.g. a cut step) puts a move in flight at its place at once', () => {
    const { rerender, container } = render(board(0, null));
    rerender(board(1, { motion: planMotion(c, 0, 1) }));
    runFrame(0);
    runFrame(300);
    rerender(board(0, { motion: null }));
    expect(dist(translateOf(discOf(container, 'a')), px([20, 70]))).toBeLessThan(0.2);
  });

  it('a step change mid-move carries on from where the disc is drawn', () => {
    const { rerender, container } = render(board(0, null));
    const motion = planMotion(c, 0, 1);
    rerender(board(1, { motion }));
    runFrame(0);
    runFrame(motion.durationMs / 2);
    const mid = translateOf(discOf(container, 'a'));
    rerender(board(0, { motion: planMotion(c, 1, 0) }));
    // The first picture of the new move is where the old one left the disc.
    expect(dist(translateOf(discOf(container, 'a')), mid)).toBeLessThan(0.5);
  });
});

/**
 * The board and lintConcept share one disc size (DISC_RADIUS_RATIO of the
 * pitch width), so spacing the lint passes is spacing the board shows -
 * in focus mode too, where the board is bigger but the discs are not
 * relatively bigger.
 * @critical
 */
describe('ConceptBoard disc size', () => {
  const radiusOf = (container: HTMLElement, id: string) => Number(container.querySelector(`[data-player="${id}"]`)?.getAttribute('data-r'));

  it('focus mode draws discs at exactly DISC_RADIUS_RATIO of the board width', () => {
    const W = 760;
    const { container } = render(<ConceptBoard concept={concept()} index={0} width={W} focus />);
    expect(radiusOf(container, 'a')).toBeCloseTo(W * DISC_RADIUS_RATIO, 1);
    expect(radiusOf(container, 'x')).toBeCloseTo(W * DISC_RADIUS_RATIO * OPP_DISC_SCALE, 1);
  });

  /** Owner 2026-12-25: names ran over the small discs of the players' view at a large text size. @edge-case */
  it('a 7-letter name fits inside the disc in the coach view and the players\' view alike, at the same proportions', () => {
    for (const focus of [false, true]) {
      for (const W of [260, 315, 760]) {
        const { container, unmount } = render(<ConceptBoard concept={concept()} index={0} width={W} focus={focus} names={{ a: 'Fredrik', b: 'Ola' }} />);
        const r = radiusOf(container, 'a');
        expect(r).toBeCloseTo(W * DISC_RADIUS_RATIO, 1);
        const long = container.querySelector('[data-player="a"] [data-testid="diagram-player-name"]') as SVGTextElement;
        const size = parseFloat(long.style.font.split(' ')[1]);
        // Held to the disc's room: no wider than the disc minus its rim.
        expect(Number(long.getAttribute('textLength'))).toBeLessThanOrEqual(2 * r - 6 + 0.1);
        // The font follows the disc (never the page's text size).
        expect(size).toBeLessThanOrEqual(r * 0.78 + 0.1);
        // A short name keeps its natural width.
        expect(container.querySelector('[data-player="b"] [data-testid="diagram-player-name"]')?.getAttribute('textLength')).toBeNull();
        unmount();
      }
    }
  });

  it('every view draws the discs at DISC_RADIUS_RATIO of the pitch (no clamp: the picture keeps its proportions)', () => {
    for (const W of [200, 300, 760, 1400]) {
      expect(conceptDiscRadius(W, { focus: true })).toBeCloseTo(W * DISC_RADIUS_RATIO, 5);
      expect(conceptDiscRadius(W, { still: true })).toBeCloseTo(W * DISC_RADIUS_RATIO, 5);
      expect(conceptDiscRadius(W)).toBeCloseTo(W * DISC_RADIUS_RATIO, 5);
    }
  });

  it('lintConcept checks spacing with the same ratio, in concept units', () => {
    expect(LINT_DISC_RADIUS.us).toBeCloseTo(DISC_RADIUS_RATIO * PITCH_WIDTH, 10);
    expect(LINT_DISC_RADIUS.opp).toBeCloseTo(DISC_RADIUS_RATIO * OPP_DISC_SCALE * PITCH_WIDTH, 10);
  });
});

/**
 * GrassCanvas paints the pitch once; after Chrome drops the canvas pixels in
 * the background (context loss) it must paint again, on a CPU-backed context.
 * @critical - the "pitch lines vanish after background" bug
 */
describe('GrassCanvas repaint', () => {
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('paints on a willReadFrequently context and repaints after the context is restored', () => {
    jest.useFakeTimers();
    // jest-canvas-mock's getContext is a jest.fn: count the calls on THIS canvas
    // (the painters also create pattern canvases of their own).
    const getContext = HTMLCanvasElement.prototype.getContext as unknown as jest.Mock;
    const { container } = render(<GrassCanvas width={200} height={300} />);
    const canvas = container.querySelector('canvas') as HTMLCanvasElement;
    const paintsOnCanvas = () =>
      getContext.mock.contexts.filter((c, i) => c === canvas && getContext.mock.calls[i][0] === '2d');
    expect(paintsOnCanvas()).toHaveLength(1);
    const first = getContext.mock.contexts.indexOf(canvas);
    expect(getContext.mock.calls[first]).toEqual(['2d', { willReadFrequently: true }]);

    act(() => {
      canvas.dispatchEvent(new Event('contextrestored'));
    });
    act(() => {
      jest.advanceTimersByTime(CANVAS_REPAINT_LATE_MS + 50);
    });
    // Double-rAF repaint + the late repaint.
    expect(paintsOnCanvas()).toHaveLength(3);
  });
});

// ---------------------------------------------------------------------------
// stepEnd: where a step's arrows lead (the steps editor's "+", owner 2026-12-25)
// ---------------------------------------------------------------------------

describe('stepEnd: the places a step ends at', () => {
  const R = (id: string) => (id.startsWith('x') ? LINT_DISC_RADIUS.opp : LINT_DISC_RADIUS.us);
  const start = (ball: StepPlaces['ball'] = { at: [34, 95], holder: 'gk' }): StepPlaces => ({
    positions: { gk: [34, 95], a: [20, 70], b: [48, 70], x: [26, 55] },
    ball,
  });

  it('a pass at a player gives that player the ball; nobody moves', () => {
    const end = stepEnd(start(), [{ kind: 'pass', from: [34, 95], to: [20, 70], fromId: 'gk', toId: 'a' }], R);
    expect(end.ball).toEqual({ at: [20, 70], holder: 'a' });
    expect(end.positions).toEqual(start().positions);
  });

  it.each(['pass', 'long', 'shot'] as const)('a %s to a point leaves the ball at the line\'s end', (kind) => {
    const end = stepEnd(start(), [{ kind, from: [34, 95], to: [30, 40], fromId: 'gk' }], R);
    expect(end.ball).toEqual({ at: [30, 40] });
  });

  it('a run takes the runner to the line\'s end', () => {
    const end = stepEnd(start(), [{ kind: 'run', from: [20, 70], to: [20, 40], fromId: 'a' }], R);
    expect(end.positions.a).toEqual([20, 40]);
    expect(end.ball).toEqual({ at: [34, 95], holder: 'gk' });
  });

  it('a dribble takes the dribbler and the ball to the line\'s end', () => {
    const end = stepEnd(start({ at: [20, 70], holder: 'a' }), [{ kind: 'drib', from: [20, 70], to: [22, 45], fromId: 'a' }], R);
    expect(end.positions.a).toEqual([22, 45]);
    expect(end.ball).toEqual({ at: [22, 45], holder: 'a' });
  });

  it('a press to a point takes the presser to the bar\'s end', () => {
    const end = stepEnd(start(), [{ kind: 'press', from: [26, 55], to: [22, 62], fromId: 'x' }], R);
    expect(end.positions.x).toEqual([22, 62]);
  });

  it('a press at a player stops beside that player (the discs do not overlap)', () => {
    const end = stepEnd(start({ at: [20, 70], holder: 'a' }), [{ kind: 'press', from: [26, 55], to: [20, 70], fromId: 'x', toId: 'a' }], R);
    expect(dist(end.positions.x, [20, 70])).toBeCloseTo(R('x') + R('a') + STOP_BESIDE_GAP, 5);
    // On the line it comes in on.
    const along = (end.positions.x[0] - 26) / (20 - 26);
    expect((end.positions.x[1] - 55) / (70 - 55)).toBeCloseTo(along, 5);
    expect(end.ball?.holder).toBe('a');
  });

  it('a pass then a run (give and go): the passer runs, the receiver has the ball', () => {
    const end = stepEnd(
      start({ at: [20, 70], holder: 'a' }),
      [
        { kind: 'pass', from: [20, 70], to: [48, 70], fromId: 'a', toId: 'b' },
        { kind: 'run', from: [20, 70], to: [24, 45], fromId: 'a' },
      ],
      R,
    );
    expect(end.positions.a).toEqual([24, 45]);
    expect(end.ball).toEqual({ at: [48, 70], holder: 'b' });
  });

  it('a chain: a pass, then the receiver\'s dribble - the ball ends with the receiver at the dribble\'s end', () => {
    const end = stepEnd(
      start(),
      [
        { kind: 'pass', from: [34, 95], to: [48, 70], fromId: 'gk', toId: 'b' },
        { kind: 'drib', from: [48, 70], to: [50, 50], fromId: 'b' },
      ],
      R,
    );
    expect(end.positions.b).toEqual([50, 50]);
    expect(end.ball).toEqual({ at: [50, 50], holder: 'b' });
  });

  it('a chain: a long ball into space, then a pass on from there', () => {
    const end = stepEnd(
      start(),
      [
        { kind: 'long', from: [34, 95], to: [40, 50], fromId: 'gk' },
        { kind: 'pass', from: [40, 50], to: [20, 70], toId: 'a' },
      ],
      R,
    );
    expect(end.ball).toEqual({ at: [20, 70], holder: 'a' });
  });

  it('a pass into a run: the runner receives it where the run ends', () => {
    const end = stepEnd(
      start(),
      [
        { kind: 'pass', from: [34, 95], to: [21, 41], fromId: 'gk' },
        { kind: 'run', from: [20, 70], to: [20, 40], fromId: 'a' },
      ],
      R,
    );
    expect(end.positions.a).toEqual([20, 40]);
    expect(end.ball).toEqual({ at: [20, 40], holder: 'a' });
  });

  it('options: two passes from the holder leave the ball; two runs from a player leave the player', () => {
    const end = stepEnd(
      start(),
      [
        { kind: 'pass', from: [34, 95], to: [20, 70], fromId: 'gk', toId: 'a' },
        { kind: 'pass', from: [34, 95], to: [48, 70], fromId: 'gk', toId: 'b' },
        { kind: 'run', from: [20, 70], to: [20, 40], fromId: 'a' },
        { kind: 'run', from: [20, 70], to: [5, 60], fromId: 'a' },
      ],
      R,
    );
    expect(end.ball).toEqual({ at: [34, 95], holder: 'gk' });
    expect(end.positions.a).toEqual([20, 70]);
  });

  it('options: a dribble beside passes from the same player is an option too (the dribbler stays)', () => {
    const end = stepEnd(
      start({ at: [20, 70], holder: 'a' }),
      [
        { kind: 'pass', from: [20, 70], to: [48, 70], fromId: 'a', toId: 'b' },
        { kind: 'drib', from: [20, 70], to: [20, 40], fromId: 'a' },
      ],
      R,
    );
    expect(end.positions.a).toEqual([20, 70]);
    expect(end.ball).toEqual({ at: [20, 70], holder: 'a' });
  });

  it('no ball yet: nothing to carry', () => {
    expect(stepEnd(start(null), [{ kind: 'pass', from: [34, 95], to: [20, 70], fromId: 'gk', toId: 'a' }], R).ball).toBeNull();
  });

  it('playback follows the arrows into a step made from stepEnd (planMotion matches each one as the path)', () => {
    const c = concept();
    const at0 = resolveStep(c, 0);
    const end = stepEnd(at0, at0.arrows, R);
    const next: Concept = { ...c, steps: [c.steps[0], { title: 'Two', text: '', positions: end.positions, ball: end.ball!.holder! }] };
    const m = planMotion(next, 0, 1);
    // The curved run of a and the long ball (its default curve) are the paths.
    expect(m.players.a).toEqual({ from: [20, 70], to: [20, 40], bend: 0.3 });
    expect(m.ball).toMatchObject({ fromHolder: 'gk', toHolder: 'b', bend: 0.18 });
  });
});

/**
 * Parity with the built-in and PePo content: for every step N (not followed by a cut), the places
 * stepEnd gives from step N's start and arrows are step N+1's for every player the arrows move and
 * for the ball, within planMotion's tolerance - except where the content draws on purpose what
 * arrows cannot say (listed below, with the reason).
 * @critical
 */
describe('stepEnd parity with the content (built-in + PePo)', () => {
  const pepo = (JSON.parse(readFileSync(path.join(process.cwd(), 'content/playbook/pepo-8v8.json'), 'utf8')) as { concepts: unknown[] }).concepts.map((raw) => {
    const v = validateConcept(raw);
    if (!v.ok) throw new Error(v.errors.join('; '));
    return v.concept;
  });
  const ALL: Concept[] = [...BUILT_IN_COLLECTIONS.flatMap((b) => b.concepts), ...pepo];

  /**
   * `<concept> s<N> <player | BALL>` where step N+1 differs from where the arrows lead, on purpose.
   * - TURNOVER: the next step shows the other team winning the ball (an interception, a tackle, a
   *   press that wins it): no arrow draws that, so "+" leaves the ball where the arrows take it and
   *   the coach moves it.
   * - PRESS AT A PLAYER: the content keeps the presser in place (the press marks the pressure); "+"
   *   moves the presser to the bar's end, beside the player, as the owner asked (2026-12-25).
   */
  const INTENDED = new Set([
    // TURNOVER
    'heti-takaisin s0 BALL', 'heti-takaisin s2 BALL', 'puolusta-1v1 s1 BALL', 'tiiviina-ja-yhdessa s0 BALL',
    'paine-tuki-tasapaino s4 BALL', 'hyokkaa-vai-turvaa s0 BALL', 'vastaprassi s0 BALL', 'vastaprassi s2 BALL',
    'prassataan-yhdessa s1 BALL', 'prassi s3 BALL', 'triggerit s1 BALL', 'triggerit-lisaa s2 BALL', 'tvplus s0 BALL',
    'tvmprassi s0 BALL', 'tvmprassi s0 5', 'tvmprassi s2 BALL',
    // PRESS AT A PLAYER
    'kolme-kahta-vastaan s1 a3', 'avaa-maalivahdilta s3 a6', 'hyokkaa-vai-turvaa s3 a6', 'kaanto s2 a8', 'tvmprassi s1 5',
  ]);

  it('the next step starts where the arrows lead, but for the listed cases', () => {
    const differs: string[] = [];
    let checked = 0;
    for (const c of ALL) {
      const side = new Map(c.players.map((p) => [p.id, p.side]));
      const radius = (id: string) => LINT_DISC_RADIUS[side.get(id) ?? 'us'];
      for (let i = 0; i + 1 < c.steps.length; i++) {
        if (c.steps[i + 1].cut) continue;
        const here = resolveStep(c, i);
        const next = resolveStep(c, i + 1);
        const end = stepEnd(here, here.arrows, radius);
        for (const [id, p] of Object.entries(end.positions)) {
          if (dist(p, here.positions[id]) < 0.01) continue;
          checked++;
          if (dist(p, next.positions[id]) > PATH_MATCH_TOLERANCE) differs.push(`${c.id} s${i} ${id}`);
        }
        if (end.ball && next.ball) {
          checked++;
          const same = end.ball.holder !== undefined && next.ball.holder !== undefined ? end.ball.holder === next.ball.holder : dist(end.ball.at, next.ball.at) <= PATH_MATCH_TOLERANCE;
          if (!same) differs.push(`${c.id} s${i} BALL`);
        }
      }
    }
    expect(checked).toBeGreaterThan(400);
    expect(differs.filter((k) => !INTENDED.has(k))).toEqual([]);
    // Every listed case still differs (a content fix takes it off the list).
    expect([...INTENDED].filter((k) => !differs.includes(k))).toEqual([]);
  });
});
