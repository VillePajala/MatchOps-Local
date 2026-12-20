'use client';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { HiXMark } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { DisplayBoard, PhaseControls, TrainingGrassBacking, usePhasePlayback } from './DrillDiagramBoard';
import { diagramAspect, displayTurned } from './diagram';
import { turnedBoardStyle } from './DrillDiagramBoard';
import type { AreaSpec } from './types';
import type { DrillDiagram, PointList } from './types';
import { courtOf } from './types';
import { pointListLabel } from './pointLists';

/**
 * The drill picture over the whole screen (plan section 13.7 #21): the editor
 * and a read-only view share this shell. One column - the top, the pitch, the
 * tools at the bottom: the installed app is portrait-only (owner round 2,
 * 2026-12-10), and the pitch is shown the same way as everywhere else
 * (displayTurned), never following the device's rotation.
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
 * Whether the phone is held sideways, following it as it turns: the media
 * query's change event, the device's screen.orientation change, and resizes
 * (whichever arrives first; they all re-read the same value). Only the
 * Practice Card's collapsing header uses it - the drill pictures have one
 * orientation (round 2, diagram.ts displayTurn).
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
 * The board's size in a slot (the full screen, the form's preview).
 *
 * `width` / `height` are the board's OWN size (the drawing's width : height
 * stays the area's aspect). `turned` says the DISPLAY is turned 90 degrees
 * clockwise - the one display transform every surface uses (displayTurned:
 * the half pitch, goal on the right). It depends on the area only, never on
 * the slot or the device, so the picture is the same in the form, on the full
 * screen and after leaving it. `boxW` / `boxH` are the screen box it takes.
 */
export interface BoardFit {
  width: number;
  height: number;
  turned: boolean;
  boxW: number;
  boxH: number;
}

/**
 * The largest board of this area that fits the slot, shown the one way every
 * surface shows it (displayTurned). Without a measured slot the screen box is
 * `fallbackW` wide.
 */
export function fitBoard(slot: { w: number; h: number }, area: AreaSpec, fallbackW: number, minW = 120): BoardFit {
  const aspect = diagramAspect(area);
  const turned = displayTurned(area);
  const measured = slot.w > 0 && slot.h > 0;
  // Turned, the board's width runs down the slot and its height across it.
  const w = !measured
    ? turned
      ? fallbackW * aspect
      : fallbackW
    : turned
      ? Math.min(slot.h, slot.w * aspect)
      : Math.min(slot.w, slot.h * aspect);
  // `minW`: the least board width (the run view passes less, so its picture fits a short screen whole, r30).
  const width = Math.max(minW, Math.floor(w));
  const height = Math.round(width / aspect);
  return turned ? { width, height, turned, boxW: height, boxH: width } : { width, height, turned, boxW: width, boxH: height };
}

/**
 * The drill form's "Piirrä harjoite" card (owner r27): the board inside a dashed frame of
 * FORM_CARD_FRAME px a side, the card about half the screen tall at most.
 */
export const FORM_CARD_FRAME = 8;
export const FORM_CARD_VH = 0.52;
/**
 * The drawn picture in the same place (r28 O3): never smaller than the empty card was. The slot
 * is the whole card width and a little taller than the card's, so a portrait picture (a half
 * pitch, goal on the right) reaches the full width instead of shrinking under the card's size.
 */
export const FORM_PICTURE_VH = 0.62;

export function formCardFit(containerW: number, viewportH: number, area: AreaSpec): BoardFit {
  const w = containerW > 0 ? containerW : 340;
  const f = 2 * FORM_CARD_FRAME;
  return fitBoard({ w: w - f, h: Math.max(200, viewportH * FORM_CARD_VH) - f }, area, 324);
}

