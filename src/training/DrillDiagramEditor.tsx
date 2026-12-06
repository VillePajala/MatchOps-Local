'use client';

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  HiArrowUturnLeft,
  HiOutlineArrowsPointingOut,
  HiOutlineArrowPath,
  HiOutlineCursorArrowRays,
  HiOutlineDocumentDuplicate,
  HiOutlineRectangleGroup,
  HiOutlineSquares2X2,
  HiOutlineSquaresPlus,
  HiOutlineSwatch,
  HiOutlineTrash,
  HiCheck,
  HiMinus,
  HiPlus,
  HiXMark,
} from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import type { GameType } from '@/types/game';
import DrillDiagramBoard, { boardDiscRadius, type BoardPreview } from './DrillDiagramBoard';
import {
  COLOURED_OBJECTS,
  TOOLBAR_TOOLS,
  addFormation,
  countDiagram,
  diagramAspect,
  diagramEditorReducer,
  emptyDiagram,
  evenK,
  handlesFor,
  hitHandle,
  hitTest,
  initialEditorState,
  isArrowTool,
  isDiagramEmpty,
  isObjectTool,
  isRotatable,
  isZoneTool,
  snapToPlayer,
  toDiagramPoint,
  type ArrowTool,
  type DiagramItemRef,
  type DiagramPoint,
  type DiagramTool,
  type FormationId,
  type HandleKind,
  type ZoneTool,
} from './diagram';
import { COLOR_HEX, GK_COLOR, ObjectIcon, PlayerShape, teamHex } from './diagramShapes';
import { FullscreenShell, fitBoard, useElementSize, useLandscape } from './DiagramFullscreen';
import { DIAGRAM_COLORS, TRAINING_LIMITS, type DiagramColor, type DrillDiagram, type DrillDiagramArea, type DrillObjectType } from './types';

/**
 * The drill diagram editor (plan section 13 #17). Dragging is allowed here (an
 * owner decision, the exception to the app's select-and-place, which stays as
 * an option for precise moves):
 * - Pick a tool, tap the board: placing tools stay on, so six players are six
 *   taps. Arrows: drag from start to end, or tap the start and the end (an end
 *   on a player snaps to it). Zones: tap for a default box or drag its size.
 * - Press an item and move the finger: it moves (with the rest of the
 *   selection). A selected item shows handles: turn, bend an arrow, move an
 *   arrow's ends, resize a zone.
 * - Select: tap an item, then tap where it goes, or drag over several items to
 *   select them all; "Select several" adds with taps. The panel under the
 *   board deletes, duplicates, turns, aligns, numbers and colours.
 * The board does not scroll the page while a finger is on it (touch-action:
 * none). Every change is one undo step; Clear empties the board (undoable).
 *
 * Keyboard: the board is focusable. Enter / Space taps its centre with the
 * current tool; arrow keys move the selection (Shift: further); Delete
 * removes it; R turns it; Escape lets go of it.
 *
 * The toolbar keeps the most used tools visible (select, the two teams,
 * the three arrows), the last tool picked from the palette one tap away,
 * the palette ("More") and the ready-made layouts ("Ready-made").
 *
 * "Full screen" (plan section 13.7 #21) moves the same editor - the same state,
 * nothing copied - into an overlay over the whole screen that follows the
 * phone's orientation: portrait has the pitch across the width and a compact
 * tool row below it, landscape the pitch over the height and the tools at the
 * side. Select, the two teams, Pass and Undo stay in view; the rest is under
 * More / Ready-made. "Done", Escape and the phone's back close it, keeping
 * the drawing (see DiagramFullscreen.tsx).
 */

/** The areas offered (quarter is kept for stored data but not offered). */
const AREAS: DrillDiagramArea[] = ['half', 'full', 'grid'];

/** Minimum tap target radius in pixels (44 px across). */
const HIT_RADIUS = 22;
/** A finger that moves less than this is a tap, not a drag. */
const DRAG_THRESHOLD = 6;

/** The full screen palette starts with the arrows its short tool row leaves out. */
const FULLSCREEN_ARROWS: { id: string; tools: DiagramTool[] } = { id: 'arrows', tools: ['pass', 'run', 'drib'] };
/** The full screen tool row: the most used tools (owner 2026-12-06), the rest under More / Ready-made. */
const FULLSCREEN_TOOLS = ['select', 'playerA', 'playerB', 'pass'] as const;

/** The palette's sections (the toolbar has the most used tools). */
const PALETTE: { id: string; tools: DiagramTool[] }[] = [
  { id: 'people', tools: ['playerN', 'gkA', 'gkB', 'coach'] },
  { id: 'equipment', tools: ['marker', 'cone', 'cone_tall', 'pin', 'pole', 'mannequin', 'ladder', 'hurdle', 'ring'] },
  { id: 'goals', tools: ['goal', 'goal_small', 'ball', 'balls'] },
  { id: 'zones', tools: ['zone_rect', 'zone_circle', 'zone_line', 'text'] },
];

const FORMATION_SECTIONS: { id: string; ids: FormationId[] }[] = [
  { id: 'warmup', ids: ['linesFacing', 'freeDribble', 'line3', 'line4', 'line5'] },
  { id: 'drills', ids: ['rondo4v1', 'rondo5v2', 'slalom', 'ladder'] },
  { id: 'teams', ids: ['teams2', 'teams3', 'teams4', 'teams5'] },
];
/** The layouts the empty board offers straight away (#11). */
const QUICK_FORMATIONS: FormationId[] = ['rondo4v1', 'teams4', 'line4', 'linesFacing', 'freeDribble', 'slalom', 'ladder'];

type T = ReturnType<typeof useTranslation>['t'];

export const TOOL_FALLBACK: Record<DiagramTool, string> = {
  select: 'Select',
  playerA: 'Team A',
  playerB: 'Team B',
  playerN: 'Neutral',
  gkA: 'Keeper A',
  gkB: 'Keeper B',
  coach: 'Coach',
  cone: 'Cone',
  cone_tall: 'Tall cone',
  marker: 'Marker',
  pin: 'Pin',
  pole: 'Pole',
  mannequin: 'Mannequin',
  ladder: 'Ladder',
  hurdle: 'Hurdle',
  ring: 'Ring',
  goal: 'Goal',
  goal_small: 'Small goal',
  ball: 'Ball',
  balls: 'Balls',
  pass: 'Pass',
  run: 'Run',
  drib: 'Dribble',
  zone_rect: 'Area',
  zone_circle: 'Circle',
  zone_line: 'Line',
  text: 'Text',
};

