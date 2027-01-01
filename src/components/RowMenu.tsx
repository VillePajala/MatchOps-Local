'use client';

import React, { useCallback, useState } from 'react';
import { popoverMenuStyle } from '@/styles/modalStyles';

/** Kept free between the menu and the edge of what it has to fit in (px). */
const EDGE = 8;
/** Never lower than this, so that there is always something to scroll (px). */
const MIN_HEIGHT = 96;

/** The part of the screen in which `el` can be seen: the window, cut by every scrolling or clipping box around it. */
function visibleBand(el: HTMLElement): { top: number; bottom: number } {
  let top = 0;
  let bottom = window.innerHeight;
  for (let box = el.parentElement; box && box !== document.body; box = box.parentElement) {
    if (!/auto|scroll|hidden|clip/.test(getComputedStyle(box).overflowY)) continue;
    const r = box.getBoundingClientRect();
    top = Math.max(top, r.top);
    bottom = Math.min(bottom, r.bottom);
  }
  return { top, bottom };
}

/**
 * A list row's ⋮ menu. Rendered right after its button, inside the button's `relative` wrapper.
 *
 * It measures itself when it opens (an estimate was wrong as soon as the menu had four rows or the
 * text was large): under the button when it fits there, else on the side with more room, and never
 * taller than that room - then it scrolls inside, so every entry can be reached.
 */
export default function RowMenu({ children, ...rest }: Omit<React.HTMLAttributes<HTMLDivElement>, 'className' | 'style'>) {
  const [place, setPlace] = useState<{ up: boolean; maxHeight?: number }>({ up: false });

  // Called as the menu appears, before it is painted, so it never shows in the wrong place.
  const measure = useCallback((menu: HTMLDivElement | null) => {
    const anchor = menu?.parentElement;
    if (!menu || !anchor) return;
    const button = anchor.getBoundingClientRect();
    const band = visibleBand(anchor);
    const below = band.bottom - button.bottom - EDGE;
    const above = button.top - band.top - EDGE;
    const up = menu.offsetHeight > below && above > below;
    setPlace({ up, maxHeight: Math.max(MIN_HEIGHT, Math.floor(up ? above : below)) });
  }, []);

  return (
    <div
      ref={measure}
      {...rest}
      className={`${popoverMenuStyle} overflow-y-auto! overscroll-contain ${place.up ? 'bottom-full mb-1' : 'top-full mt-1'}`}
      style={{ maxHeight: place.maxHeight }}
    >
      {children}
    </div>
  );
}
