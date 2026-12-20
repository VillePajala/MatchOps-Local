'use client';

import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

/**
 * Reorder a list by a drag handle (⋮⋮, phase 1 P: the session editor's rows),
 * on native pointer events - touch, pen and mouse alike, no library:
 * - a finger (touch, pen) has to press and HOLD the handle for HOLD_MS first
 *   (owner r24: scrolling the list over the handles grabbed a row and reordered
 *   by accident). The handle is `touch-action: pan-y`, so a finger that moves
 *   before the hold scrolls the list (the press is let go); once the hold has
 *   lifted the row, a non-passive touchmove keeps the page from scrolling. A
 *   mouse drags at once;
 * - the lifted row follows the finger; the rows it passes slide out of the way;
 *   letting go drops it there (`onMove(from, to)`), a pointercancel / lost
 *   capture / Escape puts it back;
 * - near the scrolling area's top or bottom edge the area scrolls along;
 * - the keyboard: ArrowUp / ArrowDown on the handle move the row one place
 *   (focus stays on its handle). Screen readers also get "Siirrä ylös / alas"
 *   buttons from the caller.
 * Rows are the list element's children marked `data-reorder-item`. During a
 * drag only DOM styles change (no React render per move); React re-renders
 * once, in the new order, on the drop.
 */

/** The dragged row's middle reaching another row's middle decides the new place (pure: unit-tested; the ends are reachable at the clamp). */
export function dropIndex(
  rects: readonly { top: number; height: number }[],
  from: number,
  delta: number,
): number {
  if (rects.length === 0) return from;
  const r = rects[from];
  const centre = r.top + r.height / 2 + delta;
  let to = from;
  for (let i = from - 1; i >= 0; i--) {
    if (centre <= rects[i].top + rects[i].height / 2) to = i;
    else break;
  }
  for (let i = from + 1; i < rects.length; i++) {
    if (centre >= rects[i].top + rects[i].height / 2) to = i;
    else break;
  }
  return to;
}

/** How far the other rows slide while one is dragged from `from` towards `to` (px; pure). */
export function shiftOf(index: number, from: number, to: number, size: number): number {
  if (to > from && index > from && index <= to) return -size;
  if (to < from && index < from && index >= to) return size;
  return 0;
}

/** How long a finger holds the handle before the row lifts (ms; owner r24 ~200-250). */
export const HOLD_MS = 220;
/** A finger that moves this far (px) before the hold is scrolling, not reordering. */
export const HOLD_SLOP_PX = 8;

const EDGE_PX = 56;
/**
 * r38 A27: the edge scroll ramps up. The speed grows with how deep the finger is in the edge zone and
 * with how long it has been there, capped per frame - a finger resting on the bottom bar carried a
 * row six places in half a second at the old flat 14 px a frame.
 */
const EDGE_SPEED_MAX = 7;
const EDGE_RAMP_MS = 600;
export function edgeScrollStep(distanceIntoZone: number, msInZone: number): number {
  if (distanceIntoZone <= 0) return 0;
  const depth = Math.min(1, distanceIntoZone / EDGE_PX);
  const time = Math.min(1, msInZone / EDGE_RAMP_MS);
  return Math.max(1, Math.round(EDGE_SPEED_MAX * depth * depth * time));
}

/** The nearest scrolling ancestor (the modal's body), or null for the page. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}

interface Drag {
  pointerId: number;
  from: number;
  to: number;
  startY: number;
  lastY: number;
  items: HTMLElement[];
  rects: { top: number; height: number }[];
  size: number;
  scroller: HTMLElement | null;
  startScroll: number;
  raf: number | null;
  /** When the finger entered the edge zone (the ramp's start), or null outside it. */
  edgeSince: number | null;
}

/** Styles of the row being dragged (it floats over the others). */
const LIFTED: Partial<CSSStyleDeclaration> = {
  position: 'relative',
  zIndex: '20',
  boxShadow: '0 12px 28px -8px rgb(2 6 23 / 0.85)',
  background: 'var(--color-surface-2)',
  transition: 'none',
};

/** A finger's press on a handle that has not lifted its row yet (HOLD_MS). */
interface Pending {
  pointerId: number;
  el: HTMLElement;
  index: number;
  x: number;
  y: number;
  lastY: number;
  timer: number;
}