export function formPictureFit(containerW: number, viewportH: number, area: AreaSpec): BoardFit {
  return fitBoard({ w: containerW > 0 ? containerW : 340, h: Math.max(200, viewportH * FORM_PICTURE_VH) }, area, 340);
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

export { turnedBoardStyle };

/**
 * The keyboard's arrow keys move what the user sees: on a turned board the
 * screen's right is the board's up (by = H - x), the screen's down the board's right.
 */
export function turnedNudge(dx: number, dy: number, turned: boolean): [number, number] {
  return turned ? [dy, 0 - dx || 0] : [dx, dy];
}

/**
 * The editor's pinch zoom (round 4, design A): the board box is drawn at its
 * fitted size and a layer over it is moved and scaled - `translate(x, y)
 * scale(s)` from the box's top-left corner. `s` stays within ZOOM_MIN..ZOOM_MAX
 * (100 %..400 %); the zoomed picture always covers the box (no grass beyond
 * the pitch's own edges shows up inside it), so at 100 % it sits exactly where
 * it was. The finger's spot on the screen maps back through the layer's own
 * screen rectangle (the editor reads it), so nothing else changes while zoomed.
 */
export const ZOOM_MIN = 1;
export const ZOOM_MAX = 4;

export interface ZoomView {
  s: number;
  x: number;
  y: number;
}

export const ZOOM_FIT: ZoomView = { s: 1, x: 0, y: 0 };

export const isZoomed = (v: ZoomView): boolean => v.s > ZOOM_MIN + 1e-3;

/** The view kept inside the limits: the scale clamped, the picture covering the box. */
export function clampView(v: ZoomView, box: { w: number; h: number }): ZoomView {
  const s = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number.isFinite(v.s) ? v.s : 1));
  if (s <= ZOOM_MIN + 1e-3) return ZOOM_FIT;
  const x = Math.min(0, Math.max(box.w - box.w * s, v.x));
  const y = Math.min(0, Math.max(box.h - box.h * s, v.y));
  return { s, x, y };
}

/**
 * Two fingers: the scale follows the fingers' distance, and the spot of the
 * picture that was between them when they landed stays between them (so a
 * pinch also pans). Points are in the box's own pixels (from its top-left).
 */
export function pinchView(
  start: ZoomView,
  startMid: { x: number; y: number },
  startDist: number,
  mid: { x: number; y: number },
  dist: number,
  box: { w: number; h: number },
): ZoomView {
  const s = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, start.s * (dist / Math.max(1, startDist))));
  // The picture's spot under the fingers at the start (unscaled box pixels).
  const cx = (startMid.x - start.x) / start.s;
  const cy = (startMid.y - start.y) / start.s;
  return clampView({ s, x: mid.x - cx * s, y: mid.y - cy * s }, box);
}

/** The part of the picture in view, as fractions of the box (0..1), for the mini-map. */
export function viewWindow(v: ZoomView, box: { w: number; h: number }, visible: { x: number; y: number; w: number; h: number }) {
  const f = (n: number) => Math.min(1, Math.max(0, n));
  return {
    u0: f((visible.x - v.x) / (box.w * v.s)),
    v0: f((visible.y - v.y) / (box.h * v.s)),
    u1: f((visible.x + visible.w - v.x) / (box.w * v.s)),
    v1: f((visible.y + visible.h - v.y) / (box.h * v.s)),
  };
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
  testId: string;
  children: React.ReactNode;
  /** Edge to edge (the editor's tray and dock reach the screen's sides and bottom); the safe areas stay. */
  bare?: boolean;
}

/** The overlay itself: the whole screen, inside the safe areas, above the drill editor. */
export function FullscreenShell({ label, onClose, escape = true, testId, children, bare = false }: FullscreenShellProps) {
  useFullscreenLifetime(onClose, escape);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={label}
      className={`s1-canvas fixed inset-0 z-[75] flex flex-col overflow-hidden font-ui text-ink antialiased`}
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: bare ? 'env(safe-area-inset-bottom)' : 'max(6px, env(safe-area-inset-bottom))',
        paddingLeft: bare ? 'env(safe-area-inset-left)' : 'max(6px, env(safe-area-inset-left))',
        paddingRight: bare ? 'env(safe-area-inset-right)' : 'max(6px, env(safe-area-inset-right))',
      }}
      data-testid={testId}
    >
      {children}
    </div>,
    document.body,
  );
}

/** The room kept under the picture for the Painopisteet when the screen is taller than the picture needs. */
export const VIEWER_POINTS_MIN_H = 120;
/** The phase controls' row under the picture. */
const PHASE_CONTROLS_H = 60;

/** More points than this (all lists together) and the picture gives the lists more of the screen. */
const VIEWER_FEW_POINTS = 3;

/**
 * The slot the picture may take: with points to show, the picture keeps
 * the full width and leaves at least VIEWER_POINTS_MIN_H under it, so a square
 * or a turned half pitch on a tall phone no longer floats in empty space
 * (polish #4). With more than three points (the run view's "+N lisää" opens
 * this to show them all, O9/O10) the picture takes half the height, so the
 * lists start on screen. Without points: the whole slot.
 */
