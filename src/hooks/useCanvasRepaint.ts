'use client';

/**
 * Repaints a static canvas after the browser may have thrown its pixels away.
 *
 * Chrome on Android (and so the Play Store TWA) keeps 2D canvases on the GPU.
 * When the app sits in the background, the GPU memory can be reclaimed: the
 * canvas fires `contextlost`, comes back blank, and later fires
 * `contextrestored`. A canvas painted ONCE (the grass and lines under the
 * playbook pitch, drill diagrams and the planner) then stays flat green until
 * something changes its size - the owner-reported "pitch lines vanish after
 * background" bug.
 *
 * This hook repaints the canvas:
 *  - on the canvas's own `contextrestored` (the browser default restores the
 *    context; `contextlost` is NOT preventDefault-ed - that would opt out of
 *    restoration),
 *  - when the page becomes visible again (`visibilitychange`), on a bfcache
 *    `pageshow`, on a window `focus` that follows a hidden period, and on the
 *    app's own `app-resume` event (useAppResume) - some Android restore paths
 *    never fire `contextrestored` or `visibilitychange`.
 * Each trigger repaints after a double requestAnimationFrame (layout settled)
 * and once more ~300 ms later (a late WebView restore can overwrite the first
 * paint) - the same schedule SoccerField uses. A new trigger replaces a
 * pending one, so bursts (visibilitychange + pageshow + app-resume) never
 * stack repaints.
 *
 * `paint` is read through a ref: pass the latest closure every render, no
 * memoisation needed, and a pending repaint always uses the newest props.
 */
import { useEffect, useRef, type RefObject } from 'react';
import logger from '@/utils/logger';

/** Delay of the second, late repaint after a resume/restore trigger. */
export const CANVAS_REPAINT_LATE_MS = 300;

export interface CanvasRepaintOptions {
  /**
   * Runs right before each resume repaint (e.g. to clear a "same size as last
   * paint" memo so the repaint is not skipped). Not called for paints the
   * component does itself.
   */
  onBeforeRepaint?: () => void;
}

export function useCanvasRepaint(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  paint: () => void,
  options: CanvasRepaintOptions = {},
): void {
  const paintRef = useRef(paint);
  const beforeRef = useRef(options.onBeforeRepaint);
  // Keep the latest callbacks without re-subscribing the listeners.
  useEffect(() => {
    paintRef.current = paint;
    beforeRef.current = options.onBeforeRepaint;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const canvas = canvasRef.current;

    let rafId1: number | null = null;
    let rafId2: number | null = null;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    // True between going hidden and the next resume trigger, so a plain
    // focus (no background period) does not repaint.
    let wasHidden = false;

    const runPaint = () => {
      try {
        beforeRef.current?.();
        paintRef.current();
      } catch (error) {
        logger.error('[useCanvasRepaint] Repaint failed:', error);
      }
    };

    const cancelPending = () => {
      if (rafId1 !== null) cancelAnimationFrame(rafId1);
      if (rafId2 !== null) cancelAnimationFrame(rafId2);
      if (timeoutId !== null) clearTimeout(timeoutId);
      rafId1 = rafId2 = null;
      timeoutId = null;
    };

    const scheduleRepaint = () => {
      // A newer trigger supersedes a pending one: at most one double-rAF
      // repaint and one late repaint are ever queued.
      cancelPending();
      rafId1 = requestAnimationFrame(() => {
        rafId1 = null;
        rafId2 = requestAnimationFrame(() => {
          rafId2 = null;
          runPaint();
        });
      });
      timeoutId = setTimeout(() => {
        timeoutId = null;
        runPaint();
      }, CANVAS_REPAINT_LATE_MS);
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        wasHidden = true;
        return;
      }
      wasHidden = false;
      scheduleRepaint();
    };
    const handlePageShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      wasHidden = false;
      scheduleRepaint();
    };
    const handleFocus = () => {
      // Plain focus (desktop alt-tab) is not a reason to repaint - only a
      // focus after a real background period.
      if (document.hidden || !wasHidden) return;
      wasHidden = false;
      scheduleRepaint();
    };
    const handleAppResume = () => {
      wasHidden = false;
      scheduleRepaint();
    };

    canvas?.addEventListener('contextrestored', scheduleRepaint);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('app-resume', handleAppResume);
    return () => {
      canvas?.removeEventListener('contextrestored', scheduleRepaint);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('app-resume', handleAppResume);
      cancelPending();
    };
  }, [canvasRef]);
}
