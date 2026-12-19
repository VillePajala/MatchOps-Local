'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ACTIVE_TIME_LIMITS, pauseOverdue, waitingSince, type LiveActiveTime } from './activeTime';

/**
 * ONE "Värinä" switch for everything (r36 T32, owner 2026-12-19): the run's buzzes (a station
 * change, a block end, VAIHTO, a set start) and the one pause reminder, in a plan run and in the
 * stand-alone clock. navigator.vibrate needs no permission; where it is missing nothing happens.
 * No sound anywhere (owner).
 *
 * The run's bell and the clock's switch used to keep two keys. On the first read the clock's old
 * key is folded into the shared one: when the two differ, OFF wins (the coach turned it off once).
 */
export const VIBRATE_KEY = 'matchops.training.vibrate';
/** The stand-alone clock's own key before r36 ("Värinä, jos tauko venyy yli 2 minuutin"). */
export const OLD_CLOCK_VIBRATE_KEY = 'matchops.training.activeTime.vibrate';
const CHANGED_EVENT = 'matchops:vibrate';

export const VIBRATION = { rotation: [200], blockEnd: [250, 120, 250], rastiChange: [700, 200, 700], reminder: [200] } as const;

/** The shared setting (on by default), with the clock's old key folded in once. */
export function readVibrateSetting(): boolean {
  try {
    if (typeof window === 'undefined') return true;
    const store = window.localStorage;
    const shared = store.getItem(VIBRATE_KEY);
    const old = store.getItem(OLD_CLOCK_VIBRATE_KEY);
    if (old !== null) {
      const on = shared !== 'off' && old !== 'off';
      store.setItem(VIBRATE_KEY, on ? 'on' : 'off');
      store.removeItem(OLD_CLOCK_VIBRATE_KEY);
      return on;
    }
    return shared !== 'off';
  } catch {
    return true;
  }
}

export function useVibrationSetting(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(readVibrateSetting);
  useEffect(() => {
    const sync = () => setOn(readVibrateSetting());
    window.addEventListener(CHANGED_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(CHANGED_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  const set = useCallback((next: boolean) => {
    setOn(next);
    try {
      window.localStorage.setItem(VIBRATE_KEY, next ? 'on' : 'off');
      window.dispatchEvent(new Event(CHANGED_EVENT));
    } catch {
      // Storage unavailable: the choice holds for this view.
    }
  }, []);
  return [on, set];
}

export function vibrate(pattern: readonly number[]): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate([...pattern]);
  } catch {
    // Some browsers throw when vibration is blocked: never break the timer for it.
  }
}

/**
 * How late after the 3-minute mark the buzz may still come. The buzz needs the view open with the
 * screen on (navigator.vibrate and the timers stop in the background); reopening a view past the
 * mark shows only the orange line, with no catch-up buzz (logic review #6).
 */
const REMIND_WINDOW_MS = 10_000;

/**
 * ONE reminder (r36 T32): a short buzz once per pause that waits for the coach (their Tauko, a rasti
 * set start / change, the clock's wait) when it reaches PAUSE_REMIND_MS. Returns whether the pause
 * is overdue (the orange status line).
 */
export function usePauseReminder(live: LiveActiveTime | null, now: number, vibrateOn: boolean): boolean {
  const overdue = pauseOverdue(live, now);
  const since = overdue && live ? waitingSince(live) : null;
  const reminded = useRef<number | null>(null);
  useEffect(() => {
    if (since === null || reminded.current === since) return;
    reminded.current = since;
    if (vibrateOn && now - (since + ACTIVE_TIME_LIMITS.PAUSE_REMIND_MS) < REMIND_WINDOW_MS) vibrate(VIBRATION.reminder);
  }, [since, now, vibrateOn]);
  return overdue;
}
