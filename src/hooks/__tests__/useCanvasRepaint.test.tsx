/**
 * useCanvasRepaint: static canvases (pitch grass and lines) repaint after the
 * browser drops their pixels - canvas context restored, or the app returning
 * from the background - after a double rAF and again CANVAS_REPAINT_LATE_MS
 * later, without stacking repaints, and with every listener removed on unmount.
 */
import React, { useRef } from 'react';
import { render, act } from '@testing-library/react';
import logger from '@/utils/logger';
import { useCanvasRepaint, CANVAS_REPAINT_LATE_MS } from '../useCanvasRepaint';

const FRAME_MS = 16;

function Harness({ paint, onBeforeRepaint }: { paint: () => void; onBeforeRepaint?: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useCanvasRepaint(ref, paint, { onBeforeRepaint });
  return <canvas ref={ref} data-testid="c" />;
}

const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
};

describe('useCanvasRepaint', () => {
  const originalHidden = Object.getOwnPropertyDescriptor(document, 'hidden');

  beforeEach(() => {
    jest.useFakeTimers();
    setHidden(false);
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    if (originalHidden) Object.defineProperty(document, 'hidden', originalHidden);
    else delete (document as unknown as Record<string, unknown>).hidden;
  });

  /** Two animation frames, then the late pass. */
  const flushRepaints = () => {
    act(() => {
      jest.advanceTimersByTime(FRAME_MS * 3);
    });
  };
  const flushLate = () => {
    act(() => {
      jest.advanceTimersByTime(CANVAS_REPAINT_LATE_MS);
    });
  };

  /**
   * Chrome dropped the GPU canvas and restored its context: repaint.
   * @critical - the "pitch lines vanish after background" bug
   */
  it('repaints after the canvas context is restored (double rAF, then the late pass)', () => {
    const paint = jest.fn();
    const { getByTestId } = render(<Harness paint={paint} />);
    expect(paint).not.toHaveBeenCalled();

    act(() => {
      getByTestId('c').dispatchEvent(new Event('contextrestored'));
    });
    expect(paint).not.toHaveBeenCalled(); // waits for layout to settle
    flushRepaints();
    expect(paint).toHaveBeenCalledTimes(1);
    flushLate();
    expect(paint).toHaveBeenCalledTimes(2);
  });

  /**
   * @critical - returning from the background repaints even with no context event
   */
  it('repaints when the page becomes visible after being hidden', () => {
    const paint = jest.fn();
    render(<Harness paint={paint} />);

    setHidden(true);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    flushRepaints();
    flushLate();
    expect(paint).not.toHaveBeenCalled(); // going hidden alone never paints

    setHidden(false);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    flushRepaints();
    flushLate();
    expect(paint).toHaveBeenCalledTimes(2);
  });

  it('repaints on app-resume and on a persisted pageshow, but not on a plain focus', () => {
    const paint = jest.fn();
    render(<Harness paint={paint} />);

    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    flushRepaints();
    flushLate();
    expect(paint).not.toHaveBeenCalled();

    act(() => {
      window.dispatchEvent(new Event('app-resume'));
    });
    flushRepaints();
    flushLate();
    expect(paint).toHaveBeenCalledTimes(2);

    const pageshow = new Event('pageshow') as PageTransitionEvent;
    Object.defineProperty(pageshow, 'persisted', { value: true });
    act(() => {
      window.dispatchEvent(pageshow);
    });
    flushRepaints();
    flushLate();
    expect(paint).toHaveBeenCalledTimes(4);
  });

  /**
   * @edge-case - a focus that FOLLOWS a hidden period is a resume path
   */
  it('repaints on a focus that follows a hidden period', () => {
    const paint = jest.fn();
    render(<Harness paint={paint} />);
    setHidden(true);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    setHidden(false); // became visible without a visibilitychange
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    flushRepaints();
    flushLate();
    expect(paint).toHaveBeenCalledTimes(2);
  });

  /**
   * @edge-case - resume fires several events at once; they must not stack
   */
  it('does not stack repaints when several triggers fire together', () => {
    const paint = jest.fn();
    const before = jest.fn();
    const { getByTestId } = render(<Harness paint={paint} onBeforeRepaint={before} />);

    setHidden(true);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    setHidden(false);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('app-resume'));
      getByTestId('c').dispatchEvent(new Event('contextrestored'));
    });
    flushRepaints();
    flushLate();
    flushLate();
    // One double-rAF repaint + one late repaint, not three of each.
    expect(paint).toHaveBeenCalledTimes(2);
    // The memo reset runs right before each repaint it is meant to un-skip.
    expect(before).toHaveBeenCalledTimes(2);
    expect(before.mock.invocationCallOrder[0]).toBeLessThan(paint.mock.invocationCallOrder[0]);
    expect(before.mock.invocationCallOrder[1]).toBeLessThan(paint.mock.invocationCallOrder[1]);
    expect(before.mock.invocationCallOrder[1]).toBeGreaterThan(paint.mock.invocationCallOrder[0]);
  });

  it('uses the latest paint callback', () => {
    const first = jest.fn();
    const second = jest.fn();
    const { rerender } = render(<Harness paint={first} />);
    rerender(<Harness paint={second} />);
    act(() => {
      window.dispatchEvent(new Event('app-resume'));
    });
    flushRepaints();
    flushLate();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(2);
  });

  /**
   * @critical - no leaked listeners or pending repaints after unmount
   */
  it('removes every listener and pending repaint on unmount', () => {
    const paint = jest.fn();
    const docRemove = jest.spyOn(document, 'removeEventListener');
    const winRemove = jest.spyOn(window, 'removeEventListener');
    const { getByTestId, unmount } = render(<Harness paint={paint} />);
    const canvas = getByTestId('c');
    const canvasRemove = jest.spyOn(canvas, 'removeEventListener');

    act(() => {
      window.dispatchEvent(new Event('app-resume'));
    });
    unmount();

    expect(canvasRemove).toHaveBeenCalledWith('contextrestored', expect.any(Function));
    expect(docRemove).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    const removed = winRemove.mock.calls.map((c) => c[0]);
    expect(removed).toEqual(expect.arrayContaining(['pageshow', 'focus', 'app-resume']));

    // The repaint queued before unmount is cancelled, and events no longer reach it.
    flushRepaints();
    flushLate();
    act(() => {
      canvas.dispatchEvent(new Event('contextrestored'));
      window.dispatchEvent(new Event('app-resume'));
    });
    flushRepaints();
    flushLate();
    expect(paint).not.toHaveBeenCalled();

    docRemove.mockRestore();
    winRemove.mockRestore();
  });

  /**
   * @edge-case - a throwing paint is logged, not propagated into the event loop
   */
  it('logs (does not throw) when a repaint fails', () => {
    const errorSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});
    const paint = jest.fn(() => {
      throw new Error('boom');
    });
    render(<Harness paint={paint} />);
    act(() => {
      window.dispatchEvent(new Event('app-resume'));
    });
    expect(() => flushRepaints()).not.toThrow();
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
