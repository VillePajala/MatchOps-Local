'use client';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { HiXMark } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import type { GameType } from '@/types/game';
import DrillDiagramBoard from './DrillDiagramBoard';
import { diagramAspect } from './diagram';
import type { DrillDiagram } from './types';

/**
 * The drill picture over the whole screen (plan section 13.7 #21): the editor
 * and a read-only view share this shell. It follows the phone's orientation
 * and never locks it: portrait puts the pitch across the width with the tools
 * below it, landscape puts the pitch over the height with the tools at the
 * side. Turning the phone changes only the layout (the drawing lives in the
 * editor's state, not here).
 *
 * - An overlay of its own (no form, no app chrome), inside the safe-area
 *   insets, rendered into <body>.
 * - "Done" / the close button, Escape and the phone's back button close it:
 *   back is one history entry (useModalHardwareBack), so it closes only this
 *   layer and never leaves the drill editor underneath.
 * - The real Fullscreen API is a progressive enhancement: asked for on open
 *   where the browser has it, left on close. Without it (iOS Safari, a TWA
 *   that refuses) the overlay works the same. When the browser leaves its
 *   full screen by itself (Android back in full screen) the overlay closes
 *   too, so one back is enough.
 */

/** Landscape by the CSS media query (falls back to comparing the sides). */
function isLandscapeNow(): boolean {
  if (typeof window === 'undefined') return false;
  const mq = typeof window.matchMedia === 'function' ? window.matchMedia('(orientation: landscape)') : null;
  return mq ? mq.matches : window.innerWidth > window.innerHeight;
}

/** The orientation, following the phone: the media query's change event and resizes. */
export function useLandscape(): boolean {
  const [landscape, setLandscape] = useState(isLandscapeNow);
  useEffect(() => {
    const update = () => setLandscape(isLandscapeNow());
    const mq = typeof window.matchMedia === 'function' ? window.matchMedia('(orientation: landscape)') : null;
    mq?.addEventListener?.('change', update);
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      mq?.removeEventListener?.('change', update);
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);
  return landscape;
}

/**
 * The size of an element, kept up to date (ResizeObserver and window resizes).
 * A callback ref: the element may mount later than the component (the overlay opens).
 */
export function useElementSize<E extends HTMLElement>(): [(el: E | null) => void, { w: number; h: number }] {
  const [node, setNode] = useState<E | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    if (!node) return;
    const measure = () => setSize((s) => (s.w === node.clientWidth && s.h === node.clientHeight ? s : { w: node.clientWidth, h: node.clientHeight }));
    measure();
    window.addEventListener('resize', measure);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(node);
    return () => {
      window.removeEventListener('resize', measure);
      ro?.disconnect();
    };
  }, [node]);
  return [setNode, size];
}

/**
 * The board's size on the full screen (plan section 13.8 #23).
 *
 * `width` / `height` are the board's OWN size (the drawing's width : height
 * stays the area's aspect). `turned` says the DISPLAY is turned 90 degrees
 * clockwise so the board's long side lies along the screen's long side: a half
 * pitch (wider than long) on a portrait phone, a full pitch (longer than wide)
 * on a landscape one. A square board never turns. The decision follows the
 * orientation only - never the slot's momentary size - so opening the
 * selection panel cannot flip the picture, and turning the phone changes the
 * display, never the drawing. `boxW` / `boxH` are the screen box it takes.
 */
export interface BoardFit {
  width: number;
  height: number;
  turned: boolean;
  boxW: number;
  boxH: number;
}

/** Turn the display when the board's long side runs across the screen's long side. */
export const shouldTurnBoard = (aspect: number, landscape: boolean): boolean =>
  Math.abs(aspect - 1) > 0.05 && (landscape ? aspect < 1 : aspect > 1);

/**
 * The largest board of this aspect (width / height) that fits the slot, turned
 * when `turn` allows it and the orientation calls for it. Without a measured
 * slot the board is `fallbackW` wide and not turned.
 */
export function fitBoard(
  slot: { w: number; h: number },
  aspect: number,
  fallbackW: number,
  turn?: { landscape: boolean },
): BoardFit {
  const measured = slot.w > 0 && slot.h > 0;
  const turned = measured && !!turn && shouldTurnBoard(aspect, turn.landscape);
  // Turned, the board's width runs down the slot and its height across it.
  const w = !measured ? fallbackW : turned ? Math.min(slot.h, slot.w * aspect) : Math.min(slot.w, slot.h * aspect);
  const width = Math.max(120, Math.floor(w));
  const height = Math.round(width / aspect);
  return turned ? { width, height, turned, boxW: height, boxH: width } : { width, height, turned, boxW: width, boxH: height };
}

/**
 * A point on the screen box (pixels from its top-left) to the board's own
 * pixels. Turned 90 degrees clockwise, the board's top edge runs down the
 * box's right side: box (x, y) = (H - by, bx), so bx = y and by = H - x, where
 * H (the board's height) is the box's width. Distances are kept, so the drag
 * threshold and the hit radii need no change.
 */
export function boxToBoard(x: number, y: number, boxW: number, boxH: number, turned: boolean): { x: number; y: number; w: number; h: number } {
  return turned ? { x: y, y: boxW - x, w: boxH, h: boxW } : { x, y, w: boxW, h: boxH };
}

/** The CSS that turns a board W x H into its box (top-left origin, clockwise). */
export const turnedBoardStyle = (boardH: number): React.CSSProperties => ({
  position: 'absolute',
  left: 0,
  top: 0,
  transformOrigin: '0 0',
  transform: `translate(${boardH}px, 0) rotate(90deg)`,
});