export function viewerPictureSlot(slot: { w: number; h: number }, withPoints: boolean, pointCount = 0): { w: number; h: number } {
  if (!withPoints || slot.h <= 0) return slot;
  if (pointCount > VIEWER_FEW_POINTS) return { w: slot.w, h: slot.h * 0.5 };
  return { w: slot.w, h: Math.max(slot.h * 0.55, slot.h - VIEWER_POINTS_MIN_H) };
}

/**
 * A drill picture large and read-only (the Practice Card: tap the picture).
 * The board takes the largest size the screen allows, shown as everywhere
 * else (fitBoard). The X is top right; Escape, back and a tap beside the
 * picture close it too. Given its lists (Painopisteet, Tekninen / Taktinen
 * sisältö, O10), the picture sits at the top and they fill the room under it,
 * all of them, scrolling there when long (polish #4: no ~40 % empty screen).
 * The run view's "+N lisää" opens this to show what it had no room for.
 */
export function DiagramFullscreenViewer({
  diagram,
  title,
  lists,
  onClose,
}: {
  diagram: DrillDiagram;
  title: string;
  /** The drill's filled lists (pointListsOf): each numbered under its heading. */
  lists?: PointList[];
  onClose: () => void;
}) {
  const [slotRef, slot] = useElementSize<HTMLDivElement>();
  const shownLists = lists ?? [];
  const withPoints = shownLists.length > 0;
  // A phased drill (#33) plays here too: the controls under the picture (inside the measured slot).
  const playback = usePhasePlayback(diagram);
  const phased = playback.count > 1;
  const pointCount = shownLists.reduce((n, l) => n + l.points.length, 0);
  const pictureSlot = viewerPictureSlot({ w: slot.w, h: phased && slot.h > 0 ? Math.max(0, slot.h - PHASE_CONTROLS_H) : slot.h }, withPoints, pointCount);
  const fit = fitBoard(pictureSlot, diagram, 320);
  return (
    <FullscreenShell label={title} onClose={onClose} testId="diagram-fullscreen-view">
      <ViewerHeader title={title} onClose={onClose} />
      {/* A tap beside the picture closes it (the picture itself does nothing). The slot is measured
          (flex-1); with points the picture sits at its top and the points fill the room under it. */}
      <div
        ref={slotRef}
        className={`flex min-h-0 min-w-0 flex-1 flex-col items-center overflow-hidden ${withPoints ? 'justify-start' : 'justify-center'}`}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
        data-testid="diagram-fullscreen-backdrop"
      >
        {/* A run-off frame round the board (DisplayBoard `runoff`): the net and the items on the lines stay whole. */}
        <div className="drill-pic relative flex-shrink-0 overflow-hidden" data-testid="diagram-fullscreen-box" data-turned={fit.turned ? 'true' : undefined}>
          <DisplayBoard diagram={playback.diagram} boxWidth={fit.boxW} still runoff ariaLabel={title} arrowOpacity={playback.arrowOpacity} />
        </div>
        {phased && <PhaseControls playback={playback} className="w-full flex-shrink-0 pt-1.5" testId="fullscreen-phase-controls" />}
        {withPoints && <ViewerLists lists={shownLists} />}
      </div>
    </FullscreenShell>
  );
}

/** The viewer's title row: the drill's name and the X. */
function ViewerHeader({ title, onClose }: { title: string; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-shrink-0 items-center gap-2 px-1 pb-1.5">
      <h2 className="min-w-0 flex-1 truncate font-display text-[19px] font-extrabold leading-tight text-white" data-testid="diagram-fullscreen-title">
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
  );
}

