'use client';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { HiXMark } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import type { GameType } from '@/types/game';
import DrillDiagramBoard, { PhaseControls, usePhasePlayback } from './DrillDiagramBoard';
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
 * - Only the app's own overlay: the browser's Fullscreen API is not used (on
 *   Android it shows a "swipe from the top to exit" toast over the tools).
 */

/**
 * Landscape by the CSS media query - the viewport's own orientation, which is
 * what the layout has to fit (a split screen or a desktop window can differ
 * from the device's). Without matchMedia: the device's screen.orientation,
 * then the sides compared.
 */
function isLandscapeNow(): boolean {
  if (typeof window === 'undefined') return false;
  const mq = typeof window.matchMedia === 'function' ? window.matchMedia('(orientation: landscape)') : null;
  if (mq) return mq.matches;
  const type = typeof screen !== 'undefined' ? screen.orientation?.type : undefined;
  if (type) return type.startsWith('landscape');
  return window.innerWidth > window.innerHeight;
}

/**
 * The orientation, following the phone as it turns: the media query's change
 * event, the device's screen.orientation change, and resizes (whichever
 * arrives first; they all re-read the same value).
 */
export function useLandscape(): boolean {
  const [landscape, setLandscape] = useState(isLandscapeNow);
  useEffect(() => {
    const update = () => setLandscape(isLandscapeNow());
    const mq = typeof window.matchMedia === 'function' ? window.matchMedia('(orientation: landscape)') : null;
    const so = typeof screen !== 'undefined' ? screen.orientation : undefined;
    mq?.addEventListener?.('change', update);
    so?.addEventListener?.('change', update);
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      mq?.removeEventListener?.('change', update);
      so?.removeEventListener?.('change', update);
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

/**
 * The other way: a point of the board's own pixels (a W x H board) to the
 * screen box. Turned, box (x, y) = (H - by, bx). `boxToBoard(boardToBox(p))`
 * is `p` again (the editor places its selection popover with this).
 */
export function boardToBox(bx: number, by: number, boardW: number, boardH: number, turned: boolean): { x: number; y: number; w: number; h: number } {
  return turned ? { x: boardH - by, y: bx, w: boardH, h: boardW } : { x: bx, y: by, w: boardW, h: boardH };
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

/**
 * The overlay's lifetime: back / Escape close it. `escape` false stands Escape
 * down while a sheet over the overlay owns the key. The browser's own
 * Fullscreen API is deliberately not used: on Android it shows a system toast
 * over the tool row every time the overlay opens.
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
}

export interface FullscreenShellProps {
  /** Accessible name of the overlay. */
  label: string;
  onClose: () => void;
  /** Stand Escape down (a sheet over the overlay owns it). */
  escape?: boolean;
  landscape: boolean;
  /** One column in both orientations (the editor: the top bar, the pitch, the tools at the bottom). */
  column?: boolean;
  testId: string;
  children: React.ReactNode;
}

/** The overlay itself: the whole screen, inside the safe areas, above the drill editor. */
export function FullscreenShell({ label, onClose, escape = true, landscape, column = false, testId, children }: FullscreenShellProps) {
  useFullscreenLifetime(onClose, escape);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={label}
      className={`s1-canvas fixed inset-0 z-[75] flex overflow-hidden font-ui text-ink antialiased ${landscape && !column ? 'flex-row' : 'flex-col'}`}
      style={{
        paddingTop: 'env(safe-area-inset-top)',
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
  // A phased drill (#33) plays here too: the controls under the picture (beside it in landscape).
  const playback = usePhasePlayback(diagram);
  const phased = playback.count > 1;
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
        <div className="relative overflow-hidden" style={{ width: fit.boxW, height: fit.boxH }} data-testid="diagram-fullscreen-box" data-turned={fit.turned ? 'true' : undefined}>
          <div style={fit.turned ? turnedBoardStyle(fit.height) : undefined}>
            <DrillDiagramBoard
              diagram={playback.diagram}
              width={fit.width}
              gameType={gameType}
              still
              ariaLabel={title}
              turn={fit.turned ? 90 : 0}
              arrowOpacity={playback.arrowOpacity}
            />
          </div>
        </div>
      </div>
      {phased && (
        <PhaseControls
          playback={playback}
          vertical={landscape}
          className={landscape ? 'order-1 flex-shrink-0 pl-1.5' : 'flex-shrink-0 pt-1.5'}
          testId="fullscreen-phase-controls"
        />
      )}
    </FullscreenShell>
  );
}
