'use client';

/**
 * The long-press selection pattern (T28 "D", owner 2026-12-19): press a row for half a second and
 * ONE selection mode starts with that row ticked; the bottom bar then acts on the ticked rows.
 * Built for the practice editor first and kept generic, so the drill library and other lists can
 * use it later (the library part is postponed until after the Treenit release).
 *
 * - useSelection: the ticked ids and whether the mode is on; unticking the last row ends it
 *   (Gmail / Android). `start()` with no id starts it empty (the visible "Valitse" entry).
 * - useLongPress: delegated pointer handlers for a list. A press only counts on an item's own
 *   press area (`pressSelector`): drag handles, steppers and bins sit outside it, so they never
 *   start the mode. A move over `slop` px is a scroll and cancels the press. The click that follows
 *   a long press is swallowed, and only that click (see `onClickCapture`).
 * - SelectionHead: "✕ N valittu" (in the place of the list's own links, T36).
 * - SelectionBar: the caller's actions in one row; why an action is off is said when it is pressed.
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { HiXMark } from 'react-icons/hi2';

/** How long a press must last (ms). */
export const LONG_PRESS_MS = 500;
/** A finger that moves this far (px) is scrolling, not pressing. */
export const LONG_PRESS_SLOP_PX = 10;
/**
 * How long after the finger lifts the click of a long press may still arrive (ms). Browsers send it
 * right after pointerup; a later click is a new tap and must never be swallowed.
 */
const CLICK_AFTER_PRESS_MS = 400;

export interface Selection {
  active: boolean;
  picked: string[];
  /** Starts the mode, with `first` ticked when given. */
  start: (first?: string) => void;
  end: () => void;
  /** Ticks or unticks one id; unticking the last one ends the mode. */
  toggle: (id: string) => void;
}

export function useSelection(): Selection {
  const [active, setActive] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  // The ticks as last rendered: toggle decides from them whether the mode ends, outside the state
  // updater (an updater must stay free of side effects).
  const pickedRef = useRef(picked);
  useLayoutEffect(() => {
    pickedRef.current = picked;
  }, [picked]);
  const start = useCallback((first?: string) => {
    setPicked(first ? [first] : []);
    setActive(true);
  }, []);
  const end = useCallback(() => {
    setActive(false);
    setPicked([]);
  }, []);
  const toggle = useCallback((id: string) => {
    const p = pickedRef.current;
    const next = p.includes(id) ? p.filter((x) => x !== id) : [...p, id];
    pickedRef.current = next;
    setPicked(next);
    if (next.length === 0) setActive(false);
  }, []);
  return { active, picked, start, end, toggle };
}

export interface LongPressOptions {
  /** Whether a press may START the mode (the handlers stay attached so the press's click is still swallowed). */
  enabled: boolean;
  /** An item of the list (carries `idAttr`). */
  itemSelector: string;
  idAttr: string;
  /** The part of an item a press counts on (its picture and name). */
  pressSelector: string;
  onLongPress: (id: string) => void;
  delay?: number;
  slop?: number;
}

export interface LongPressHandlers {
  onPointerDown: (e: React.PointerEvent) => void;
  onPointerMove: (e: React.PointerEvent) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  onClickCapture: (e: React.MouseEvent) => void;
  onContextMenu: (e: React.MouseEvent) => void;
}