/** What the handle element gets (spread it on a button). */
export type DragHandleProps = ReturnType<typeof useDragReorder>['handle'];

export function useDragReorder<L extends HTMLElement>({ count, onMove }: { count: number; onMove: (from: number, to: number) => void }) {
  const listRef = useRef<L | null>(null);
  const drag = useRef<Drag | null>(null);
  const pending = useRef<Pending | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const onMoveRef = useRef(onMove);
  const countRef = useRef(count);
  useEffect(() => {
    onMoveRef.current = onMove;
    countRef.current = count;
  }, [onMove, count]);

  const scrollTop = (d: Drag) => (d.scroller ? d.scroller.scrollTop : window.scrollY);

  const layout = useCallback((d: Drag) => {
    const first = d.rects[0];
    const last = d.rects[d.rects.length - 1];
    const own = d.rects[d.from];
    // The row stays within the list (the list clips its rows).
    const raw = d.lastY - d.startY + (scrollTop(d) - d.startScroll);
    const delta = Math.min(last.top + last.height - (own.top + own.height), Math.max(first.top - own.top, raw));
    d.to = dropIndex(d.rects, d.from, delta);
    d.items.forEach((el, i) => {
      el.style.transform = i === d.from ? `translateY(${delta}px)` : `translateY(${shiftOf(i, d.from, d.to, d.size)}px)`;
    });
  }, []);

  const dropPending = useCallback(() => {
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    window.clearTimeout(p.timer);
  }, []);

  const finish = useCallback((commit: boolean) => {
    dropPending();
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    if (d.raf !== null) cancelAnimationFrame(d.raf);
    d.items.forEach((el) => {
      el.style.transform = '';
      el.style.transition = '';
      el.style.position = '';
      el.style.zIndex = '';
      el.style.boxShadow = '';
      el.style.background = '';
    });
    setDragging(null);
    if (commit && d.to !== d.from) onMoveRef.current(d.from, d.to);
  }, [dropPending]);

  // Escape mid-drag puts the row back; an unmount mid-drag leaves no styles behind.
  useEffect(() => {
    if (dragging === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        finish(false);
      }
    };
    // On window, capturing: before the surface's own Escape (which would close it).
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [dragging, finish]);
  useEffect(() => () => finish(false), [finish]);
  // While a row is lifted the finger must not scroll the page (the handle allows pan-y so a scroll
  // that starts on it still works): a non-passive touchmove cancels the pan for that drag only.
  useEffect(() => {
    if (dragging === null) return;
    const stopPan = (e: TouchEvent) => {
      if (drag.current && e.cancelable) e.preventDefault();
    };
    window.addEventListener('touchmove', stopPan, { passive: false });
    return () => window.removeEventListener('touchmove', stopPan);
  }, [dragging]);

  /** Scroll along while the finger is near the area's edge (one frame loop per drag). */
  const startAutoScroll = useCallback(
    (d: Drag) => {
      const step = () => {
        d.raf = null;
        if (drag.current !== d) return;
        const box = d.scroller ? d.scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
        const intoTop = box.top + EDGE_PX - d.lastY;
        const intoBottom = d.lastY - (box.bottom - EDGE_PX);
        const into = Math.max(intoTop, intoBottom);
        if (into <= 0) {
          d.edgeSince = null;
          return;
        }
        const now = performance.now();
        if (d.edgeSince === null) d.edgeSince = now;
        const speed = edgeScrollStep(into, now - d.edgeSince);
        const dy = intoTop > 0 ? -speed : speed;
        if (d.scroller) d.scroller.scrollTop += dy;
        else window.scrollBy(0, dy);
        layout(d);
        d.raf = requestAnimationFrame(step);
      };
      if (d.raf === null) d.raf = requestAnimationFrame(step);
    },
    [layout],
  );

  /** Lifts row `index` under the handle `el`: the drag starts at `clientY`. False when the list has no such row. */
  const lift = useCallback(
    (el: HTMLElement, pointerId: number, index: number, clientY: number): boolean => {
      if (drag.current || !listRef.current) return false;
      const items = Array.from(listRef.current.children).filter(
        (child): child is HTMLElement => child instanceof HTMLElement && child.hasAttribute('data-reorder-item'),
      );
      if (!items[index]) return false;
      try {
        el.setPointerCapture?.(pointerId);
      } catch {
        // The pointer already ended (a hold that outlived its finger): nothing to capture, no drag.
        return false;
      }
      const rects = items.map((item) => {
        const r = item.getBoundingClientRect();
        return { top: r.top, height: r.height };
      });
      const next = index + 1 < rects.length ? rects[index + 1].top - (rects[index].top + rects[index].height) : 0;
      const scroller = scrollerOf(listRef.current);
      drag.current = {
        pointerId,
        from: index,
        to: index,
        startY: clientY,
        lastY: clientY,
        items,
        rects,
        size: rects[index].height + Math.max(0, next),
        scroller,
        startScroll: scroller ? scroller.scrollTop : window.scrollY,
        raf: null,
        edgeSince: null,
      };
      items.forEach((item, i) => {
        if (i === index) Object.assign(item.style, LIFTED);
        else item.style.transition = 'transform 150ms ease';
      });
      setDragging(index);
      return true;
    },
    [],
  );

  /** The row a handle belongs to: its `data-reorder-index`. */
  const indexOf = (el: HTMLElement): number => Number(el.dataset.reorderIndex ?? -1);

  /**
   * The handle's handlers, the same for every row: spread them on the handle
   * with `data-reorder-index={index}` (and `data-reorder-handle`).
   */
  const handle = useMemo(
    () => ({
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        const index = indexOf(e.currentTarget);
        if (e.button > 0 || drag.current || pending.current || !listRef.current || index < 0) return;
        if (e.pointerType === 'touch' || e.pointerType === 'pen') {
          // A finger: the row lifts only after a hold; a move before it is a scroll (r24).
          const el = e.currentTarget;
          const pointerId = e.pointerId;
          pending.current = {
            pointerId,
            el,
            index,
            x: e.clientX,
            y: e.clientY,
            lastY: e.clientY,
            timer: window.setTimeout(() => {
              const p = pending.current;
              if (!p || p.pointerId !== pointerId) return;
              pending.current = null;
              if (lift(p.el, p.pointerId, p.index, p.lastY)) navigator.vibrate?.(10);
            }, HOLD_MS),
          };
          return;
        }
        e.preventDefault();
        lift(e.currentTarget, e.pointerId, index, e.clientY);
      },
      onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
        const p = pending.current;
        if (p && e.pointerId === p.pointerId) {
          p.lastY = e.clientY;
          if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > HOLD_SLOP_PX) dropPending();
          return;
        }
        const d = drag.current;
        if (!d || e.pointerId !== d.pointerId) return;
        d.lastY = e.clientY;
        layout(d);
        startAutoScroll(d);
      },
      onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
        if (pending.current && e.pointerId === pending.current.pointerId) dropPending();
        if (drag.current && e.pointerId === drag.current.pointerId) finish(true);
      },
      // A pointercancel before the hold is the browser taking the scroll: the press is let go.
      onPointerCancel: () => finish(false),
      // The long press is ours: no context menu or text selection on the handle.
      onContextMenu: (e: React.MouseEvent<HTMLElement>) => e.preventDefault(),
      // Capture taken away without a pointerup (a system gesture, the handle leaving the page):
      // the row goes back - a drop is only ever the coach letting go.
      onLostPointerCapture: (e: React.PointerEvent<HTMLElement>) => {
        if (drag.current && e.pointerId === drag.current.pointerId) finish(false);
      },
      onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
        const dir = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
        if (!dir) return;
        e.preventDefault();
        const index = indexOf(e.currentTarget);
        const to = index + dir;
        if (index < 0 || to < 0 || to >= countRef.current) return;
        onMoveRef.current(index, to);
        // The moved row's handle keeps the focus at its new place.
        const list = listRef.current;
        requestAnimationFrame(() => list?.querySelector<HTMLElement>(`[data-reorder-handle][data-reorder-index="${to}"]`)?.focus());
      },
      'data-reorder-handle': '',
      style: { touchAction: 'pan-y', userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none' } as React.CSSProperties,
    }),
    [finish, layout, startAutoScroll, dropPending, lift],
  );

  return { listRef, handle, dragging };
}
