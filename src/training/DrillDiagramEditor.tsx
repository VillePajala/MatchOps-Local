'use client';

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  HiArrowUturnLeft,
  HiOutlineArrowsPointingOut,
  HiOutlineArrowPath,
  HiOutlineArrowLeft,
  HiOutlineArrowRight,
  HiOutlineCursorArrowRays,
  HiOutlineDocumentDuplicate,
  HiOutlinePencil,
  HiOutlineRectangleGroup,
  HiOutlineSquares2X2,
  HiOutlineSquaresPlus,
  HiOutlineSwatch,
  HiOutlineTrash,
  HiCheck,
  HiChevronDown,
  HiEllipsisHorizontal,
  HiMinus,
  HiPause,
  HiPlay,
  HiPlus,
  HiXMark,
} from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { PITCH_LENGTH, PITCH_WIDTH } from '@/playbook/types';
import type { GameType } from '@/types/game';
import { chipSelectedStyle, chipStyle, inlineFieldStyle } from '@/styles/modalStyles';
import DrillDiagramBoard, { boardDiscRadius, usePhasePlayback, type BoardPreview } from './DrillDiagramBoard';
import {
  COLOURED_OBJECTS,
  DIAGRAM_SIZE_STEPS,
  ITEM_SCALE_STEPS,
  TOOLBAR_TOOLS,
  addFormation,
  countDiagram,
  diagramAspect,
  diagramAtFrame,
  diagramEditorReducer,
  emptyDiagram,
  evenK,
  frameCount,
  groupAnchor,
  handlesFor,
  hitHandle,
  hitTest,
  initialEditorState,
  insertVia,
  isArrowTool,
  isDiagramEmpty,
  isObjectTool,
  isRotatable,
  isZoneTool,
  itemScaleOf,
  ownScale,
  sameRef,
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
import { FullscreenShell, boardToBox, boxToBoard, fitBoard, turnedBoardStyle, turnedNudge, useElementSize, useLandscape, type BoardFit } from './DiagramFullscreen';
import {
  DIAGRAM_COLORS,
  PEN_COLORS,
  TRAINING_LIMITS,
  type DiagramColor,
  type DrillDiagram,
  type DrillDiagramArea,
  type DrillDiagramDrawing,
  type DrillObjectType,
  type PenColor,
  type PenWidth,
} from './types';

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
 * - A selected arrow is a route: a tap or a drag on its line adds a waypoint
 *   there (an old single bend becomes the first one), the round handles move
 *   them, and a double-tap on one - or its small "x" after a tap - takes it
 *   away (a slalom between cones). A drag on an arrow that is not selected
 *   still moves the whole arrow.
 * - "Kynä" (the pen, under More): the finger draws a free line, simplified
 *   and smoothed when it lifts; its colour (white / yellow / red) and width
 *   are picked under the board. A stroke is selected, moved, recoloured and
 *   deleted like any item.
 * - Select: tap an item, then tap where it goes, or drag over several items to
 *   select them all; "Select several" adds with taps. A small popover over
 *   the full screen, on the side away from the selection, sizes, duplicates,
 *   turns, deletes, aligns, numbers and colours it.
 * The board does not scroll the page while a finger is on it (touch-action:
 * none). Every change is one undo step; Clear empties the board (undoable).
 *
 * Keyboard: the board is focusable. Enter / Space taps its centre with the
 * current tool; arrow keys move the selection (Shift: further); Delete
 * removes it; R turns it; Escape lets go of it.
 *
 * The full screen is THE editing mode (owner 2026-12-10). In the form the
 * picture is a preview only: a tap opens the full screen - the same editor
 * state, nothing copied - and "Done", Escape or the phone's back return to
 * the form with the drawing kept (see DiagramFullscreen.tsx).
 * - The top: Undo, "Size" (the size of every mark, one tap away), "..." (the
 *   area, ready-made layouts, snapping, select several, team colours, moving
 *   or deleting a phase, clear) and Done; the phases (1 2 3 +, play) under
 *   them in portrait, between them in landscape.
 * - The pitch: the largest board the room allows. An empty board shows the
 *   area and a small "Ready-made layout" chip; the hint is a tip that fades
 *   after TIP_MS or at the first touch (screen readers hear it from a live
 *   region that never fades).
 * - The bottom: the tool row - the most used tools, the last tool used and
 *   More (the palette).
 * - Orientation follows the phone: the board's display turns 90 degrees where
 *   that lies the pitch's long side along the screen's (#23, fitBoard /
 *   boxToBoard). The stored drawing keeps its one orientation, and what is
 *   read (players' numbers, the coach, cones, texts) stays upright on the
 *   screen (objectDrawnRot / textDrawnRot in diagram.ts).
 */

/** The areas offered (quarter is kept for stored data but not offered). */
const AREAS: DrillDiagramArea[] = ['half', 'full', 'grid'];

/** How long a new tip stays on the pitch (#22) unless the board is touched first. */
export const TIP_MS = 2000;

/** Minimum tap target radius in pixels (44 px across). */
const HIT_RADIUS = 22;
/** A finger that moves less than this is a tap, not a drag. */
const DRAG_THRESHOLD = 6;
/** Two taps on one waypoint within this time take it away. */
const DOUBLE_TAP_MS = 400;
/** The pen keeps a point once the finger has moved this far (pixels). */
const PEN_STEP_PX = 3;

/** The portrait palette starts with the arrows its short tool row leaves out. */
const FULLSCREEN_ARROWS: { id: string; tools: DiagramTool[] } = { id: 'arrows', tools: ['pass', 'run', 'drib'] };
/**
 * The tool row at the bottom (owner 2026-12-06 / 2026-12-10): the most used
 * tools, then the last one used and More. Portrait has six places, landscape eight.
 */
const FULLSCREEN_TOOLS: readonly DiagramTool[] = ['select', 'playerA', 'playerB', 'pass'];
const FULLSCREEN_TOOLS_WIDE: readonly DiagramTool[] = ['select', 'playerA', 'playerB', 'pass', 'run', 'drib'];

/** The palette's sections (the toolbar has the most used tools). */
const PALETTE: { id: string; tools: DiagramTool[] }[] = [
  { id: 'people', tools: ['playerN', 'gkA', 'gkB', 'coach'] },
  { id: 'equipment', tools: ['marker', 'cone', 'cone_tall', 'pin', 'pole', 'mannequin', 'ladder', 'hurdle', 'ring'] },
  { id: 'goals', tools: ['goal', 'goal_small', 'ball', 'balls'] },
  { id: 'zones', tools: ['zone_rect', 'zone_circle', 'zone_line'] },
  { id: 'draw', tools: ['pen', 'text'] },
];

const FORMATION_SECTIONS: { id: string; ids: FormationId[] }[] = [
  { id: 'warmup', ids: ['linesFacing', 'freeDribble', 'line3', 'line4', 'line5'] },
  { id: 'drills', ids: ['rondo4v1', 'rondo5v2', 'slalom', 'ladder'] },
  { id: 'teams', ids: ['teams2', 'teams3', 'teams4', 'teams5'] },
];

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
  pen: 'Pen',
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
  zones: 'Areas',
  draw: 'Draw and write',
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
        <PlayerShape r={9} fill={teamHex(diagram, side)} gk={tool.startsWith('gk')} neutral={side === 'N'} />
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
    case 'pen':
      return (
        <svg {...common}>
          <path d="M3 19 C6 12, 9 21, 12 15 S17 9, 19 12" fill="none" stroke="#ffd27a" strokeWidth={2} strokeLinecap="round" />
          <path d="M17.5 4.5 L21.5 8.5 L13 17 L8.8 18.2 L10 14 Z" fill="#fff" stroke="#0f172a" strokeWidth={0.8} strokeLinejoin="round" />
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

/** The house chips (X9), a little lower to fit the selection panel. */
const chipClass = (on: boolean) => `${on ? chipSelectedStyle : chipStyle} min-h-10! py-1.5!`;

const SIZE_KEYS: Record<number, { key: string; fallback: string }> = {
  0.5: { key: 'xs', fallback: 'Very small' },
  0.75: { key: 's', fallback: 'Small' },
  1: { key: 'm', fallback: 'Normal' },
  1.25: { key: 'l', fallback: 'Large' },
};
/** The drawing's size for the marks by name; a stored size between the steps as a percentage. */
function sizeName(t: T, value: number): string {
  const named = SIZE_KEYS[value];
  return named
    ? t(`training.diagram.sizeName.${named.key}`, named.fallback)
    : t('training.diagram.itemSizeValue', '{{n}}%', { n: Math.round(value * 100) });
}
/** The selection popover's round icon actions (40 px: seven of them fit a 320 px phone). */
const ICON_ACTION = `flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink disabled:opacity-35 ${BTN_FOCUS}`;

interface DrillDiagramEditorProps {
  value: DrillDiagram | null;
  gameType?: GameType;
  onChange: (diagram: DrillDiagram | null) => void;
  /** Told when the full screen opens / closes (the drill editor stands its Escape down meanwhile). */
  onFullscreenChange?: (open: boolean) => void;
  /** Faint strokes over the board, never edited or saved (the AI draft's sketch, #35). */
  overlay?: readonly DrillDiagramDrawing[];
}

type Target =
  | { kind: 'handle'; handle: HandleKind; index?: number }
  | { kind: 'item'; hit: DiagramItemRef }
  /** The line of the selected arrow: a drag puts a new waypoint in at `at` (its index will be `index`). */
  | { kind: 'route'; at: DiagramPoint; index: number }
  | { kind: 'pen' }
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

export default function DrillDiagramEditor({ value, gameType = 'soccer', onChange, onFullscreenChange, overlay }: DrillDiagramEditorProps) {
  const { t } = useTranslation();
  const [state, dispatch] = useReducer(diagramEditorReducer, value, initialEditorState);
  const { diagram, doc, frame, tool, selected, arrowStart, full, past, multi, snap, recent } = state;
  const frames = frameCount(doc);
  const [sheet, setSheet] = useState<'palette' | 'formations' | 'colors' | null>(null);
  /** The open menu of the top bar (#22) or of the empty board's area chip (`menuAt`). */
  const [menu, setMenu] = useState<'area' | 'actions' | 'size' | null>(null);
  const [menuAt, setMenuAt] = useState<'bar' | 'pitch'>('bar');
  const areaTriggerRef = useRef<HTMLButtonElement>(null);
  const actionsTriggerRef = useRef<HTMLButtonElement>(null);
  const sizeTriggerRef = useRef<HTMLButtonElement>(null);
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
    // The whole drill goes up (every frame), not only the frame shown.
    onChangeRef.current(isDiagramEmpty(doc) ? null : doc);
  }, [doc, dragging]);

  // Phases (#33): "Play" in the frame strip previews the drill on the board; any touch stops it.
  const playback = usePhasePlayback(doc);
  const [previewOn, setPreviewOn] = useState(false);
  // The preview ends with the playback (it stops on the last frame).
  const previewing = previewOn && playback.playing;
  const startPreview = () => {
    if (previewing) {
      playback.toggle();
      setPreviewOn(false);
      return;
    }
    setMenu(null);
    dispatch({ type: 'deselect' });
    setPreviewOn(true);
    playback.goTo(0);
    playback.toggle();
  };
  const stopPreview = () => {
    if (!previewing) return;
    playback.toggle();
    setPreviewOn(false);
  };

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
  const inlineWidth = Math.max(200, Math.floor(Math.min(containerW > 0 ? containerW : 340, viewportH * 0.45 * aspect)));
  /** The form's preview shows frame 1 (a phased drill says so with a badge). */
  const firstFrame = useMemo(() => diagramAtFrame(doc, 0), [doc]);

  // Full screen (#21): the board fills its slot of the overlay; turning the phone only changes the layout.
  const [fullscreen, setFullscreenState] = useState(false);
  const onFullscreenRef = useRef(onFullscreenChange);
  useLayoutEffect(() => {
    onFullscreenRef.current = onFullscreenChange;
  });
  const setFullscreen = useCallback((open: boolean) => {
    setMenu(null);
    setFullscreenState(open);
    onFullscreenRef.current?.(open);
  }, []);
  const closeFullscreen = useCallback(() => setFullscreen(false), [setFullscreen]);
  const landscape = useLandscape();
  const [slotRef, slot] = useElementSize<HTMLDivElement>();
  // #23: the largest board in the room between the top (bar, phases) and the tool row, its display
  // turned 90 degrees where the pitch's long side then lies along the screen's (fitBoard). The
  // stored drawing never turns: the finger maps back (boxToBoard), and what is read stays upright
  // (turnDeg: objectDrawnRot / textDrawnRot).
  const showStrip = !isDiagramEmpty(diagram) || frames > 1;
  const fit: BoardFit = fullscreen
    ? fitBoard(slot, aspect, inlineWidth, { landscape })
    : { width: inlineWidth, height: Math.round(inlineWidth / aspect), turned: false, boxW: inlineWidth, boxH: Math.round(inlineWidth / aspect) };
  const { width, height, turned } = fit;
  const turnDeg = turned ? 90 : 0;
  const disc = boardDiscRadius(width);

  const only = selected.length === 1 ? selected[0] : null;
  // The waypoint last touched on the selected arrow (it shows an "x"); let go with the selection.
  const onlyKey = only ? `${only.list}:${only.index}` : '';
  const [touchedVia, setTouchedVia] = useState<{ key: string; index: number } | null>(null);
  // Let go of it with the selection (a render-time reset, so a later reselection starts without an "x").
  if (touchedVia && touchedVia.key !== onlyKey) setTouchedVia(null);
  const activeVia = touchedVia && touchedVia.key === onlyKey ? touchedVia.index : null;
  const setActiveVia = (index: number | null) => setTouchedVia(index === null ? null : { key: onlyKey, index });
  // Handles hide while something is dragged (the finger is on one).
  const handles = useMemo(
    () => (dragging ? [] : handlesFor(diagram, only, width, height, disc, activeVia, turnDeg)),
    [diagram, only, width, height, disc, dragging, activeVia, turnDeg],
  );
  const newText = t('training.diagram.newText', 'Text');

  // ---- pointer handling (tap, drag, handles, drawn arrows / zones, lasso) ----
  const boardRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  /** The pen's path so far (diagram units) and the last kept point in pixels. */
  const stroke = useRef<{ points: DiagramPoint[]; lastPx: DiagramPoint } | null>(null);
  /** The last tap on a waypoint (a second one soon after takes it away). */
  const lastViaTap = useRef<{ index: number; time: number } | null>(null);
  /** The finger in the board's own pixels (a turned display maps back, see boxToBoard). */
  const local = (e: React.PointerEvent): { px: DiagramPoint; at: DiagramPoint; w: number; h: number } => {
    const rect = boardRef.current?.getBoundingClientRect();
    const p = boxToBoard(e.clientX - (rect?.left ?? 0), e.clientY - (rect?.top ?? 0), rect?.width || fit.boxW, rect?.height || fit.boxH, turned);
    return { px: [p.x, p.y], at: toDiagramPoint(p.x, p.y, p.w, p.h), w: p.w, h: p.h };
  };

  const tapAt = useCallback(
    (at: DiagramPoint, w: number, h: number) => {
      const hit = tool === 'select' ? hitTest(diagram, at, w, h, HIT_RADIUS, boardDiscRadius(w), turnDeg) : null;
      const snapPoint = isArrowTool(tool) ? snapToPlayer(diagram, at, w, h, HIT_RADIUS) : undefined;
      dispatch({ type: 'tap', at, hit, snap: snapPoint, text: newText });
    },
    [diagram, tool, newText, turnDeg],
  );

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (previewing) {
      // A touch during the preview only stops it (the board is back on the frame being edited).
      stopPreview();
      return;
    }
    // The first touch puts the tip away (#22).
    setTipGone(hint);
    const { px, at, w, h } = local(e);
    let target: Target;
    const handle = hitHandle(handlesFor(diagram, only, w, h, boardDiscRadius(w), activeVia, turnDeg), px, HIT_RADIUS);
    if (handle) target = { kind: 'handle', handle: handle.kind, index: handle.index };
    else if (tool === 'pen') {
      target = { kind: 'pen' };
      stroke.current = { points: [at], lastPx: px };
    } else if (isArrowTool(tool)) target = { kind: 'arrow', tool, from: snapToPlayer(diagram, at, w, h, HIT_RADIUS) };
    else if (isZoneTool(tool)) target = { kind: 'zone', tool };
    else {
      const hit = hitTest(diagram, at, w, h, HIT_RADIUS, boardDiscRadius(w), turnDeg);
      // On the line of the one selected arrow: shape its route (a new waypoint follows the finger).
      const route = hit && only && !multi && hit.list === 'arrows' && sameRef(hit, only) ? insertVia(diagram.arrows[hit.index], at, diagram.area) : null;
      if (route) target = { kind: 'route', at, index: route.index };
      else target = hit ? { kind: 'item', hit } : { kind: 'empty' };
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
      else if (g.target.kind === 'handle' || g.target.kind === 'route') dispatch({ type: 'dragStart' });
    }
    switch (g.target.kind) {
      case 'item':
        dispatch({ type: 'dragMove', dx: at[0] - g.startAt[0], dy: at[1] - g.startAt[1] });
        break;
      case 'handle':
        // The "x" is not dragged.
        if (g.target.handle !== 'viaRemove') dispatch({ type: 'dragHandle', handle: g.target.handle, at, index: g.target.index, turn: turnDeg });
        break;
      case 'route':
        dispatch({ type: 'dragHandle', handle: 'via', at, insertAt: g.target.at });
        break;
      case 'pen': {
        const s = stroke.current;
        if (s && Math.hypot(px[0] - s.lastPx[0], px[1] - s.lastPx[1]) >= PEN_STEP_PX) {
          s.points.push(at);
          s.lastPx = px;
          setPreview({ kind: 'stroke', points: [...s.points], color: state.pen.color, w: state.pen.w });
        }
        break;
      }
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
    const path = stroke.current;
    stroke.current = null;
    if (!g.moved) {
      const target = g.target;
      if (target.kind === 'handle') {
        // A tap on a handle never moves the item onto the handle's spot. On a waypoint it
        // shows the "x" (a second tap soon after removes the point); the "x" removes it.
        if (target.handle === 'viaRemove' && target.index !== undefined) {
          dispatch({ type: 'removeVia', index: target.index });
          setActiveVia(null);
        } else if (target.handle === 'via' && target.index !== undefined) {
          const last = lastViaTap.current;
          const now = Date.now();
          if (last && last.index === target.index && now - last.time <= DOUBLE_TAP_MS) {
            dispatch({ type: 'removeVia', index: target.index });
            setActiveVia(null);
            lastViaTap.current = null;
          } else {
            setActiveVia(target.index);
            lastViaTap.current = { index: target.index, time: now };
          }
        }
        return;
      }
      if (target.kind === 'pen') return;
      tapAt(g.startAt, w, h);
      // A tap on the selected arrow's line put a waypoint there: it is the one to drag or take away.
      if (target.kind === 'route' && tool === 'select') setActiveVia(target.index);
      return;
    }
    switch (g.target.kind) {
      case 'item':
        dispatch({ type: 'dragEnd' });
        break;
      case 'handle':
        dispatch({ type: 'dragEnd' });
        if (g.target.handle === 'via' && g.target.index !== undefined) setActiveVia(g.target.index);
        break;
      case 'route':
        dispatch({ type: 'dragEnd' });
        setActiveVia(g.target.index);
        break;
      case 'pen':
        if (path) dispatch({ type: 'drawStroke', points: [...path.points, at] });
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
    stroke.current = null;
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
    // Screen directions in even units; a turned display maps them onto the board.
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[e.key]) {
      e.preventDefault();
      const [dx, dy] = turnedNudge(moves[e.key][0], moves[e.key][1], turned);
      dispatch({ type: 'nudge', dx, dy: dy / k });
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
  else if (only?.list === 'arrows') hint = t('training.diagram.hintRoute', 'Drag the line to add a bend point. Double-tap a point to remove it.');
  else if (selected.length === 1) hint = t('training.diagram.hintMove', 'Drag it, or tap a new spot. The handles turn, bend and resize.');
  else if (tool === 'select' && frame > 0 && !multi) {
    hint = t('training.phases.hintFrame', 'Phase {{n}}: move the players and the ball to where they go.', { n: frame + 1 });
  } else if (tool === 'select') {
    hint = multi
      ? t('training.diagram.hintMulti', 'Tap items to add them to the selection.')
      : t('training.diagram.hintSelect', 'Tap an item to select it, or drag over several.');
  } else if (isArrowTool(tool)) {
    hint = arrowStart
      ? t('training.diagram.hintArrowEnd', 'Tap where the arrow ends.')
      : t('training.diagram.hintArrowStart', 'Drag from start to end, or tap the start.');
  } else if (tool === 'pen') {
    hint = t('training.diagram.hintPen', 'Draw with your finger. Pick the colour below.');
  } else if (isZoneTool(tool)) {
    hint = t('training.diagram.hintZone', 'Tap the field, or drag its size: {{tool}}', { tool: toolLabel(t, tool) });
  } else {
    hint = t('training.diagram.hintPlace', 'Tap the field to place: {{tool}}', { tool: toolLabel(t, tool) });
  }

  // #22: the hint is a tip on the pitch. Each new hint shows for TIP_MS, or until the board is touched;
  // screen readers hear every hint from the live region (it never fades).
  const [tipGone, setTipGone] = useState<string | null>(null);
  useEffect(() => {
    const id = window.setTimeout(() => setTipGone(hint), TIP_MS);
    return () => window.clearTimeout(id);
  }, [hint]);
  // In landscape the selection popover sits beside the item and would cover the tip: the tip waits.
  const tipVisible = tipGone !== hint && !(fullscreen && landscape && selected.length > 0);
  // On the full screen Escape first lets go of the selection (its popover), then closes.
  useEscapeToClose(fullscreen && selected.length > 0 && sheet === null && menu === null, () => dispatch({ type: 'deselect' }));

  const pickTool = (k: DiagramTool) => {
    dispatch({ type: 'tool', tool: k });
    setSheet(null);
  };
  const empty = isDiagramEmpty(diagram);
  // Portrait's short tool row has no Run / Dribble: a tool picked from the palette shows in the
  // "last used" slot while it is on, so the tool in use is always in view.
  const rowTools: readonly DiagramTool[] = landscape ? FULLSCREEN_TOOLS_WIDE : FULLSCREEN_TOOLS;
  const recentTool = rowTools.includes(tool) ? (TOOLBAR_TOOLS.includes(recent) || rowTools.includes(recent) ? 'marker' : recent) : tool;

  const openMenu = (which: 'area' | 'actions' | 'size', at: 'bar' | 'pitch' = 'bar') => {
    setMenuAt(at);
    setMenu(menu === which ? null : which);
  };
  const areaName = (a: DrillDiagramArea) => t(`training.diagram.areaName.${a}`, AREA_FALLBACK[a]);
  const areaChoices = diagram.area === 'quarter' ? [...AREAS, 'quarter' as const] : AREAS;
  const menuItem = `flex min-h-[48px] w-full items-center gap-3 rounded-[12px] px-3 text-left text-[15px] font-semibold text-ink hover:bg-white/[0.06] focus:bg-white/[0.08] focus:outline-none disabled:opacity-35`;
  const closeMenu = () => setMenu(null);
  const chipButton = `pointer-events-auto flex h-11 min-w-0 items-center gap-1.5 rounded-full border border-white/15 bg-black/70 pl-3 pr-2.5 text-[14px] font-semibold text-white shadow-lg ${BTN_FOCUS}`;

  const areaMenu = (
    <BarMenu
      label={t('training.diagram.area', 'Area')}
      onClose={closeMenu}
      triggerRef={menuAt === 'pitch' ? areaTriggerRef : actionsTriggerRef}
      align="start"
      testId="diagram-area-menu"
    >
      {areaChoices.map((a) => (
        <button
          key={a}
          type="button"
          role="menuitemradio"
          aria-checked={diagram.area === a}
          onClick={() => {
            dispatch({ type: 'area', area: a });
            closeMenu();
          }}
          className={`${menuItem} ${diagram.area === a ? 'text-action' : ''}`}
          data-testid={`diagram-area-${a}`}
        >
          <AreaPictogram area={a} className="h-9 w-9 flex-shrink-0" />
          <span className="flex-1">{areaName(a)}</span>
          {diagram.area === a && <HiCheck className="h-5 w-5 flex-shrink-0" aria-hidden="true" />}
        </button>
      ))}
    </BarMenu>
  );

  // The empty board (owner 2026-12-10): the area and a small "Ready-made layout" chip on the pitch.
  // Both go away with the first item (the area stays under "...", the layouts too).
  const showEmptyChips = empty && !previewing;
  const emptyChips = showEmptyChips ? (
    <div className="pointer-events-none absolute inset-x-0 top-2 z-[2] flex flex-wrap justify-center gap-1.5 px-2" data-testid="diagram-empty-chips">
      <button
        type="button"
        ref={areaTriggerRef}
        aria-haspopup="menu"
        aria-expanded={menu === 'area'}
        aria-label={t('training.diagram.areaChip', 'Area: {{area}}', { area: areaName(diagram.area) })}
        onClick={() => openMenu('area', 'pitch')}
        className={chipButton}
        data-testid="diagram-area-open"
      >
        <AreaPictogram area={diagram.area} className="h-6 w-6 flex-shrink-0" />
        <span className="truncate">{areaName(diagram.area)}</span>
        <HiChevronDown className="h-4 w-4 flex-shrink-0 text-white/70" aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          closeMenu();
          setSheet('formations');
        }}
        className={chipButton}
        data-testid="diagram-layout-chip"
      >
        <HiOutlineRectangleGroup className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
        <span className="truncate">{t('training.diagram.layoutChip', 'Ready-made layout')}</span>
        <HiChevronDown className="h-4 w-4 flex-shrink-0 text-white/70" aria-hidden="true" />
      </button>
      {menu === 'area' && menuAt === 'pitch' && <div className="pointer-events-auto absolute left-2 top-12">{areaMenu}</div>}
    </div>
  ) : null;

  const pitch = (
    <div className="relative flex-shrink-0" style={{ width: fit.boxW, height: fit.boxH }} data-testid="drill-diagram-box" data-turned={turned ? 'true' : undefined}>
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
        style={{ touchAction: 'none', width, height, ...(turned ? turnedBoardStyle(height) : {}) }}
        className={`select-none ${BTN_FOCUS}`}
        data-testid="drill-diagram-surface"
      >
        <DrillDiagramBoard
          diagram={previewing ? playback.diagram : diagram}
          width={width}
          gameType={gameType}
          selected={previewing ? undefined : selected}
          arrowStart={previewing ? null : arrowStart}
          handles={previewing ? undefined : handles}
          preview={previewing ? null : preview}
          grid={snap && !previewing}
          ariaLabel={summary}
          turn={turnDeg}
          arrowOpacity={previewing ? playback.arrowOpacity : 1}
          overlay={overlay}
        />
      </div>
      <p id="drill-diagram-hint" aria-live="polite" className="sr-only" data-testid="drill-diagram-hint">
        {hint}
      </p>
      {emptyChips}
      <div className={`pointer-events-none absolute inset-x-0 flex justify-center px-3 ${showEmptyChips ? 'bottom-2' : 'top-2'}`} aria-hidden="true">
        <span
          className={`max-w-full rounded-full bg-black/65 px-3 py-1 text-center text-[13px] font-semibold leading-snug shadow-lg transition-opacity duration-500 ${
            full ? 'text-loss' : 'text-white'
          } ${tipVisible ? 'opacity-100' : 'opacity-0'}`}
          data-testid="diagram-tip"
          data-visible={tipVisible ? 'true' : 'false'}
        >
          {hint}
        </span>
      </div>
    </div>
  );

  const undoLabel = t('training.diagram.undo', 'Undo');
  const moreButton = (
    <ToolButton label={t('training.diagram.more', 'More')} onClick={() => setSheet('palette')} testId="diagram-palette-open" compact={!landscape}>
      <HiOutlineSquaresPlus className="h-[26px] w-[26px]" aria-hidden="true" />
    </ToolButton>
  );

  // ---- the top of the full screen: Undo, Size, "...", the phases and Done ----
  const iconButton = (extra: string) => `flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink disabled:opacity-35 ${BTN_FOCUS} ${extra}`;
  const scale = itemScaleOf(diagram);
  const sizeChip = (
    <button
      type="button"
      ref={sizeTriggerRef}
      aria-haspopup="menu"
      aria-expanded={menu === 'size'}
      aria-label={t('training.diagram.sizeChip', 'Size of marks: {{size}}', { size: sizeName(t, scale) })}
      onClick={() => openMenu('size')}
      className={`flex h-11 min-w-0 shrink items-center gap-1.5 rounded-full border border-white/10 bg-surface-2 pl-3.5 pr-2.5 text-[14px] font-semibold text-ink ${BTN_FOCUS}`}
      data-testid="diagram-size-open"
    >
      <span className="flex-shrink-0 text-ink-3">{t('training.diagram.sizeShort', 'Size')}</span>
      <span className="truncate" data-testid="diagram-size-value">
        {sizeName(t, scale)}
      </span>
      <HiChevronDown className="h-4 w-4 flex-shrink-0 text-ink-3" aria-hidden="true" />
    </button>
  );
  const actionsButton = (
    <button
      type="button"
      ref={actionsTriggerRef}
      aria-haspopup="menu"
      aria-expanded={menu === 'actions'}
      aria-label={t('training.diagram.actions', 'More actions')}
      title={t('training.diagram.actions', 'More actions')}
      onClick={() => openMenu('actions')}
      className={iconButton('')}
      data-testid="diagram-actions-open"
    >
      <HiEllipsisHorizontal className="h-6 w-6" aria-hidden="true" />
    </button>
  );
  const menus = (
    <>
      {menu === 'area' && menuAt === 'bar' && areaMenu}
      {menu === 'size' && (
        <BarMenu label={t('training.diagram.size', 'Size of marks')} onClose={closeMenu} triggerRef={sizeTriggerRef} align="start" testId="diagram-size">
          {DIAGRAM_SIZE_STEPS.map((value) => {
            const on = scale === value;
            return (
              <button
                key={value}
                type="button"
                role="menuitemradio"
                aria-checked={on}
                onClick={() => {
                  dispatch({ type: 'itemScale', value });
                  closeMenu();
                }}
                className={`${menuItem} ${on ? 'text-action' : ''}`}
                data-testid={`diagram-size-${value}`}
              >
                <span className="flex-1">{sizeName(t, value)}</span>
                {on && <HiCheck className="h-5 w-5 flex-shrink-0" aria-hidden="true" />}
              </button>
            );
          })}
          <p className="px-3 pb-1 pt-1.5 text-[13px] leading-snug text-ink-3">
            {t('training.diagram.sizeHint', "Smaller marks suit a drill on a big area. One player's or thing's own size: select it.")}
          </p>
        </BarMenu>
      )}
      {menu === 'actions' && (
        <BarMenu label={t('training.diagram.actions', 'More actions')} onClose={closeMenu} triggerRef={actionsTriggerRef} align="start" testId="diagram-actions-menu">
          {!empty && (
            <button
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              onClick={() => openMenu('area')}
              className={menuItem}
              data-testid="diagram-area-open"
            >
              <AreaPictogram area={diagram.area} className="h-6 w-6 flex-shrink-0" />
              <span className="flex-1">{t('training.diagram.areaChip', 'Area: {{area}}', { area: areaName(diagram.area) })}</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              closeMenu();
              setSheet('formations');
            }}
            className={menuItem}
            data-testid="diagram-formations-open"
          >
            <HiOutlineRectangleGroup className="h-6 w-6 flex-shrink-0" aria-hidden="true" />
            <span className="flex-1">{t('training.diagram.layoutChip', 'Ready-made layout')}</span>
          </button>
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={snap}
            onClick={() => {
              dispatch({ type: 'snap', on: !snap });
              closeMenu();
            }}
            className={menuItem}
            data-testid="diagram-snap"
          >
            <HiOutlineSquares2X2 className="h-6 w-6 flex-shrink-0" aria-hidden="true" />
            <span className="flex-1">{t('training.diagram.grid', 'Snap to grid')}</span>
            <MenuSwitch on={snap} />
          </button>
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={multi}
            onClick={() => {
              dispatch({ type: 'multi', on: !multi });
              closeMenu();
            }}
            className={menuItem}
            data-testid="diagram-multi"
          >
            <HiOutlineCursorArrowRays className="h-6 w-6 flex-shrink-0" aria-hidden="true" />
            <span className="flex-1">{t('training.diagram.multi', 'Select several')}</span>
            <MenuSwitch on={multi} />
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              closeMenu();
              setSheet('colors');
            }}
            className={menuItem}
            data-testid="diagram-colors"
          >
            <HiOutlineSwatch className="h-6 w-6 flex-shrink-0" aria-hidden="true" />
            <span className="flex-1">{t('training.diagram.teamColors', 'Team colours')}</span>
          </button>
          {frames > 1 && (
            <>
              <button
                type="button"
                role="menuitem"
                disabled={frame === 0}
                onClick={() => {
                  dispatch({ type: 'moveFrame', dir: -1 });
                  closeMenu();
                }}
                className={menuItem}
                data-testid="diagram-frame-earlier"
              >
                <HiOutlineArrowLeft className="h-6 w-6 flex-shrink-0" aria-hidden="true" />
                <span className="flex-1">{t('training.phases.moveEarlier', 'Move phase {{n}} earlier', { n: frame + 1 })}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={frame >= frames - 1}
                onClick={() => {
                  dispatch({ type: 'moveFrame', dir: 1 });
                  closeMenu();
                }}
                className={menuItem}
                data-testid="diagram-frame-later"
              >
                <HiOutlineArrowRight className="h-6 w-6 flex-shrink-0" aria-hidden="true" />
                <span className="flex-1">{t('training.phases.moveLater', 'Move phase {{n}} later', { n: frame + 1 })}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  // Undoable, like every change.
                  dispatch({ type: 'removeFrame' });
                  closeMenu();
                }}
                className={`${menuItem} text-loss`}
                data-testid="diagram-frame-delete"
              >
                <HiOutlineTrash className="h-6 w-6 flex-shrink-0" aria-hidden="true" />
                <span className="flex-1">{t('training.phases.remove', 'Delete phase {{n}}', { n: frame + 1 })}</span>
              </button>
            </>
          )}
          <button
            type="button"
            role="menuitem"
            disabled={empty}
            onClick={() => {
              // Undoable: one undo step brings the drawing back.
              dispatch({ type: 'clear' });
              closeMenu();
            }}
            className={`${menuItem} text-loss`}
            data-testid="diagram-clear"
          >
            <HiOutlineTrash className="h-6 w-6 flex-shrink-0" aria-hidden="true" />
            <span className="flex-1">{t('training.diagram.clear', 'Clear')}</span>
          </button>
        </BarMenu>
      )}
    </>
  );

  const doneButton = (
    <button
      type="button"
      onClick={closeFullscreen}
      className={`s1-primary flex h-11 flex-shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full px-3.5 text-[15px] font-bold ${BTN_FOCUS}`}
      data-testid="diagram-fullscreen-done"
    >
      <HiCheck className="h-5 w-5" aria-hidden="true" />
      {t('training.diagram.fullscreenDone', 'Done')}
    </button>
  );

  const sheets = (
    <>
      {sheet === 'palette' && (
        <Sheet title={t('training.diagram.paletteTitle', 'Add to the picture')} onClose={() => setSheet(null)} testId="diagram-palette">
          <div className="flex flex-col gap-4">
            {(landscape ? PALETTE : [FULLSCREEN_ARROWS, ...PALETTE]).map((section) => (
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
          </div>
        </Sheet>
      )}

      {sheet === 'colors' && (
        <Sheet title={t('training.diagram.teamColors', 'Team colours')} onClose={() => setSheet(null)} testId="diagram-team-colors">
          <div className="flex flex-col gap-3">
            {(['A', 'B'] as const).map((side) => (
              <div key={side} className="flex flex-col gap-1">
                <span className="text-[13px] font-semibold uppercase tracking-[0.08em] text-ink-3">{toolLabel(t, side === 'A' ? 'playerA' : 'playerB')}</span>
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
                      <span className="overflow-hidden" aria-hidden="true">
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

  // ---- the form: the picture as a preview only; a tap opens the full screen (owner 2026-12-10) ----
  if (!fullscreen) {
    const phased = frames > 1;
    return (
      <div className="flex flex-col gap-2" data-testid="drill-diagram-editor">
        <div ref={wrapRef} className="flex w-full justify-center">
          <button
            type="button"
            onClick={() => setFullscreen(true)}
            aria-label={
              empty
                ? t('training.diagram.previewDraw', 'Draw the drill picture (opens on the full screen)')
                : t('training.diagram.previewEdit', 'Edit the picture on the full screen: {{summary}}', { summary })
            }
            className={`relative block flex-shrink-0 overflow-hidden ${BTN_FOCUS}`}
            style={{ width: inlineWidth, height: Math.round(inlineWidth / aspect) }}
            data-testid="diagram-fullscreen-open"
          >
            <DrillDiagramBoard diagram={firstFrame} width={inlineWidth} gameType={gameType} still overlay={overlay} />
            {empty ? (
              <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/35 px-4 text-center" data-testid="diagram-preview-empty">
                <span className="flex items-center gap-2 rounded-full bg-black/70 px-4 py-2 text-[15px] font-bold text-white shadow-lg">
                  <HiOutlinePencil className="h-5 w-5" aria-hidden="true" />
                  {t('training.diagram.previewDrawShort', 'Draw the picture')}
                </span>
                <span className="text-[13px] font-semibold text-white/85">{t('training.diagram.previewHint', 'Opens on the full screen')}</span>
              </span>
            ) : (
              <span className="absolute right-2 top-2 flex items-center gap-1.5 rounded-full bg-black/70 px-3 py-1.5 text-[13px] font-semibold text-white shadow-lg" aria-hidden="true">
                <HiOutlineArrowsPointingOut className="h-4 w-4" />
                {t('training.diagram.previewEditShort', 'Edit')}
              </span>
            )}
            {phased && (
              <span
                className="absolute bottom-2 left-2 flex items-center gap-1 rounded-full bg-black/70 px-2 py-1 text-[12px] font-bold leading-none text-white"
                aria-hidden="true"
                data-testid="diagram-preview-phases"
              >
                <HiPlay className="h-3 w-3" />
                {frames}
              </span>
            )}
          </button>
        </div>
      </div>
    );
  }

  const strip = showStrip ? (
    <FrameStrip
      t={t}
      count={frames}
      frame={previewing ? playback.frame : frame}
      previewing={previewing}
      canPlay={frames > 1 && !playback.reduced}
      onFrame={(index) => {
        stopPreview();
        dispatch({ type: 'frame', index });
      }}
      onAdd={() => {
        stopPreview();
        dispatch({ type: 'addFrame' });
      }}
      onPlay={startPreview}
    />
  ) : null;

  // The top (owner 2026-12-10): Undo, Size and "..." left, Done right; the phases under them in
  // portrait, between them in landscape (one row: the height goes to the pitch).
  const bar = (
    <div className="relative flex w-full flex-shrink-0 items-center gap-1.5 pb-1.5" data-testid="diagram-bar">
      <button
        type="button"
        onClick={() => dispatch({ type: 'undo' })}
        disabled={past.length === 0}
        aria-label={undoLabel}
        title={undoLabel}
        className={iconButton('')}
        data-testid="diagram-undo"
      >
        <HiArrowUturnLeft className="h-5 w-5" aria-hidden="true" />
      </button>
      {sizeChip}
      {actionsButton}
      {landscape && strip ? <div className="flex min-w-0 flex-1 justify-center overflow-x-auto px-1">{strip}</div> : <span className="flex-1" />}
      {doneButton}
      {menus}
    </div>
  );

  // The selection's popover (owner 2026-12-10): over the full screen, on the side away from the
  // selection, so the item stays in view. Waits for the finger to lift.
  const showPopover = selected.length > 0 && !dragging && !previewing;
  let popoverPlace: 'top' | 'bottom' | 'left' | 'right' = 'bottom';
  if (showPopover) {
    const anchor = groupAnchor(diagram, selected) ?? [PITCH_WIDTH / 2, PITCH_LENGTH / 2];
    const onBox = boardToBox((anchor[0] / PITCH_WIDTH) * width, (anchor[1] / PITCH_LENGTH) * height, width, height, turned);
    popoverPlace = landscape ? (onBox.x > onBox.w / 2 ? 'left' : 'right') : onBox.y > onBox.h / 2 ? 'top' : 'bottom';
  }
  const popoverPos: Record<typeof popoverPlace, string> = {
    top: 'left-1/2 top-1 -translate-x-1/2',
    bottom: 'bottom-1 left-1/2 -translate-x-1/2',
    left: 'left-1 top-1',
    right: 'right-1 top-1',
  };
  const popover = showPopover ? (
    <div className={`absolute z-[3] max-h-[calc(100%-8px)] w-[min(360px,calc(100%-8px))] ${popoverPos[popoverPlace]}`} data-testid="diagram-popover" data-place={popoverPlace}>
      <SelectionPanel t={t} state={state} dispatch={dispatch} />
    </div>
  ) : null;

  const showPen = tool === 'pen' && selected.length === 0;
  const penPanel = <PenPanel t={t} value={state.pen} onPick={(patch) => dispatch({ type: 'penStyle', patch })} />;
  const toolRow = (
    <div
      role="toolbar"
      aria-label={t('training.diagram.tools', 'Tools')}
      className={`grid w-full flex-shrink-0 select-none gap-1 pt-1.5 ${landscape ? 'mx-auto max-w-[680px] grid-cols-8' : 'grid-cols-6'}`}
      data-testid="diagram-fullscreen-tools"
    >
      {rowTools.map((k) => (
        <ToolButton key={k} label={toolLabel(t, k)} on={tool === k} onClick={() => dispatch({ type: 'tool', tool: k })} testId={`diagram-tool-${k}`} compact={!landscape}>
          <ToolIcon tool={k} diagram={diagram} />
        </ToolButton>
      ))}
      <ToolButton
        label={toolLabel(t, recentTool)}
        on={tool === recentTool}
        onClick={() => dispatch({ type: 'tool', tool: recentTool })}
        testId="diagram-tool-recent"
        ariaLabel={t('training.diagram.recent', 'Last used: {{tool}}', { tool: toolLabel(t, recentTool) })}
        compact={!landscape}
      >
        <ToolIcon tool={recentTool} diagram={diagram} />
      </ToolButton>
      {moreButton}
    </div>
  );

  return (
    <div data-testid="drill-diagram-editor" data-fullscreen="true">
      {/* Keeps the form's width measured for the way back. */}
      <div ref={wrapRef} className="w-full" />
      <p className="bg-surface px-4 py-6 text-center text-[14px] text-ink-3">{t('training.diagram.fullscreenOpen', 'The picture is open on the full screen.')}</p>
      <FullscreenShell
        label={t('training.diagram.fullscreenTitle', 'Drill picture, full screen')}
        onClose={closeFullscreen}
        escape={sheet === null && menu === null && selected.length === 0}
        landscape={landscape}
        column
        testId="diagram-fullscreen"
      >
        {bar}
        {strip && !landscape && (
          <div className="flex-shrink-0 overflow-x-auto pb-1.5" data-testid="diagram-fullscreen-phases">
            {strip}
          </div>
        )}
        <div ref={slotRef} className="relative flex min-h-0 w-full flex-1 items-center justify-center" data-testid="diagram-fullscreen-slot">
          {pitch}
          {popover}
        </div>
        {showPen && <div className="flex-shrink-0 pt-1.5">{penPanel}</div>}
        {toolRow}
      </FullscreenShell>
      {sheets}
    </div>
  );
}

/**
 * The frame strip (#33): "Vaihe 1 2 3 +" and play, at the top of the full
 * screen. A number shows that frame for editing; "+" adds a copy of the frame
 * shown after it (up to DIAGRAM_FRAMES_MAX, six); play previews the movement
 * on the board. Moving and deleting a frame are in the "..." menu. Every
 * button is 40 px; the word "Vaihe" gives way from four frames up (and below
 * 360 px), so six frames and play fit a 320 px phone.
 */
function FrameStrip({
  t,
  count,
  frame,
  previewing,
  canPlay,
  onFrame,
  onAdd,
  onPlay,
  wrap,
}: {
  t: T;
  count: number;
  frame: number;
  previewing: boolean;
  canPlay: boolean;
  onFrame: (index: number) => void;
  onAdd: () => void;
  onPlay: () => void;
  /** The landscape side column: the play button may go to the next line. */
  wrap?: boolean;
}) {
  const chip = (on: boolean) =>
    `flex h-10 min-w-10 flex-shrink-0 items-center justify-center rounded-full px-2 text-[15px] font-bold tabular-nums ${BTN_FOCUS} ${
      on ? 'bg-action text-on-action' : 'border border-white/10 bg-surface-2 text-ink'
    }`;
  const playLabel = previewing ? t('training.phases.pause', 'Pause') : t('training.phases.play', 'Play');
  return (
    <div role="group" aria-label={t('training.phases.label', 'Phases')} // U15: a drag on the board that slides over the strip never selects its text ("Vaihe 1").
      className={`flex select-none items-center gap-1.5 ${wrap ? 'flex-wrap' : ''}`} data-testid="diagram-frames">
      {/* The word gives way where room is short (a 320 px phone, the landscape side column); the group keeps its name. */}
      <span className={`mr-0.5 text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3 ${wrap || count > 3 ? 'hidden' : 'max-[359px]:hidden'}`} aria-hidden="true">
        {t('training.phases.strip', 'Phase')}
      </span>
      {Array.from({ length: count }, (_, i) => (
        <button
          key={i}
          type="button"
          onClick={() => onFrame(i)}
          aria-pressed={i === frame}
          aria-label={t('training.phases.frame', 'Phase {{n}}', { n: i + 1 })}
          className={chip(i === frame)}
          data-testid={`diagram-frame-${i + 1}`}
        >
          {i + 1}
        </button>
      ))}
      {count < TRAINING_LIMITS.DIAGRAM_FRAMES_MAX && (
        <button
          type="button"
          onClick={onAdd}
          aria-label={t('training.phases.add', 'Add a phase (a copy of phase {{n}})', { n: frame + 1 })}
          title={t('training.phases.add', 'Add a phase (a copy of phase {{n}})', { n: frame + 1 })}
          className={chip(false)}
          data-testid="diagram-frame-add"
        >
          <HiPlus className="h-5 w-5" aria-hidden="true" />
        </button>
      )}
      {canPlay && (
        <>
          <span className="flex-1" />
          <button
            type="button"
            onClick={onPlay}
            aria-label={playLabel}
            aria-pressed={previewing}
            className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full ${previewing ? 'border border-white/10 bg-surface-2 text-ink' : 's1-primary'} ${BTN_FOCUS}`}
            data-testid="diagram-frame-play"
          >
            {previewing ? <HiPause className="h-5 w-5" aria-hidden="true" /> : <HiPlay className="h-5 w-5" aria-hidden="true" />}
          </button>
        </>
      )}
    </div>
  );
}

/** A small on / off pill inside a menu row (the row itself is the checkbox). */
function MenuSwitch({ on }: { on: boolean }) {
  return (
    <span className={`relative h-6 w-10 flex-shrink-0 rounded-full transition-colors ${on ? 'bg-action' : 'bg-white/15'}`} aria-hidden="true">
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
    </span>
  );
}

/**
 * A small picture of an area for the area chip and its menu (the pitch's
 * lines in miniature, in the board's proportions).
 */
export function AreaPictogram({ area, className }: { area: DrillDiagramArea; className?: string }) {
  const grass = '#2f7d3b';
  const line = { fill: 'none', stroke: '#fff', strokeWidth: 1.2, strokeOpacity: 0.9 } as const;
  const edge = { stroke: '#fff', strokeWidth: 1.2, strokeOpacity: 0.9 } as const;
  switch (area) {
    case 'full':
      return (
        <svg viewBox="0 0 32 32" className={className} aria-hidden="true" data-pictogram="full">
          <rect x={9.2} y={2} width={13.6} height={28} rx={1.5} fill={grass} {...edge} />
          <path d="M9.2 16 H22.8" {...line} />
          <circle cx={16} cy={16} r={2.6} {...line} />
          <path d="M12.5 2 V6 H19.5 V2 M12.5 30 V26 H19.5 V30" {...line} />
        </svg>
      );
    case 'half':
      return (
        <svg viewBox="0 0 32 32" className={className} aria-hidden="true" data-pictogram="half">
          <rect x={2} y={6} width={28} height={21.6} rx={1.5} fill={grass} {...edge} />
          <path d="M9 6 V12.5 H23 V6" {...line} />
          <path d="M12 27.6 A4 4 0 0 1 20 27.6" {...line} />
        </svg>
      );
    case 'quarter':
      return (
        <svg viewBox="0 0 32 32" className={className} aria-hidden="true" data-pictogram="quarter">
          <rect x={4} y={4} width={24} height={24} rx={1.5} fill={grass} {...edge} />
          <path d="M14 4 V12 H28" {...line} />
        </svg>
      );
    case 'grid':
      return (
        <svg viewBox="0 0 32 32" className={className} aria-hidden="true" data-pictogram="grid">
          <rect x={4} y={4} width={24} height={24} rx={1.5} fill={grass} {...edge} />
          <path d="M12 4 V28 M20 4 V28 M4 12 H28 M4 20 H28" {...line} strokeOpacity={0.45} />
        </svg>
      );
  }
}

/**
 * A menu dropping from the pitch bar (#22): the area choices, the "..."
 * actions. Touch-friendly rows (48 px); the keyboard moves with the arrow
 * keys, Home / End; Escape closes it and puts focus back on its button
 * (without reaching the drill editor or the full screen underneath); Tab or a
 * tap outside closes it; the phone's back closes only it.
 */
function BarMenu({
  label,
  onClose,
  triggerRef,
  align,
  testId,
  children,
}: {
  label: string;
  onClose: () => void;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  align: 'start' | 'end';
  testId: string;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  useModalHardwareBack(true, () => {
    onClose();
    return false;
  });
  const items = () => Array.from(ref.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])') ?? []);
  useEffect(() => {
    const list = Array.from(ref.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])') ?? []);
    (list.find((el) => el.getAttribute('role') === 'menuitemradio' && el.getAttribute('aria-checked') === 'true') ?? list[0])?.focus();
  }, []);
  const onKeyDown = (e: React.KeyboardEvent) => {
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => {
      e.preventDefault();
      list[(i + list.length) % list.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(list.length - 1);
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation?.();
      onClose();
      triggerRef.current?.focus();
    } else if (e.key === 'Tab') onClose();
  };
  return (
    <>
      <button type="button" aria-label={t('common.close', 'Close')} tabIndex={-1} className="fixed inset-0 z-[84] cursor-default" onClick={onClose} data-testid={`${testId}-backdrop`} />
      <div
        ref={ref}
        role="menu"
        aria-label={label}
        onKeyDown={onKeyDown}
        className={`s1-canvas absolute top-full z-[85] mt-0.5 flex w-[248px] max-w-[calc(100vw-16px)] flex-col gap-0.5 rounded-[16px] border border-white/10 p-1.5 shadow-2xl ${
          align === 'end' ? 'right-0' : 'left-0'
        }`}
        data-testid={testId}
      >
        {children}
      </div>
    </>
  );
}

/**
 * The pen's colour (white / yellow / red) and width (thin / thick): under the
 * board while the pen is on, and for a selected stroke. One row: three 40 px
 * swatches and two chips fit a 320 px phone.
 */
export function PenPanel({
  t,
  value,
  onPick,
  testId = 'diagram-pen',
  bare = false,
}: {
  t: T;
  value: { color?: PenColor; w?: PenWidth };
  onPick: (patch: { color?: PenColor; w?: PenWidth }) => void;
  testId?: string;
  /** Inside the selection panel: no box of its own. */
  bare?: boolean;
}) {
  const label = (key: string, fallback: string) => t(`training.diagram.${key}`, fallback);
  return (
    <div
      className={`flex flex-wrap items-center gap-x-3 gap-y-2 ${bare ? '' : 'rounded-[14px] border border-white/10 bg-surface p-2.5'}`}
      data-testid={testId}
    >
      <div role="group" aria-label={label('colour', 'Colour')} className="flex gap-1.5">
        {PEN_COLORS.map((c) => {
          const on = value.color === c;
          return (
            <button
              key={c}
              type="button"
              aria-pressed={on}
              aria-label={colorLabel(t, c)}
              onClick={() => onPick({ color: c })}
              className={`flex h-10 w-10 items-center justify-center rounded-full border-2 ${on ? 'border-white' : 'border-white/15'} ${BTN_FOCUS}`}
              style={{ background: COLOR_HEX[c] }}
              data-testid={`${testId}-color-${c}`}
            >
              {on && <HiCheck className="h-5 w-5" style={{ color: c === 'red' ? '#fff' : '#0f172a' }} aria-hidden="true" />}
            </button>
          );
        })}
      </div>
      <div role="group" aria-label={label('penWidth', 'Line')} className="flex gap-1.5">
        {([1, 2] as const).map((w) => {
          const on = (value.w ?? 1) === w;
          return (
            <button key={w} type="button" aria-pressed={on} onClick={() => onPick({ w })} className={chipClass(on)} data-testid={`${testId}-w-${w}`}>
              {w === 1 ? label('penThin', 'Thin') : label('penThick', 'Thick')}
            </button>
          );
        })}
      </div>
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
  const drawing = only?.list === 'drawings' ? (diagram.drawings ?? [])[only.index] : null;
  const colouredObjects = selected.filter((r) => r.list === 'objects' && COLOURED_OBJECTS.includes(diagram.objects[r.index].type as DrillObjectType));
  // Players and things have their own size (the first one's is shown; - / + step each from its own).
  const sizable = selected.filter((r) => r.list === 'players' || r.list === 'objects');
  const sizes = sizable.map((r) => ownScale(r.list === 'players' ? diagram.players[r.index] : diagram.objects[r.index]));
  const shownSize = sizes[0] ?? 1;
  const sizeMin = ITEM_SCALE_STEPS[0];
  const sizeMax = ITEM_SCALE_STEPS[ITEM_SCALE_STEPS.length - 1];
  const nextNumber = Math.min(TRAINING_LIMITS.DIAGRAM_ORDER_MAX, Math.max(0, ...diagram.arrows.map((a) => a.n ?? 0)) + 1);
  const label = (key: string, fallback: string, opts?: Record<string, unknown>) => t(`training.diagram.${key}`, fallback, opts);
  const FIELD = `${inlineFieldStyle} min-w-0`;

  return (
    <div
      role="group"
      aria-label={label('selectedCount', '{{n}} selected', { n: selected.length })}
      className="s1-canvas flex max-h-full flex-col gap-2 overflow-y-auto rounded-[16px] border border-white/15 p-2.5 shadow-2xl"
      data-testid="diagram-selection"
    >
      {/* The main row: the item's own size, duplicate, turn, delete, done. */}
      <div className="flex items-center gap-1">
        {sizable.length > 0 && (
          <div role="group" aria-labelledby="diagram-item-size-label" className="flex items-center gap-0.5" data-testid="diagram-item-size">
            <span id="diagram-item-size-label" className="sr-only">
              {label('itemSize', 'Size')}
            </span>
            <button
              type="button"
              onClick={() => dispatch({ type: 'scaleItems', dir: -1 })}
              disabled={sizes.every((v) => v <= sizeMin)}
              aria-label={label('itemSizeLess', 'Smaller')}
              className={ICON_ACTION}
              data-testid="diagram-item-size-less"
            >
              <HiMinus className="h-5 w-5" aria-hidden="true" />
            </button>
            <span className="w-12 text-center text-[14px] font-bold tabular-nums" aria-live="polite" data-testid="diagram-item-size-value">
              {label('itemSizeValue', '{{n}}%', { n: Math.round(shownSize * 100) })}
            </span>
            <button
              type="button"
              onClick={() => dispatch({ type: 'scaleItems', dir: 1 })}
              disabled={sizes.every((v) => v >= sizeMax)}
              aria-label={label('itemSizeMore', 'Bigger')}
              className={ICON_ACTION}
              data-testid="diagram-item-size-more"
            >
              <HiPlus className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        )}
        <span
          className={selected.length > 1 ? 'min-w-0 flex-1 truncate px-1 text-[13px] font-semibold text-ink-3' : 'sr-only'}
          data-testid="diagram-selection-count"
        >
          {label('selectedCount', '{{n}} selected', { n: selected.length })}
        </span>
        {selected.length === 1 && <span className="flex-1" />}
        <button type="button" onClick={() => dispatch({ type: 'duplicate' })} aria-label={label('duplicate', 'Duplicate')} title={label('duplicate', 'Duplicate')} className={ICON_ACTION} data-testid="diagram-duplicate">
          <HiOutlineDocumentDuplicate className="h-5 w-5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => dispatch({ type: 'rotate', deg: 90 })}
          disabled={!rotatable}
          aria-label={label('rotate', 'Turn 90°')}
          title={label('rotate', 'Turn 90°')}
          className={ICON_ACTION}
          data-testid="diagram-rotate"
        >
          <HiOutlineArrowPath className="h-5 w-5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => dispatch({ type: 'deleteSelected' })}
          aria-label={label('deleteItem', 'Delete')}
          title={label('deleteItem', 'Delete')}
          className={`${ICON_ACTION} border-loss/30! bg-loss/15! text-loss`}
          data-testid="diagram-delete"
        >
          <HiOutlineTrash className="h-5 w-5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => dispatch({ type: 'deselect' })}
          aria-label={label('done', 'Done')}
          title={label('done', 'Done')}
          className={`s1-primary flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full ${BTN_FOCUS}`}
          data-testid="diagram-done"
        >
          <HiCheck className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {sizes.some((v) => v !== 1) && (
        <div className="flex">
          <button type="button" onClick={() => dispatch({ type: 'resetScale' })} className={chipClass(false)} data-testid="diagram-item-size-reset">
            {label('itemSizeReset', 'Reset')}
          </button>
        </div>
      )}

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
            {(arrow.bend !== undefined || (arrow.via?.length ?? 0) > 0) && (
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

      {drawing && (
        <PenPanel t={t} value={drawing} onPick={(patch) => dispatch({ type: 'setDrawing', patch })} testId="diagram-drawing-style" bare />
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