export function useLongPress({
  enabled,
  itemSelector,
  idAttr,
  pressSelector,
  onLongPress,
  delay = LONG_PRESS_MS,
  slop = LONG_PRESS_SLOP_PX,
}: LongPressOptions): LongPressHandlers {
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  /**
   * Set when a press fires: the click that ends that press is swallowed. `until` is open while the
   * finger is down and becomes "lift + CLICK_AFTER_PRESS_MS" when it lifts. Cleared by the next
   * press, by the click it swallows, or once it is stale - so a press that never produced a click
   * (Android's long-press gesture, a cancelled pointer) never eats a later tap or a keyboard Enter.
   */
  const swallow = useRef<{ until: number } | null>(null);
  // The latest props for the handlers and the timer (they outlive the render that made them).
  const enabledRef = useRef(enabled);
  const onLongPressRef = useRef(onLongPress);
  useLayoutEffect(() => {
    enabledRef.current = enabled;
    onLongPressRef.current = onLongPress;
  }, [enabled, onLongPress]);

  const cancelPress = useCallback(() => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  }, []);
  useEffect(() => cancelPress, [cancelPress]);

  const lift = useCallback(() => {
    cancelPress();
    if (swallow.current && swallow.current.until === Infinity) swallow.current = { until: Date.now() + CLICK_AFTER_PRESS_MS };
  }, [cancelPress]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      cancelPress();
      swallow.current = null;
      if (!enabledRef.current || e.button > 0 || e.isPrimary === false) return;
      const target = e.target as Element | null;
      if (!target?.closest?.(pressSelector)) return;
      const id = target.closest(itemSelector)?.getAttribute(idAttr);
      if (!id) return;
      press.current = {
        x: e.clientX,
        y: e.clientY,
        timer: setTimeout(() => {
          press.current = null;
          swallow.current = { until: Infinity };
          try {
            navigator.vibrate?.(15);
          } catch {
            // No haptics on this device: the tick shows the press.
          }
          onLongPressRef.current(id);
        }, delay),
      };
    },
    [cancelPress, delay, idAttr, itemSelector, pressSelector],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      const p = press.current;
      if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > slop) cancelPress();
    },
    [cancelPress, slop],
  );

  const onClickCapture = useCallback((e: React.MouseEvent) => {
    const s = swallow.current;
    if (!s) return;
    swallow.current = null;
    // A keyboard click (detail 0) never comes from the press; a stale flag is just dropped.
    if (e.detail === 0 || Date.now() > s.until) return;
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const onContextMenu = useCallback(
    (e: React.MouseEvent) => {
      // Android opens its own menu (or a text selection) on a long press: never on a press area.
      if (press.current || swallow.current || (e.target as Element | null)?.closest?.(pressSelector)) e.preventDefault();
    },
    [pressSelector],
  );

  return { onPointerDown, onPointerMove, onPointerUp: lift, onPointerCancel: lift, onClickCapture, onContextMenu };
}

/**
 * The selection's "✕ N valittu" (T36, owner 2026-12-20): it sits in the place of the list's own links
 * (the time card's "⚖ Jaa tasan · Valitse" row) while the mode is on, so nothing above the list
 * changes height. Not a live region: the caller keeps its live regions mounted all the time, so
 * the first count is read out too.
 */
export function SelectionHead({ countText, onEnd, endLabel }: { countText: string; onEnd: () => void; endLabel: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1 whitespace-nowrap" data-testid="selection-head">
      <button
        type="button"
        onClick={onEnd}
        aria-label={endLabel}
        className="-ml-2 flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
        data-testid="selection-end"
      >
        <HiXMark className="h-6 w-6" aria-hidden="true" />
      </button>
      <span className="truncate font-display text-[19px] font-bold tabular-nums text-ink" data-testid="selection-count">
        {countText}
      </span>
    </span>
  );
}

/**
 * The selection's bottom bar (T36): ONE row of the caller's actions, the same height as the bar it
 * replaces. Why an action is off is not a line here: the caller says it when the action is pressed
 * (a short note) and keeps it for screen readers (`reason`, `reasonId`: aria-describedby).
 */
export function SelectionBar({
  reason,
  reasonId,
  children,
  className = '',
}: {
  reason?: string | null;
  /** The id an action that is off points at with aria-describedby. */
  reasonId: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex items-center gap-2 ${className}`} data-testid="selection-bar">
      {reason && (
        <span id={reasonId} className="sr-only" data-testid="selection-reason">
          {reason}
        </span>
      )}
      {children}
    </div>
  );
}
