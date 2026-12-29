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

/**
 * Whether this browser can vibrate at all. Safari on iPhone (any iOS version,
 * also as a home-screen app) has no navigator.vibrate, so the switches are hidden
 * there instead of pretending to work. Feature detection, not the user agent.
 */
export function canVibrate(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
}

export function vibrate(pattern: readonly number[]): void {
  try {
    if (canVibrate()) navigator.vibrate([...pattern]);
  } catch {
    // Some browsers throw when vibration is blocked: never break the timer for it.
  }
}

/**
 * How late after the 3-minute mark the buzz may still come. The buzz needs the view open with the
 * screen on (navigator.vibrate and the timers stop in the background); reopening a view past the
 * mark shows only the orange line, with no catch-up buzz (logic review #6).
 */
/** The pauses already reminded of (this tab): a remount of the card never buzzes the same pause again. */
const REMINDED_KEY = 'matchops.training.reminded';
const REMINDED_KEEP = 20;

function remindedKeys(): string[] {
  try {
    const raw = window.sessionStorage.getItem(REMINDED_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((k): k is string => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

/** Marks a pause reminded; false when it already was (another mount of the card got there first). */
function markReminded(key: string): boolean {
  const list = remindedKeys();
  if (list.includes(key)) return false;
  try {
    window.sessionStorage.setItem(REMINDED_KEY, JSON.stringify([...list, key].slice(-REMINDED_KEEP)));
  } catch {
    // Storage unavailable: the reminder still buzzes once for this mount.
  }
  return true;
}

/**
 * ONE reminder (r36 T32): a short buzz once per pause that waits for the coach (their Tauko, a rasti
 * set start / change, the clock's wait) when it reaches PAUSE_REMIND_MS. Returns whether the pause
 * is overdue (the orange status line).
 *
 * The buzz comes only when this view sees the pause cross the mark (it was open and under 3 min
 * before): a card opened on an already overdue pause shows the orange line but does not buzz (no
 * catch-up). Which pauses were reminded is kept in sessionStorage (by the run and the pause's
 * start), so closing and reopening the card never buzzes the same pause twice (verifier, r36).
 */
export function usePauseReminder(live: LiveActiveTime | null, now: number, vibrateOn: boolean): boolean {
  const overdue = pauseOverdue(live, now);
  const since = live ? waitingSince(live) : null;
  // The pause this mount saw still under the mark: only its crossing buzzes.
  const seenUnder = useRef<number | null>(null);
  useEffect(() => {
    if (since === null || !live) return;
    if (!overdue) {
      seenUnder.current = since;
      return;
    }
    const key = `${live.sessionId ?? live.source}:${since}`;
    const crossedHere = seenUnder.current === since;
    seenUnder.current = null;
    if (!markReminded(key)) return;
    if (crossedHere && vibrateOn) vibrate(VIBRATION.reminder);
  }, [since, overdue, live, vibrateOn]);
  return overdue;
}