const AREA_FALLBACK: Record<DrillDiagramArea, string> = {
  full: 'Full pitch',
  half: 'Half',
  quarter: 'Quarter',
  grid: 'Grid',
};

export const FORMATION_FALLBACK: Record<FormationId, string> = {
  line3: 'Line of 3',
  line4: 'Line of 4',
  line5: 'Line of 5',
  teams2: '2 v 2',
  teams3: '3 v 3',
  teams4: '4 v 4',
  teams5: '5 v 5',
  rondo4v1: 'Rondo 4v1',
  rondo5v2: 'Rondo 5v2',
  slalom: 'Slalom',
  ladder: 'Ladder',
  linesFacing: 'Two lines facing',
  freeDribble: 'Area + free dribbling',
};

const COLOR_FALLBACK: Record<DiagramColor, string> = {
  yellow: 'Yellow',
  blue: 'Blue',
  red: 'Red',
  green: 'Green',
  orange: 'Orange',
  white: 'White',
  black: 'Black',
  purple: 'Purple',
};

const SECTION_FALLBACK: Record<string, string> = {
  people: 'Players and coach',
  equipment: 'Equipment',
  goals: 'Goals and balls',
  zones: 'Areas and text',
  arrows: 'Arrows',
  warmup: 'Warm-up',
  drills: 'Drills',
  teams: 'Two teams',
};

const toolLabel = (t: T, k: DiagramTool) => t(`training.diagram.tool.${k}`, TOOL_FALLBACK[k]);
const formationLabel = (t: T, id: FormationId) => t(`training.diagram.formation.${id}`, FORMATION_FALLBACK[id]);
const colorLabel = (t: T, c: DiagramColor) => t(`training.diagram.color.${c}`, COLOR_FALLBACK[c]);

const BTN_FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';

function ToolIcon({ tool, diagram }: { tool: DiagramTool; diagram: Pick<DrillDiagram, 'teams'> }) {
  const common = { width: 28, height: 28, viewBox: '0 0 26 26', 'aria-hidden': true } as const;
  if (tool === 'select') return <HiOutlineCursorArrowRays className="h-[26px] w-[26px]" aria-hidden="true" />;
  if (tool === 'playerA' || tool === 'playerB' || tool === 'playerN' || tool === 'gkA' || tool === 'gkB') {
    const side = tool === 'playerA' || tool === 'gkA' ? 'A' : tool === 'playerB' || tool === 'gkB' ? 'B' : 'N';
    return (
      <svg width={28} height={28} viewBox="-14 -14 28 28" aria-hidden="true">
        <PlayerShape r={9} fill={teamHex(diagram, side)} gk={tool.startsWith('gk')} />
      </svg>
    );
  }
  if (isObjectTool(tool)) return <ObjectIcon type={tool} id={`tool-${tool}`} />;
  switch (tool) {
    case 'pass':
      return (
        <svg {...common}>
          <path d="M4 20 L19 7" stroke="#fff" strokeWidth={2.2} strokeLinecap="round" />
          <path d="M22 4 L14.5 7 L19 11.5 Z" fill="#fff" />
        </svg>
      );
    case 'run':
      return (
        <svg {...common}>
          <path d="M4 20 L19 7" stroke="#ffd27a" strokeWidth={2.2} strokeLinecap="round" strokeDasharray="3.5 3" />
          <path d="M22 4 L14.5 7 L19 11.5 Z" fill="#ffd27a" />
        </svg>
      );
    case 'drib':
      return (
        <svg {...common}>
          <path d="M4 20 L7 14 L10 18 L13 12 L16 15 L19 8" fill="none" stroke="#fff" strokeWidth={1.8} strokeLinejoin="round" />
          <path d="M22 4 L15 7 L19.5 11 Z" fill="#fff" />
        </svg>
      );
    case 'zone_rect':
      return (
        <svg {...common}>
          <rect x={3} y={6} width={20} height={14} rx={2} fill="rgba(255,178,36,0.2)" stroke="#ffb224" strokeWidth={1.6} strokeDasharray="3 2" />
        </svg>
      );
    case 'zone_circle':
      return (
        <svg {...common}>
          <circle cx={13} cy={13} r={9} fill="rgba(255,178,36,0.2)" stroke="#ffb224" strokeWidth={1.6} strokeDasharray="3 2" />
        </svg>
      );
    case 'zone_line':
      return (
        <svg {...common}>
          <path d="M3 13 L23 13" stroke="#fff" strokeWidth={2} strokeDasharray="4 2.5" strokeLinecap="round" />
        </svg>
      );
    case 'text':
      return (
        <svg {...common}>
          <text x={13} y={18} textAnchor="middle" fill="#fff" style={{ font: "700 15px 'Barlow Condensed', sans-serif" }}>
            Aa
          </text>
        </svg>
      );
    default:
      return null;
  }
}

function ToolButton({
  label,
  on,
  onClick,
  testId,
  children,
  disabled,
  ariaLabel,
  compact,
}: {
  label: string;
  on?: boolean;
  onClick: () => void;
  testId: string;
  children: React.ReactNode;
  disabled?: boolean;
  ariaLabel?: string;
  /** The full screen's portrait row: six across a 360 px phone, whole words kept. */
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={ariaLabel}
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      className={`flex min-h-[56px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-[14px] py-1.5 font-semibold leading-tight disabled:opacity-35 ${
        compact ? 'px-0 text-[10.5px] tracking-[-0.01em]' : 'px-1 text-[11.5px]'
      } ${BTN_FOCUS} ${
        on ? 'bg-surface-2 text-ink ring-2 ring-action' : 's1-raised text-ink-2'
      }`}
    >
      {children}
      <span className="line-clamp-2 max-w-full break-words text-center">{label}</span>
    </button>
  );
}

/**
 * A bottom sheet over the editor (the palette, the layouts). Back / Escape
 * closes it. Rendered into <body>: inside the drill editor's own stacking
 * context its fixed Save / Cancel bar would cover the bottom of the sheet.
 */
