import { useCallback, useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import { useKeyboardInset } from '@/hooks/useKeyboardInset';

/** Clear space kept above the field and below the list. */
const MARGIN_PX = 8;
/** Even with no room at all the list keeps about two rows to scroll in. */
const MIN_LIST_PX = 96;

/** The nearest ancestor that scrolls vertically (or would, with more in it). */
function scrollContainerOf(element: HTMLElement): HTMLElement | null {
  for (let el = element.parentElement; el; el = el.parentElement) {
    const { overflowY } = getComputedStyle(el);
    if (overflowY === 'auto' || overflowY === 'scroll') return el;
  }
  return null;
}

/** The part of the container that can be seen, above the keyboard. */
function visibleSpan(container: HTMLElement | null): { top: number; bottom: number } {
  const vv = window.visualViewport;
  const top = vv?.offsetTop ?? 0;
  const bottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  if (!container) return { top, bottom };
  const box = container.getBoundingClientRect();
  return { top: Math.max(top, box.top), bottom: Math.min(bottom, box.bottom) };
}

export interface ListInView {
  /** Cap for the list's height (it scrolls inside); undefined while closed. */
  maxHeight: number | undefined;
  /**
   * Height for an empty block after the list. Near the end of a form there is
   * nothing further to scroll to, so the field could not rise above the
   * keyboard without it.
   */
  spacerHeight: number;
}

/**
 * Keeps a field's suggestion list in sight above the phone's keyboard. When the
 * list opens or changes length, and when the keyboard comes up, the field is
 * scrolled up inside its own scroll container until the list fits (never so
 * far that the field itself leaves the view), and the list is capped to
 * whatever is still visible. Scrolling by hand afterwards only moves the cap.
 *
 * @param fieldRef  the label and input the list belongs to
 * @param listRef   the list; it hangs below the field, out of the flow
 * @param rowCount  rows in the list; 0 = closed
 */
export function useListInView(
  fieldRef: RefObject<HTMLElement | null>,
  listRef: RefObject<HTMLElement | null>,
  rowCount: number,
): ListInView {
  const keyboardInset = useKeyboardInset();
  const isOpen = rowCount > 0;
  const [maxHeight, setMaxHeight] = useState<number>();
  const [spacerHeight, setSpacerHeight] = useState(0);
  if (!isOpen && spacerHeight !== 0) setSpacerHeight(0); // the next opening starts over

  const updateCap = useCallback(() => {
    const list = listRef.current;
    if (!list) return;
    const { bottom } = visibleSpan(scrollContainerOf(list));
    setMaxHeight(Math.max(MIN_LIST_PX, Math.floor(bottom - MARGIN_PX - list.getBoundingClientRect().top)));
  }, [listRef]);

  useLayoutEffect(() => {
    const list = listRef.current;
    const field = fieldRef.current;
    if (!isOpen || !list || !field) return;
    const container = scrollContainerOf(list);
    if (container) {
      const visible = visibleSpan(container);
      // scrollHeight: the whole list, also while it is capped.
      const listBottom = list.getBoundingClientRect().top + list.scrollHeight;
      // Up as far as the list needs, but the field stays in view; a field that
      // was already partly above the view comes back down.
      const wanted = Math.ceil(
        Math.min(
          Math.max(0, listBottom - (visible.bottom - MARGIN_PX)),
          field.getBoundingClientRect().top - (visible.top + MARGIN_PX),
        ),
      );
      if (wanted !== 0) {
        const before = container.scrollTop;
        container.scrollTop = before + wanted;
        const missing = Math.ceil(wanted - (container.scrollTop - before));
        // Grows until the field gets there; this effect runs again after each step.
        // Never more than a screenful, whatever the container does with the scroll.
        if (missing > 1) setSpacerHeight((height) => Math.min(window.innerHeight, height + missing));
      }
    }
    updateCap();
  }, [isOpen, rowCount, keyboardInset, spacerHeight, fieldRef, listRef, updateCap]);

  useEffect(() => {
    if (!isOpen) return;
    const container = listRef.current ? scrollContainerOf(listRef.current) : null;
    container?.addEventListener('scroll', updateCap, { passive: true });
    window.addEventListener('resize', updateCap);
    return () => {
      container?.removeEventListener('scroll', updateCap);
      window.removeEventListener('resize', updateCap);
    };
  }, [isOpen, listRef, updateCap]);

  return { maxHeight: isOpen ? maxHeight : undefined, spacerHeight };
}

export default useListInView;