/** The drill's lists under the picture (or alone): each numbered under its heading, scrolling when long. */
function ViewerLists({ lists }: { lists: PointList[] }) {
  const { t } = useTranslation();
  return (
    <div className="flex w-full min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-3 pt-4 pb-2" data-testid="diagram-fullscreen-points">
      {lists.map(({ kind, points }) => (
        <section key={kind} aria-label={pointListLabel(t, kind)} data-testid={`diagram-fullscreen-list-${kind}`}>
          <p className="mb-2.5 text-[12px] font-bold uppercase tracking-[0.14em] text-ink-3">{pointListLabel(t, kind)}</p>
          <ol className="flex flex-col gap-3">
            {points.map((point, i) => (
              <li key={i} className="flex items-start gap-3 text-[18px] font-medium leading-snug text-ink">
                <span
                  className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-action font-display text-[16px] font-bold text-carbon"
                  aria-hidden="true"
                >
                  {i + 1}
                </span>
                <span className="min-w-0 pt-0.5">{point}</span>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

/**
 * A harjoite's lists on the full screen without a picture (the run view's "+N lisää" for a
 * harjoite that has no drawing): the same header and lists as the picture viewer.
 */
export function PointListsViewer({ title, lists, onClose }: { title: string; lists: PointList[]; onClose: () => void }) {
  return (
    <FullscreenShell label={title} onClose={onClose} testId="diagram-fullscreen-view">
      <ViewerHeader title={title} onClose={onClose} />
      <ViewerLists lists={lists} />
    </FullscreenShell>
  );
}

/** A drill picture that fills its slot (the rasti rows, the break's preview of a rasti set). */
export function FitPic({ diagram, label, minH }: { diagram: DrillDiagram; label: string; minH: number }) {
  const [ref, slot] = useElementSize<HTMLDivElement>();
  const fit = fitBoard({ w: slot.w, h: slot.h }, diagram, 120, 40);
  return (
    <div ref={ref} className="relative flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden bg-carbon" style={{ minHeight: minH }}>
      {slot.w > 0 && <TrainingGrassBacking width={slot.w} height={slot.h + 2} court={courtOf(diagram)} />}
      {slot.h > 0 && <DisplayBoard diagram={diagram} boxWidth={fit.boxW} still runoff grass="lines" ariaLabel={label} centreLines />}
    </div>
  );
}

/** A rasti's name wraps between words only: no hyphen, no break inside a word (T37). */
const NAME_NO_BREAK = '[overflow-wrap:normal] [word-break:normal] [hyphens:none]';

/**
 * One rasti as a row: its picture on the left, "RASTI N" (+ an optional control) and the name on the
 * right, up to two lines, never cut mid-word or hyphenated (T37). The rasti run's list and the break's preview of the
 * next set use the same row (r36 owner review). `size`: 'list' fills its share of the run list,
 * 'preview' is a fixed compact row, 'small' is the mine view's strip of the other rastit.
 */
export function StationRow({
  kicker,
  name,
  diagram,
  onOpen,
  openLabel,
  control,
  size = 'list',
  testId = 'rasti-row',
}: {
  kicker: string;
  name: string;
  diagram?: DrillDiagram | null;
  onOpen?: () => void;
  openLabel?: string;
  control?: React.ReactNode;
  size?: 'list' | 'preview' | 'small';
  testId?: string;
}) {
  const small = size === 'small';
  // T37 (owner 2026-12-20): a small box is at least half the strip wide (the strip wraps into two
  // columns past two boxes), so its name has room to read whole.
  const box = small ? 'h-[64px] min-w-[calc(50%-4px)] flex-1' : size === 'preview' ? 'h-[76px] flex-shrink-0' : 'flex-1';
  const pic = diagram ? <FitPic diagram={diagram} label={name} minH={small ? 40 : 56} /> : <span className="flex-1 bg-carbon" />;
  const nameText = (
    // T37: the name breaks only between words, never with a hyphen or inside a word; past two lines "…".
    <span className={`line-clamp-2 min-w-0 ${NAME_NO_BREAK} font-display font-extrabold leading-[1.08] text-ink ${small ? 'text-[13px]' : 'text-[17px]'}`} data-testid="rasti-row-name">
      {name}
    </span>
  );
  return (
    <li className={`drill-card flex min-h-0 overflow-hidden border border-white/10 bg-surface/80 ${box}`} data-testid={testId}>
      {onOpen ? (
        <button type="button" onClick={onOpen} tabIndex={-1} aria-hidden="true" className={`flex min-h-0 flex-shrink-0 ${small ? 'w-[48px]' : 'w-[34%]'}`}>
          {pic}
        </button>
      ) : (
        <span className={`flex min-h-0 flex-shrink-0 ${small ? 'w-[48px]' : 'w-[34%]'}`}>{pic}</span>
      )}
      <span className={`flex min-w-0 flex-1 flex-col justify-center gap-1 py-1.5 ${small ? 'pl-2 pr-1.5' : 'pl-3 pr-2'}`}>
        <span className="flex min-h-[24px] items-center justify-between gap-2">
          <span className="min-w-0 truncate whitespace-nowrap text-[11px] font-bold uppercase tracking-[0.14em] text-action">{kicker}</span>
          {control}
        </span>
        {onOpen ? (
          <button type="button" onClick={onOpen} aria-label={openLabel} className="min-w-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action">
            {nameText}
          </button>
        ) : (
          nameText
        )}
      </span>
    </li>
  );
}
