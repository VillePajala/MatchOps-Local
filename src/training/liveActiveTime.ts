import { useCallback, useEffect, useState } from 'react';
import { ACTIVE_TIME_LIMITS, parseLiveActiveTime, type LiveActiveTime } from './activeTime';

/*
 * Kept apart from the store hooks so the Treenit row can show a running
 * measurement without loading the data layer.
 */

// ---------------------------------------------------------------------------
// The live measurement on this device (localStorage, never synced)
// ---------------------------------------------------------------------------

export const ACTIVE_LIVE_KEY = 'matchops.training.activeTime.';
/** The stand-alone clock's slot (a practice's run uses its session id). */
export const ACTIVE_CLOCK_SLOT = 'clock';
export const ACTIVE_LIVE_EVENT = 'matchops:active-time';

export function readLiveActiveTime(slot: string, now: number = Date.now()): LiveActiveTime | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ACTIVE_LIVE_KEY + slot);
    const live = raw ? parseLiveActiveTime(JSON.parse(raw)) : null;
    if (live && now - live.startedAt > ACTIVE_TIME_LIMITS.LIVE_STALE_MS) {
      window.localStorage.removeItem(ACTIVE_LIVE_KEY + slot);
      return null;
    }
    return live;
  } catch {
    return null;
  }
}

export function writeLiveActiveTime(slot: string, live: LiveActiveTime | null): void {
  try {
    if (live) window.localStorage.setItem(ACTIVE_LIVE_KEY + slot, JSON.stringify(live));
    else window.localStorage.removeItem(ACTIVE_LIVE_KEY + slot);
  } catch {
    // Private mode / storage full: the measurement holds for this view. No change event (final
    // review N7): the views would re-read the store, find nothing and flip Aloita straight back.
    return;
  }
  try {
    window.dispatchEvent(new CustomEvent(ACTIVE_LIVE_EVENT, { detail: slot }));
  } catch {
    // No window events: other views catch up on their next render.
  }
}

/**
 * A live measurement kept in localStorage (it survives back, a reload and the
 * app closing), in sync between the views that show it (the Treenit row and
 * the clock).
 */
export function useLiveActiveTime(slot: string): [LiveActiveTime | null, (next: LiveActiveTime | null) => void] {
  const [live, setLive] = useState<LiveActiveTime | null>(() => readLiveActiveTime(slot));
  useEffect(() => {
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (!detail || detail === slot) setLive(readLiveActiveTime(slot));
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === ACTIVE_LIVE_KEY + slot) setLive(readLiveActiveTime(slot));
    };
    window.addEventListener(ACTIVE_LIVE_EVENT, onChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(ACTIVE_LIVE_EVENT, onChange);
      window.removeEventListener('storage', onStorage);
    };
  }, [slot]);
  const set = useCallback(
    (next: LiveActiveTime | null) => {
      setLive(next);
      writeLiveActiveTime(slot, next);
    },
    [slot],
  );
  return [live, set];
}
