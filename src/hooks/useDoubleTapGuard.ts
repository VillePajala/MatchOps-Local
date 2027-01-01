import { useCallback, useLayoutEffect, useRef } from 'react';
import { SHEET_DOUBLE_TAP_MS } from '@/config/constants';

/**
 * Wraps what a tap does, so that the second half of a double tap does nothing: taps
 * within SHEET_DOUBLE_TAP_MS of the caller appearing, or of its `step` changing, are
 * ignored. For a sheet that comes up under the finger that opened it.
 */
export function useDoubleTapGuard(step?: string): (action: () => void) => void {
  const shownAtRef = useRef(0);
  useLayoutEffect(() => { shownAtRef.current = Date.now(); }, [step]);
  return useCallback((action) => {
    const shownFor = Date.now() - shownAtRef.current;
    if (shownFor >= 0 && shownFor < SHEET_DOUBLE_TAP_MS) return;
    action();
  }, []);
}