function Sheet({ title, onClose, children, testId }: { title: string; onClose: () => void; children: React.ReactNode; testId: string }) {
  const { t } = useTranslation();
  useEscapeToClose(true, onClose);
  useModalHardwareBack(true, () => {
    onClose();
    return false;
  });
  const titleId = `${testId}-title`;
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="fixed inset-0 z-[80] flex flex-col justify-end font-ui text-ink" data-testid={testId}>
      <button type="button" aria-label={t('common.close', 'Close')} tabIndex={-1} className="absolute inset-0 bg-black/55" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="s1-canvas relative mx-auto max-h-[82vh] w-full max-w-[640px] overflow-y-auto rounded-t-[22px] border-t border-white/10 px-4 pt-3"
        style={{ paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }}
      >
        <div className="mb-2 flex items-center gap-2">
          <h3 id={titleId} className="min-w-0 flex-1 font-display text-[22px] font-extrabold">
            {title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close', 'Close')}
            className={`flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-surface-2 ${BTN_FOCUS}`}
            data-testid={`${testId}-close`}
          >
            <HiXMark className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** A small picture of a ready-made layout (the layout alone on a grid board). */
const FormationPreview = React.memo(function FormationPreview({ id, width }: { id: FormationId; width: number }) {
  const diagram = useMemo(() => {
    const result = addFormation(emptyDiagram('grid'), id);
    return result.ok ? result.diagram : emptyDiagram('grid');
  }, [id]);
  return <DrillDiagramBoard diagram={diagram} width={width} still />;
});

function ColorSwatches({
  t,
  value,
  onPick,
  label,
  testId,
}: {
  t: T;
  value?: string;
  onPick: (c: DiagramColor) => void;
  label: string;
  testId: string;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5" data-testid={testId}>
      {DIAGRAM_COLORS.map((c) => {
        const on = value === c;
        return (
          <button
            key={c}
            type="button"
            aria-pressed={on}
            aria-label={colorLabel(t, c)}
            onClick={() => onPick(c)}
            className={`flex h-10 w-10 items-center justify-center rounded-full border-2 ${on ? 'border-white' : 'border-white/15'} ${BTN_FOCUS}`}
            style={{ background: COLOR_HEX[c] }}
            data-testid={`${testId}-${c}`}
          >
            {on && <HiCheck className="h-5 w-5" style={{ color: c === 'white' || c === 'yellow' ? '#0f172a' : '#fff' }} aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );
}

const CHIP = `h-10 rounded-full px-3.5 text-[14px] font-semibold ${BTN_FOCUS}`;
const chipClass = (on: boolean) => `${CHIP} ${on ? 's1-primary' : 'border border-white/10 bg-surface-2 text-ink-2'}`;
/** The selection's main actions: icon over a short label, so the label fits a third of a 360 px phone. */
const ACTION_TILE = `flex min-h-[52px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-[14px] px-1 py-1 text-center text-[13px] font-semibold leading-tight ${BTN_FOCUS}`;
const ACTION = `flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-full px-3 text-[14px] font-semibold ${BTN_FOCUS}`;

interface DrillDiagramEditorProps {
  value: DrillDiagram | null;
  gameType?: GameType;
  onChange: (diagram: DrillDiagram | null) => void;
  /** Told when the full screen opens / closes (the drill editor stands its Escape down meanwhile). */
  onFullscreenChange?: (open: boolean) => void;
}

type Target =
  | { kind: 'handle'; handle: HandleKind }
  | { kind: 'item'; hit: DiagramItemRef }
  | { kind: 'arrow'; tool: ArrowTool; from: DiagramPoint }
  | { kind: 'zone'; tool: ZoneTool }
  | { kind: 'empty' };

interface Gesture {
  pointerId: number;
  startPx: DiagramPoint;
  startAt: DiagramPoint;
  target: Target;
  moved: boolean;
}

export default function DrillDiagramEditor({ value, gameType = 'soccer', onChange, onFullscreenChange }: DrillDiagramEditorProps) {
  const { t } = useTranslation();
  const [state, dispatch] = useReducer(diagramEditorReducer, value, initialEditorState);
  const { diagram, tool, selected, arrowStart, full, past, multi, snap, recent } = state;
  const [sheet, setSheet] = useState<'palette' | 'formations' | null>(null);
  const [showColors, setShowColors] = useState(false);
  const [preview, setPreview] = useState<BoardPreview | null>(null);

  // Report every change up (an empty board is stored as "no diagram"); not mid-drag.
  const onChangeRef = useRef(onChange);
  useLayoutEffect(() => {
    onChangeRef.current = onChange;
  });
  const first = useRef(true);
  const dragging = state.dragBase !== null;
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (dragging) return;
    onChangeRef.current(isDiagramEmpty(diagram) ? null : diagram);
  }, [diagram, dragging]);

  // Board size: the container's width, but never taller than about half the screen.
  // (A callback ref: the measured element changes when the full screen opens and closes.)
  const [wrapRef, wrap] = useElementSize<HTMLDivElement>();
  const containerW = wrap.w;
  const [viewportH, setViewportH] = useState(typeof window !== 'undefined' ? window.innerHeight : 800);
  useEffect(() => {
    const measure = () => setViewportH(window.innerHeight);
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);
  const aspect = diagramAspect(diagram.area);
  const inlineWidth = Math.max(200, Math.floor(Math.min(containerW > 0 ? containerW : 340, viewportH * 0.52 * aspect)));

  // Full screen (#21): the board fills its slot of the overlay; turning the phone only changes the layout.
  const [fullscreen, setFullscreenState] = useState(false);
  const onFullscreenRef = useRef(onFullscreenChange);
  useLayoutEffect(() => {
    onFullscreenRef.current = onFullscreenChange;
  });
  const setFullscreen = useCallback((open: boolean) => {
    setFullscreenState(open);
    onFullscreenRef.current?.(open);
  }, []);
  const closeFullscreen = useCallback(() => setFullscreen(false), [setFullscreen]);
  const landscape = useLandscape();
  const [slotRef, slot] = useElementSize<HTMLDivElement>();
  const width = fullscreen ? fitBoard(slot, aspect, inlineWidth).width : inlineWidth;
  const height = Math.round(width / aspect);
  const disc = boardDiscRadius(width);

  const only = selected.length === 1 ? selected[0] : null;
  // Handles hide while something is dragged (the finger is on one).
  const handles = useMemo(() => (dragging ? [] : handlesFor(diagram, only, width, height, disc)), [diagram, only, width, height, disc, dragging]);
  const newText = t('training.diagram.newText', 'Text');

  // ---- pointer handling (tap, drag, handles, drawn arrows / zones, lasso) ----
  const boardRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const local = (e: React.PointerEvent): { px: DiagramPoint; at: DiagramPoint; w: number; h: number } => {
    const rect = boardRef.current?.getBoundingClientRect();
    const w = rect?.width || width;
    const h = rect?.height || height;
    const x = e.clientX - (rect?.left ?? 0);
    const y = e.clientY - (rect?.top ?? 0);
    return { px: [x, y], at: toDiagramPoint(x, y, w, h), w, h };
  };

  const tapAt = useCallback(
    (at: DiagramPoint, w: number, h: number) => {
      const hit = tool === 'select' ? hitTest(diagram, at, w, h, HIT_RADIUS, boardDiscRadius(w)) : null;
      const snapPoint = isArrowTool(tool) ? snapToPlayer(diagram, at, w, h, HIT_RADIUS) : undefined;
      dispatch({ type: 'tap', at, hit, snap: snapPoint, text: newText });
    },
    [diagram, tool, newText],
  );

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const { px, at, w, h } = local(e);
    let target: Target;
    const handle = hitHandle(handlesFor(diagram, only, w, h, boardDiscRadius(w)), px, HIT_RADIUS);
    if (handle) target = { kind: 'handle', handle: handle.kind };
    else if (isArrowTool(tool)) target = { kind: 'arrow', tool, from: snapToPlayer(diagram, at, w, h, HIT_RADIUS) };
    else if (isZoneTool(tool)) target = { kind: 'zone', tool };
    else {
      const hit = hitTest(diagram, at, w, h, HIT_RADIUS, boardDiscRadius(w));
      target = hit ? { kind: 'item', hit } : { kind: 'empty' };
    }
    gesture.current = { pointerId: e.pointerId, startPx: px, startAt: at, target, moved: false };
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Capture is a nicety (the finger may leave the board); without it the drag still works on the board.
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId) return;
    const { px, at, w, h } = local(e);
    if (!g.moved) {
      if (Math.hypot(px[0] - g.startPx[0], px[1] - g.startPx[1]) < DRAG_THRESHOLD) return;
      g.moved = true;
      if (g.target.kind === 'item') dispatch({ type: 'dragStart', hit: g.target.hit });
      else if (g.target.kind === 'handle') dispatch({ type: 'dragStart' });
    }
    switch (g.target.kind) {
      case 'item':
        dispatch({ type: 'dragMove', dx: at[0] - g.startAt[0], dy: at[1] - g.startAt[1] });
        break;
      case 'handle':
        dispatch({ type: 'dragHandle', handle: g.target.handle, at });
        break;
      case 'arrow':
        setPreview({ kind: 'arrow', arrow: g.target.tool, from: g.target.from, to: snapToPlayer(diagram, at, w, h, HIT_RADIUS) });
        break;
      case 'zone':
        setPreview({ kind: 'zone', tool: g.target.tool, from: g.startAt, to: at });
        break;
      case 'empty':
        if (tool === 'select') setPreview({ kind: 'lasso', from: g.startAt, to: at });
        break;
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId) return;
    gesture.current = null;
    const { at, w, h } = local(e);
    setPreview(null);
    if (!g.moved) {
      // A tap on a handle does nothing (it must not move the item onto the handle's spot).
      if (g.target.kind !== 'handle') tapAt(g.startAt, w, h);
      return;
    }
    switch (g.target.kind) {
      case 'item':
      case 'handle':
        dispatch({ type: 'dragEnd' });
        break;
      case 'arrow':
        dispatch({ type: 'drawArrow', kind: g.target.tool, from: g.target.from, to: snapToPlayer(diagram, at, w, h, HIT_RADIUS) });
        break;
      case 'zone':
        dispatch({ type: 'drawZone', tool: g.target.tool, from: g.startAt, to: at });
        break;
      case 'empty':
        if (tool === 'select') dispatch({ type: 'lasso', from: g.startAt, to: at });
        break;
    }
  };

  const onPointerCancel = () => {
    if (!gesture.current) return;
    gesture.current = null;
    setPreview(null);
    dispatch({ type: 'dragCancel' });
  };

  const onBoardKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      // A second Enter for an arrow ends it a little up the board.
      const y = isArrowTool(tool) && arrowStart ? height * 0.25 : height / 2;
      tapAt(toDiagramPoint(width / 2, y, width, height), width, height);
      return;
    }
    if (selected.length === 0) return;
    const step = e.shiftKey ? 5 : 1;
    const k = evenK(diagram.area);
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step / k], ArrowDown: [0, step / k] };
    if (moves[e.key]) {
      e.preventDefault();
      dispatch({ type: 'nudge', dx: moves[e.key][0], dy: moves[e.key][1] });
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      dispatch({ type: 'deleteSelected' });
    } else if (e.key === 'r' || e.key === 'R') {
      dispatch({ type: 'rotate', deg: 90 });
    } else if (e.key === 'Escape') {
      // Let go of the selection before Escape reaches the drill editor (which would close).
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation?.();
      dispatch({ type: 'deselect' });
    }
  };

  const counts = countDiagram(diagram);
  const summary = t('training.diagram.summary', '{{players}} players, {{cones}} cones, {{goals}} goals, {{balls}} balls, {{arrows}} arrows', {
    players: counts.playersA + counts.playersB,
    cones: counts.cones,
    goals: counts.goals,
    balls: counts.balls,
    arrows: counts.arrows,
  });

  let hint: string;
  if (full) hint = t('training.diagram.hintFull', 'The board is full for this item.');
  else if (selected.length > 1) hint = t('training.diagram.hintGroup', '{{n}} selected: drag one to move them all, or tap a spot.', { n: selected.length });
  else if (selected.length === 1) hint = t('training.diagram.hintMove', 'Drag it, or tap a new spot. The handles turn, bend and resize.');
  else if (tool === 'select') {
    hint = multi
      ? t('training.diagram.hintMulti', 'Tap items to add them to the selection.')
      : t('training.diagram.hintSelect', 'Tap an item to select it, or drag over several.');
  } else if (isArrowTool(tool)) {
    hint = arrowStart
      ? t('training.diagram.hintArrowEnd', 'Tap where the arrow ends.')
      : t('training.diagram.hintArrowStart', 'Drag from start to end, or tap the start.');
  } else if (isZoneTool(tool)) {
    hint = t('training.diagram.hintZone', 'Tap the field, or drag its size: {{tool}}', { tool: toolLabel(t, tool) });
  } else {
    hint = t('training.diagram.hintPlace', 'Tap the field to place: {{tool}}', { tool: toolLabel(t, tool) });
  }

  const pickTool = (k: DiagramTool) => {
    dispatch({ type: 'tool', tool: k });
    setSheet(null);
  };
  const recentTool = TOOLBAR_TOOLS.includes(recent) ? 'marker' : recent;
  const empty = isDiagramEmpty(diagram);

  const boardEl = (
    <div
      ref={boardRef}
      tabIndex={0}
      onKeyDown={onBoardKey}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      aria-describedby="drill-diagram-hint"
      aria-label={t('training.diagram.boardLabel', 'Drill diagram: {{summary}}', { summary })}
      role="application"
      style={{ touchAction: 'none', width, height }}
      className={`flex-shrink-0 select-none rounded-[16px] ${BTN_FOCUS}`}
      data-testid="drill-diagram-surface"
    >
      <DrillDiagramBoard
        diagram={diagram}
        width={width}
        gameType={gameType}
        selected={selected}
        arrowStart={arrowStart}
        handles={handles}
        preview={preview}
        grid={snap}
        ariaLabel={summary}
      />
    </div>
  );

  const hintEl = (className: string) => (
    <p id="drill-diagram-hint" aria-live="polite" className={`${className} ${full ? 'text-loss' : 'text-ink-2'}`} data-testid="drill-diagram-hint">
      {hint}
    </p>
  );

  const undoButton = (
    <ToolButton label={t('training.diagram.undo', 'Undo')} onClick={() => dispatch({ type: 'undo' })} disabled={past.length === 0} testId="diagram-undo">
      <HiArrowUturnLeft className="h-[22px] w-[22px]" aria-hidden="true" />
    </ToolButton>
  );
  const moreButton = (
    <ToolButton label={t('training.diagram.more', 'More')} onClick={() => setSheet('palette')} testId="diagram-palette-open" compact={fullscreen && !landscape}>
      <HiOutlineSquaresPlus className="h-[26px] w-[26px]" aria-hidden="true" />
    </ToolButton>
  );
  const formationsButton = (
    <ToolButton label={t('training.diagram.formations', 'Ready-made')} onClick={() => setSheet('formations')} testId="diagram-formations-open" compact={fullscreen && !landscape}>
      <HiOutlineRectangleGroup className="h-[26px] w-[26px]" aria-hidden="true" />
    </ToolButton>
  );
  const multiButton = (
    <button
      type="button"
      aria-pressed={multi}
      onClick={() => {
        dispatch({ type: 'multi', on: !multi });
        setSheet(null);
      }}
      className={`h-11 flex-1 rounded-full px-4 text-[15px] font-semibold ${BTN_FOCUS} ${multi ? 's1-primary' : 's1-ghost text-ink-2'}`}
      data-testid="diagram-multi"
    >
      {t('training.diagram.multi', 'Select several')}
    </button>
  );
  const clearButton = (
    <button
      type="button"
      onClick={() => {
        dispatch({ type: 'clear' });
        setSheet(null);
      }}
      disabled={empty}
      data-testid="diagram-clear"
      className={`s1-ghost h-11 flex-1 rounded-full px-4 text-[15px] font-semibold text-ink-2 disabled:opacity-35 ${BTN_FOCUS}`}
    >
      {t('training.diagram.clear', 'Clear')}
    </button>
  );

  const sheets = (
    <>
      {sheet === 'palette' && (
        <Sheet title={t('training.diagram.paletteTitle', 'Add to the picture')} onClose={() => setSheet(null)} testId="diagram-palette">
          <div className="flex flex-col gap-4">
            {(fullscreen ? [FULLSCREEN_ARROWS, ...PALETTE] : PALETTE).map((section) => (
              <section key={section.id} aria-labelledby={`palette-${section.id}`} className="flex flex-col gap-2">
                <h4 id={`palette-${section.id}`} className="text-[13px] font-semibold uppercase tracking-[0.08em] text-ink-3">
                  {t(`training.diagram.section.${section.id}`, SECTION_FALLBACK[section.id])}
                </h4>
                <div className="grid grid-cols-4 gap-1.5">
                  {section.tools.map((k) => (
                    <ToolButton key={k} label={toolLabel(t, k)} on={tool === k} onClick={() => pickTool(k)} testId={`diagram-tool-${k}`}>
                      <ToolIcon tool={k} diagram={diagram} />
                    </ToolButton>
                  ))}
                </div>
              </section>
            ))}
            {/* Full screen: the actions the short tool row leaves out. */}
            {fullscreen && (
              <div className="flex gap-2">
                {multiButton}
                {clearButton}
              </div>
            )}
          </div>
        </Sheet>
      )}

      {sheet === 'formations' && (
        <Sheet title={t('training.diagram.formationsTitle', 'Ready-made layouts')} onClose={() => setSheet(null)} testId="diagram-formations">
          <p className="mb-3 text-[14px] text-ink-2">{t('training.diagram.formationsHint', 'The layout lands in the middle, selected: drag it into place.')}</p>
          <div className="flex flex-col gap-4">
            {FORMATION_SECTIONS.map((section) => (
              <section key={section.id} aria-labelledby={`formations-${section.id}`} className="flex flex-col gap-2">
                <h4 id={`formations-${section.id}`} className="text-[13px] font-semibold uppercase tracking-[0.08em] text-ink-3">
                  {t(`training.diagram.section.${section.id}`, SECTION_FALLBACK[section.id])}
                </h4>
                <div className="grid grid-cols-3 gap-2">
                  {section.ids.map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        dispatch({ type: 'formation', id });
                        setSheet(null);
                      }}
                      className={`s1-raised flex flex-col items-center gap-1 rounded-[14px] p-1.5 text-[12.5px] font-semibold leading-tight text-ink-2 ${BTN_FOCUS}`}
                      data-testid={`diagram-formation-${id}`}
                    >
                      <span className="overflow-hidden rounded-[8px]" aria-hidden="true">
                        <FormationPreview id={id} width={84} />
                      </span>
                      <span className="text-center">{formationLabel(t, id)}</span>
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </Sheet>
      )}
    </>
  );

  if (fullscreen) {
    const doneButton = (
      <button
        type="button"
        onClick={closeFullscreen}
        className={`s1-primary flex h-11 flex-shrink-0 items-center justify-center gap-1.5 rounded-full px-4 text-[15px] font-bold ${BTN_FOCUS}`}
        data-testid="diagram-fullscreen-done"
      >
        <HiCheck className="h-5 w-5" aria-hidden="true" />
        {t('training.diagram.fullscreenDone', 'Done')}
      </button>
    );
    // Portrait has Undo next to "Done" so six tools share the row (a 360 px phone keeps whole words).
    const fsTools = (
      <>
        {FULLSCREEN_TOOLS.map((k) => (
          <ToolButton
            key={k}
            label={toolLabel(t, k)}
            on={tool === k}
            onClick={() => dispatch({ type: 'tool', tool: k })}
            testId={`diagram-tool-${k}`}
            compact={!landscape}
          >
            <ToolIcon tool={k} diagram={diagram} />
          </ToolButton>
        ))}
        {landscape && undoButton}
        {moreButton}
        {formationsButton}
      </>
    );
    const undoIcon = (
      <button
        type="button"
        onClick={() => dispatch({ type: 'undo' })}
        disabled={past.length === 0}
        aria-label={t('training.diagram.undo', 'Undo')}
        title={t('training.diagram.undo', 'Undo')}
        className={`flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink disabled:opacity-35 ${BTN_FOCUS}`}
        data-testid="diagram-undo"
      >
        <HiArrowUturnLeft className="h-5 w-5" aria-hidden="true" />
      </button>
    );
    return (
      <div data-testid="drill-diagram-editor" data-fullscreen="true">
        {/* Keeps the inline width measured for the way back. */}
        <div ref={wrapRef} className="w-full" />
        <p className="rounded-[14px] bg-surface px-4 py-6 text-center text-[14px] text-ink-3">{t('training.diagram.fullscreenOpen', 'The picture is open on the full screen.')}</p>
        <FullscreenShell
          label={t('training.diagram.fullscreenTitle', 'Drill picture, full screen')}
          onClose={closeFullscreen}
          escape={sheet === null}
          landscape={landscape}
          testId="diagram-fullscreen"
        >
          {landscape ? (
            <>
              <div ref={slotRef} className="flex min-h-0 min-w-0 flex-1 items-center justify-center">
                {boardEl}
              </div>
              <div className="flex w-[196px] flex-shrink-0 flex-col gap-2 overflow-y-auto pl-2" data-testid="diagram-fullscreen-tools">
                {doneButton}
                {hintEl('text-[13px] leading-snug')}
                {selected.length > 0 && <SelectionPanel t={t} state={state} dispatch={dispatch} />}
                <div role="toolbar" aria-label={t('training.diagram.tools', 'Tools')} className="grid grid-cols-2 gap-1.5">
                  {fsTools}
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-shrink-0 items-center gap-2 pb-1.5">
                {hintEl('min-w-0 flex-1 text-[13px] leading-snug')}
                {undoIcon}
                {doneButton}
              </div>
              <div ref={slotRef} className="flex min-h-0 min-w-0 flex-1 items-center justify-center">
                {boardEl}
              </div>
              {selected.length > 0 && (
                <div className="max-h-[38%] flex-shrink-0 overflow-y-auto pt-1.5">
                  <SelectionPanel t={t} state={state} dispatch={dispatch} />
                </div>
              )}
              <div role="toolbar" aria-label={t('training.diagram.tools', 'Tools')} className="grid flex-shrink-0 grid-cols-6 gap-1 pt-1.5" data-testid="diagram-fullscreen-tools">
                {fsTools}
              </div>
            </>
          )}
        </FullscreenShell>
        {sheets}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3" data-testid="drill-diagram-editor">
      {/* Area + grid + team colours */}
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label={t('training.diagram.area', 'Area')} className="flex gap-1 rounded-full bg-surface p-1">
          {AREAS.map((a) => {
            const on = diagram.area === a;
            return (
              <button
                key={a}
                type="button"
                aria-pressed={on}
                onClick={() => dispatch({ type: 'area', area: a })}
                className={`h-10 rounded-full px-3 text-[14px] font-semibold ${BTN_FOCUS} ${on ? 's1-seg-on text-ink' : 'text-ink-3 hover:text-ink-2'}`}
              >
                {t(`training.diagram.areaName.${a}`, AREA_FALLBACK[a])}
              </button>
            );
          })}
        </div>
        <div className="ml-auto flex gap-1.5">
          <button
            type="button"
            aria-pressed={snap}
            aria-label={t('training.diagram.grid', 'Snap to grid')}
            title={t('training.diagram.grid', 'Snap to grid')}
            onClick={() => dispatch({ type: 'snap', on: !snap })}
            className={`flex h-11 w-11 items-center justify-center rounded-full ${BTN_FOCUS} ${snap ? 's1-primary' : 'border border-white/10 bg-surface-2 text-ink-2'}`}
            data-testid="diagram-snap"
          >
            <HiOutlineSquares2X2 className="h-5 w-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-expanded={showColors}
            aria-label={t('training.diagram.teamColors', 'Team colours')}
            title={t('training.diagram.teamColors', 'Team colours')}
            onClick={() => setShowColors((v) => !v)}
            className={`flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink-2 ${BTN_FOCUS}`}
            data-testid="diagram-colors"
          >
            <HiOutlineSwatch className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {showColors && (
        <div className="flex flex-col gap-2 rounded-[14px] bg-surface p-3" data-testid="diagram-team-colors">
          {(['A', 'B'] as const).map((side) => (
            <div key={side} className="flex flex-col gap-1">
              <span className="text-[13px] font-semibold uppercase tracking-[0.08em] text-ink-3">
                {toolLabel(t, side === 'A' ? 'playerA' : 'playerB')}
              </span>
              <ColorSwatches
                t={t}
                value={diagram.teams?.[side] ?? (side === 'A' ? 'yellow' : 'blue')}
                onPick={(color) => dispatch({ type: 'teamColor', side, color })}
                label={toolLabel(t, side === 'A' ? 'playerA' : 'playerB')}
                testId={`diagram-team-${side}`}
              />
            </div>
          ))}
          <p className="flex items-center gap-2 text-[13px] text-ink-3">
            <span className="inline-block h-3.5 w-3.5 rounded-full" style={{ background: GK_COLOR }} aria-hidden="true" />
            {t('training.diagram.gkColorNote', 'Goalkeepers have their own colour, ringed in the team colour.')}
          </p>
        </div>
      )}

      {/* #11: every harjoite aims for a picture - the empty board offers ready-made layouts. */}
      {empty && (
        <div className="flex flex-col gap-2 rounded-[14px] border border-action/30 bg-action/[0.07] p-3" data-testid="diagram-empty-cta">
          <p className="text-[15px] font-semibold text-ink">{t('training.diagram.emptyTitle', 'Start from a ready-made layout')}</p>
          <p className="text-[13px] leading-snug text-ink-2">
            {t('training.diagram.emptyBody', 'A picture and a short explanation make the drill clear. Text only is fine too.')}
          </p>
          <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
            {QUICK_FORMATIONS.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => dispatch({ type: 'formation', id })}
                className={`flex-shrink-0 ${chipClass(false)}`}
                data-testid={`diagram-quick-${id}`}
              >
                {formationLabel(t, id)}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Board */}
      <div ref={wrapRef} className="flex w-full justify-center">
        {boardEl}
      </div>

      {hintEl('min-h-[20px] text-center text-[14px]')}

      {/* #21: the same editor over the whole screen, following the phone's orientation. */}
      <button
        type="button"
        onClick={() => setFullscreen(true)}
        className={`s1-ghost mx-auto flex h-11 items-center gap-2 rounded-full px-4 text-[15px] font-semibold text-ink ${BTN_FOCUS}`}
        data-testid="diagram-fullscreen-open"
      >
        <HiOutlineArrowsPointingOut className="h-5 w-5" aria-hidden="true" />
        {t('training.diagram.fullscreen', 'Full screen')}
      </button>

      {selected.length > 0 && <SelectionPanel t={t} state={state} dispatch={dispatch} />}

      {/* Tools: the most used ones, the last one from the palette, the palette and the layouts. */}
      <div role="toolbar" aria-label={t('training.diagram.tools', 'Tools')} className="grid grid-cols-5 gap-1.5">
        {(['select', 'playerA', 'playerB'] as const).map((k) => (
          <ToolButton key={k} label={toolLabel(t, k)} on={tool === k} onClick={() => dispatch({ type: 'tool', tool: k })} testId={`diagram-tool-${k}`}>
            <ToolIcon tool={k} diagram={diagram} />
          </ToolButton>
        ))}
        <ToolButton
          label={toolLabel(t, recentTool)}
          on={tool === recentTool}
          onClick={() => dispatch({ type: 'tool', tool: recentTool })}
          testId="diagram-tool-recent"
          ariaLabel={t('training.diagram.recent', 'Last used: {{tool}}', { tool: toolLabel(t, recentTool) })}
        >
          <ToolIcon tool={recentTool} diagram={diagram} />
        </ToolButton>
        {moreButton}
        {(['pass', 'run', 'drib'] as const).map((k) => (
          <ToolButton key={k} label={toolLabel(t, k)} on={tool === k} onClick={() => dispatch({ type: 'tool', tool: k })} testId={`diagram-tool-${k}`}>
            <ToolIcon tool={k} diagram={diagram} />
          </ToolButton>
        ))}
        {formationsButton}
        {undoButton}
      </div>

      <div className="flex gap-2">
        {multiButton}
        {clearButton}
      </div>

      {sheets}
    </div>
  );
}


/** What can be done to the selection: delete, duplicate, turn, align, numbers, colours, words. */
function SelectionPanel({
  t,
  state,
  dispatch,
}: {
  t: T;
  state: ReturnType<typeof initialEditorState>;
  dispatch: React.Dispatch<Parameters<typeof diagramEditorReducer>[1]>;
}) {
  const { diagram, selected } = state;
  const only = selected.length === 1 ? selected[0] : null;
  const players = selected.filter((r) => r.list === 'players');
  const pointItems = selected.filter((r) => r.list === 'players' || r.list === 'objects' || r.list === 'texts');
  const rotatable = selected.some((r) => isRotatable(diagram, r));
  const player = only?.list === 'players' ? diagram.players[only.index] : null;
  const object = only?.list === 'objects' ? diagram.objects[only.index] : null;
  const arrow = only?.list === 'arrows' ? diagram.arrows[only.index] : null;
  const zone = only?.list === 'zones' ? diagram.zones[only.index] : null;
  const text = only?.list === 'texts' ? diagram.texts[only.index] : null;
  const colouredObjects = selected.filter((r) => r.list === 'objects' && COLOURED_OBJECTS.includes(diagram.objects[r.index].type as DrillObjectType));
  const nextNumber = Math.min(TRAINING_LIMITS.DIAGRAM_ORDER_MAX, Math.max(0, ...diagram.arrows.map((a) => a.n ?? 0)) + 1);
  const label = (key: string, fallback: string, opts?: Record<string, unknown>) => t(`training.diagram.${key}`, fallback, opts);
  const FIELD = 'h-11 min-w-0 rounded-[12px] border border-white/[0.08] bg-[#0b1222] px-3 text-[16px] text-ink placeholder:text-ink-3 focus:border-action/60 focus:outline-none';

  return (
    <div className="flex flex-col gap-2.5 rounded-[14px] border border-white/10 bg-surface p-3" data-testid="diagram-selection">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-auto text-[13px] font-semibold uppercase tracking-[0.08em] text-ink-3" data-testid="diagram-selection-count">
          {label('selectedCount', '{{n}} selected', { n: selected.length })}
        </span>
        <button type="button" onClick={() => dispatch({ type: 'deselect' })} className={`${ACTION} s1-ghost text-ink`} data-testid="diagram-done">
          <HiCheck className="h-5 w-5" aria-hidden="true" />
          {label('done', 'Done')}
        </button>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        <button type="button" onClick={() => dispatch({ type: 'duplicate' })} className={`${ACTION_TILE} border border-white/10 bg-surface-2 text-ink`} data-testid="diagram-duplicate">
          <HiOutlineDocumentDuplicate className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
          <span className="max-w-full break-words">{label('duplicate', 'Duplicate')}</span>
        </button>
        <button
          type="button"
          onClick={() => dispatch({ type: 'rotate', deg: 90 })}
          disabled={!rotatable}
          className={`${ACTION_TILE} border border-white/10 bg-surface-2 text-ink disabled:opacity-35`}
          data-testid="diagram-rotate"
        >
          <HiOutlineArrowPath className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
          <span className="max-w-full break-words">{label('rotate', 'Turn 90°')}</span>
        </button>
        <button type="button" onClick={() => dispatch({ type: 'deleteSelected' })} className={`${ACTION_TILE} bg-loss/15 text-loss`} data-testid="diagram-delete">
          <HiOutlineTrash className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
          <span className="max-w-full break-words">{label('deleteItem', 'Delete')}</span>
        </button>
      </div>

      {pointItems.length > 1 && (
        <div role="group" aria-label={label('align', 'Line up')} className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => dispatch({ type: 'align', how: 'row' })} className={chipClass(false)} data-testid="diagram-align-row">
            {label('alignRow', 'In a row')}
          </button>
          <button type="button" onClick={() => dispatch({ type: 'align', how: 'column' })} className={chipClass(false)} data-testid="diagram-align-column">
            {label('alignColumn', 'In a column')}
          </button>
          <button type="button" onClick={() => dispatch({ type: 'align', how: 'spread' })} className={chipClass(false)} data-testid="diagram-align-spread">
            {label('alignSpread', 'Even gaps')}
          </button>
          {players.length > 1 && (
            <button type="button" onClick={() => dispatch({ type: 'numberPlayers' })} className={chipClass(false)} data-testid="diagram-number-players">
              {label('numberPlayers', 'Number 1, 2, 3')}
            </button>
          )}
        </div>
      )}

      {player && (
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            type="text"
            value={player.label ?? ''}
            maxLength={TRAINING_LIMITS.DIAGRAM_LABEL_MAX}
            onChange={(e) => dispatch({ type: 'setPlayer', patch: { label: e.target.value } })}
            placeholder={label('playerLabelPlaceholder', 'No.')}
            aria-label={label('playerLabel', 'Number or letter')}
            className={`${FIELD} w-20 text-center`}
            data-testid="diagram-player-label-input"
          />
          {(['A', 'B', 'N'] as const).map((side) => (
            <button
              key={side}
              type="button"
              aria-pressed={player.side === side}
              onClick={() => dispatch({ type: 'setPlayer', patch: { side } })}
              className={chipClass(player.side === side)}
              data-testid={`diagram-player-side-${side}`}
            >
              {side === 'N' ? toolLabel(t, 'playerN') : side}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={!!player.gk}
            onClick={() => dispatch({ type: 'setPlayer', patch: { gk: !player.gk } })}
            className={chipClass(!!player.gk)}
            data-testid="diagram-player-gk"
          >
            {label('goalkeeper', 'Goalkeeper')}
          </button>
        </div>
      )}

      {object?.type === 'coach' && (
        <input
          type="text"
          value={object.label ?? ''}
          maxLength={TRAINING_LIMITS.DIAGRAM_TAG_MAX}
          onChange={(e) => dispatch({ type: 'setObject', patch: { label: e.target.value } })}
          placeholder={label('coachTagPlaceholder', 'Coach name')}
          aria-label={label('coachTag', 'Name tag')}
          className={FIELD}
          data-testid="diagram-coach-tag-input"
        />
      )}

      {colouredObjects.length > 0 && (
        <ColorSwatches
          t={t}
          value={colouredObjects.length === 1 ? diagram.objects[colouredObjects[0].index].color : undefined}
          onPick={(color) => dispatch({ type: 'setObject', patch: { color } })}
          label={label('colour', 'Colour')}
          testId="diagram-object-color"
        />
      )}

      {text && (
        <input
          type="text"
          defaultValue={text.text}
          key={`text-${only?.index}`}
          maxLength={TRAINING_LIMITS.DIAGRAM_TEXT_MAX}
          onChange={(e) => dispatch({ type: 'setText', text: e.target.value })}
          aria-label={label('textLabel', 'Text on the field')}
          className={FIELD}
          data-testid="diagram-text-input"
          autoFocus
        />
      )}

      {arrow && (
        <div className="flex flex-col gap-2">
          <div role="group" aria-label={label('arrowKind', 'Arrow')} className="flex flex-wrap gap-1.5">
            {(['pass', 'run', 'drib'] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={arrow.kind === k}
                onClick={() => dispatch({ type: 'setArrow', patch: { kind: k } })}
                className={chipClass(arrow.kind === k)}
                data-testid={`diagram-arrow-kind-${k}`}
              >
                {toolLabel(t, k)}
              </button>
            ))}
            {arrow.bend !== undefined && (
              <button type="button" onClick={() => dispatch({ type: 'setArrow', patch: { bend: 0 } })} className={chipClass(false)} data-testid="diagram-arrow-straighten">
                {label('straighten', 'Straighten')}
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <span id="diagram-arrow-order" className="text-[14px] font-semibold text-ink-2">
              {label('order', 'Order')}
            </span>
            {arrow.n === undefined ? (
              <button
                type="button"
                onClick={() => dispatch({ type: 'setArrow', patch: { n: nextNumber } })}
                className={chipClass(false)}
                aria-describedby="diagram-arrow-order"
                data-testid="diagram-arrow-number-add"
              >
                {label('orderAdd', 'Add number {{n}}', { n: nextNumber })}
              </button>
            ) : (
              <div role="group" aria-labelledby="diagram-arrow-order" className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'setArrow', patch: { n: arrow.n! - 1 < 1 ? null : arrow.n! - 1 } })}
                  aria-label={label('orderLess', 'Smaller number')}
                  className={`flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-surface-2 ${BTN_FOCUS}`}
                >
                  <HiMinus className="h-5 w-5" aria-hidden="true" />
                </button>
                <span className="w-8 text-center text-[17px] font-bold tabular-nums" data-testid="diagram-arrow-number-value">
                  {arrow.n}
                </span>
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'setArrow', patch: { n: arrow.n! + 1 } })}
                  disabled={arrow.n >= TRAINING_LIMITS.DIAGRAM_ORDER_MAX}
                  aria-label={label('orderMore', 'Bigger number')}
                  className={`flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-surface-2 disabled:opacity-35 ${BTN_FOCUS}`}
                >
                  <HiPlus className="h-5 w-5" aria-hidden="true" />
                </button>
                <button type="button" onClick={() => dispatch({ type: 'setArrow', patch: { n: null } })} className={chipClass(false)} data-testid="diagram-arrow-number-off">
                  {label('orderOff', 'No number')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {zone && (
        <div className="flex flex-col gap-2">
          {zone.kind !== 'line' && (
            <div role="group" aria-label={label('shade', 'Shading')} className="flex gap-1.5">
              {(['light', 'dark'] as const).map((shade) => {
                const on = (zone.shade ?? 'light') === shade;
                return (
                  <button
                    key={shade}
                    type="button"
                    aria-pressed={on}
                    onClick={() => dispatch({ type: 'setZone', patch: { shade: shade === 'light' ? null : 'dark' } })}
                    className={chipClass(on)}
                    data-testid={`diagram-zone-shade-${shade}`}
                  >
                    {shade === 'light' ? label('shadeLight', 'Light') : label('shadeDark', 'Dark')}
                  </button>
                );
              })}
            </div>
          )}
          <ColorSwatches t={t} value={zone.color} onPick={(color) => dispatch({ type: 'setZone', patch: { color } })} label={label('colour', 'Colour')} testId="diagram-zone-color" />
        </div>
      )}
    </div>
  );
}
