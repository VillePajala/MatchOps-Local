'use client';

import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

/**
 * Reorder a list by a drag handle (⋮⋮, phase 1 P: the session editor's rows),
 * on native pointer events - touch, pen and mouse alike, no library:
 * - the handle (touch-action: none) is pressed and the row follows the finger;
 *   the rows it passes slide out of the way; letting go drops it there
 *   (`onMove(from, to)`), a pointercancel / lost capture / Escape puts it back;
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

const EDGE_PX = 56;
const EDGE_SPEED = 14;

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
}

/** Styles of the row being dragged (it floats over the others). */
const LIFTED: Partial<CSSStyleDeclaration> = {
  position: 'relative',
  zIndex: '20',
  boxShadow: '0 12px 28px -8px rgb(2 6 23 / 0.85)',
  background: 'var(--color-surface-2)',
  transition: 'none',
};

/** What the handle element gets (spread it on a button). */
export type DragHandleProps = ReturnType<typeof useDragReorder>['handle'];

export function useDragReorder<L extends HTMLElement>({ count, onMove }: { count: number; onMove: (from: number, to: number) => void }) {
  const listRef = useRef<L | null>(null);
  const drag = useRef<Drag | null>(null);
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

  const finish = useCallback((commit: boolean) => {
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
  }, []);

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

  /** Scroll along while the finger is near the area's edge (one frame loop per drag). */
  const startAutoScroll = useCallback(
    (d: Drag) => {
      const step = () => {
        d.raf = null;
        if (drag.current !== d) return;
        const box = d.scroller ? d.scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
        const dy = d.lastY < box.top + EDGE_PX ? -EDGE_SPEED : d.lastY > box.bottom - EDGE_PX ? EDGE_SPEED : 0;
        if (dy === 0) return;
        if (d.scroller) d.scroller.scrollTop += dy;
        else window.scrollBy(0, dy);
        layout(d);
        d.raf = requestAnimationFrame(step);
      };
      if (d.raf === null) d.raf = requestAnimationFrame(step);
    },
    [layout],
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
        if (e.button > 0 || drag.current || !listRef.current || index < 0) return;
        const items = Array.from(listRef.current.children).filter(
          (el): el is HTMLElement => el instanceof HTMLElement && el.hasAttribute('data-reorder-item'),
        );
        if (!items[index]) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        const rects = items.map((el) => {
          const r = el.getBoundingClientRect();
          return { top: r.top, height: r.height };
        });
        const next = index + 1 < rects.length ? rects[index + 1].top - (rects[index].top + rects[index].height) : 0;
        const scroller = scrollerOf(listRef.current);
        drag.current = {
          pointerId: e.pointerId,
          from: index,
          to: index,
          startY: e.clientY,
          lastY: e.clientY,
          items,
          rects,
          size: rects[index].height + Math.max(0, next),
          scroller,
          startScroll: scroller ? scroller.scrollTop : window.scrollY,
          raf: null,
        };
        items.forEach((el, i) => {
          if (i === index) Object.assign(el.style, LIFTED);
          else el.style.transition = 'transform 150ms ease';
        });
        setDragging(index);
      },
      onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
        const d = drag.current;
        if (!d || e.pointerId !== d.pointerId) return;
        d.lastY = e.clientY;
        layout(d);
        startAutoScroll(d);
      },
      onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
        if (drag.current && e.pointerId === drag.current.pointerId) finish(true);
      },
      onPointerCancel: () => finish(false),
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
      style: { touchAction: 'none' } as React.CSSProperties,
    }),
    [finish, layout, startAutoScroll],
  );

  return { listRef, handle, dragging };
}