/**
 * The keyboard's arrow keys move what the user sees: on a turned board the
 * screen's right is the board's up (by = H - x), the screen's down the board's right.
 */
export function turnedNudge(dx: number, dy: number, turned: boolean): [number, number] {
  return turned ? [dy, 0 - dx || 0] : [dx, dy];
}

type FullscreenDoc = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> | void };
type FullscreenEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };

const fullscreenElement = (): Element | null => {
  const d = document as FullscreenDoc;
  return d.fullscreenElement ?? d.webkitFullscreenElement ?? null;
};

/** Ask the browser for its full screen (a nicety: never required, failures ignored). */
function enterBrowserFullscreen(): boolean {
  const el = document.documentElement as FullscreenEl;
  const request = el.requestFullscreen?.bind(el) ?? el.webkitRequestFullscreen?.bind(el);
  if (!request || fullscreenElement()) return false;
  try {
    const result = request();
    if (result && typeof (result as Promise<void>).catch === 'function') (result as Promise<void>).catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}

function leaveBrowserFullscreen(): void {
  if (!fullscreenElement()) return;
  const d = document as FullscreenDoc;
  const exit = d.exitFullscreen?.bind(d) ?? d.webkitExitFullscreen?.bind(d);
  try {
    const result = exit?.();
    if (result && typeof (result as Promise<void>).catch === 'function') (result as Promise<void>).catch(() => undefined);
  } catch {
    // Already left: nothing to do.
  }
}

/**
 * The overlay's lifetime: back / Escape close it, the browser's full screen
 * comes and goes with it. `escape` false stands Escape down while a sheet
 * over the overlay owns the key.
 */
function useFullscreenLifetime(onClose: () => void, escape: boolean) {
  const closeRef = useRef(onClose);
  useLayoutEffect(() => {
    closeRef.current = onClose;
  });
  useEscapeToClose(true, () => closeRef.current(), escape);
  useModalHardwareBack(true, () => {
    closeRef.current();
    return false;
  });
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const asked = enterBrowserFullscreen();
    let entered = false;
    const onChange = () => {
      if (fullscreenElement()) entered = true;
      // The browser left its full screen by itself (e.g. Android back): close with it.
      else if (entered) closeRef.current();
    };
    if (asked) {
      document.addEventListener('fullscreenchange', onChange);
      document.addEventListener('webkitfullscreenchange', onChange);
    }
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      document.removeEventListener('webkitfullscreenchange', onChange);
      if (asked) leaveBrowserFullscreen();
    };
  }, []);
}

export interface FullscreenShellProps {
  /** Accessible name of the overlay. */
  label: string;
  onClose: () => void;
  /** Stand Escape down (a sheet over the overlay owns it). */
  escape?: boolean;
  landscape: boolean;
  testId: string;
  children: React.ReactNode;
}

/** The overlay itself: the whole screen, inside the safe areas, above the drill editor. */
export function FullscreenShell({ label, onClose, escape = true, landscape, testId, children }: FullscreenShellProps) {
  useFullscreenLifetime(onClose, escape);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={label}
      className={`s1-canvas fixed inset-0 z-[75] flex overflow-hidden font-ui text-ink antialiased ${landscape ? 'flex-row' : 'flex-col'}`}
      style={{
        paddingTop: 'max(6px, env(safe-area-inset-top))',
        paddingBottom: 'max(6px, env(safe-area-inset-bottom))',
        paddingLeft: 'max(6px, env(safe-area-inset-left))',
        paddingRight: 'max(6px, env(safe-area-inset-right))',
      }}
      data-testid={testId}
      data-orientation={landscape ? 'landscape' : 'portrait'}
    >
      {children}
    </div>,
    document.body,
  );
}

/**
 * A drill picture large and read-only (the Practice Card: tap the picture).
 * The board takes the largest size the screen allows, turned 90 degrees where
 * its long side then lies along the screen's (see fitBoard).
 */
export function DiagramFullscreenViewer({
  diagram,
  gameType,
  title,
  onClose,
}: {
  diagram: DrillDiagram;
  gameType: GameType;
  title: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const landscape = useLandscape();
  const [slotRef, slot] = useElementSize<HTMLDivElement>();
  const fit = fitBoard(slot, diagramAspect(diagram.area), 320, { landscape });
  return (
    <FullscreenShell label={title} onClose={onClose} landscape={landscape} testId="diagram-fullscreen-view">
      <div className={`flex flex-shrink-0 items-center gap-2 ${landscape ? 'order-2 w-[64px] flex-col-reverse justify-end pl-1.5' : 'px-1 pb-1.5'}`}>
        <h2
          className={`min-w-0 flex-1 font-display text-[19px] font-extrabold leading-tight text-white ${landscape ? 'sr-only' : 'truncate'}`}
          data-testid="diagram-fullscreen-title"
        >
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('common.close', 'Close')}
          className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full border border-white/15 bg-surface-2 text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
          data-testid="diagram-fullscreen-close"
        >
          <HiXMark className="h-6 w-6" aria-hidden="true" />
        </button>
      </div>
      <div ref={slotRef} className="flex min-h-0 min-w-0 flex-1 items-center justify-center">
        <div className="relative overflow-hidden rounded-[14px]" style={{ width: fit.boxW, height: fit.boxH }} data-testid="diagram-fullscreen-box" data-turned={fit.turned ? 'true' : undefined}>
          <div style={fit.turned ? turnedBoardStyle(fit.height) : undefined}>
            <DrillDiagramBoard diagram={diagram} width={fit.width} gameType={gameType} still ariaLabel={title} turn={fit.turned ? 90 : 0} />
          </div>
        </div>
      </div>
    </FullscreenShell>
  );
}
