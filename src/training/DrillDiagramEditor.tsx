'use client';

import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  HiArrowUturnLeft,
  HiOutlineArrowPath,
  HiOutlineArrowLeft,
  HiOutlineArrowRight,
  HiOutlineBarsArrowDown,
  HiOutlineBarsArrowUp,
  HiOutlineCursorArrowRays,
  HiOutlineLockClosed,
  HiOutlineLockOpen,
  HiOutlineDocumentDuplicate,
  HiOutlineQuestionMarkCircle,
  HiOutlineSquare2Stack,
  HiOutlineMagnifyingGlassPlus,
  HiOutlinePencil,
  HiOutlinePlayCircle,
  HiOutlineRectangleGroup,
  HiOutlineSwatch,
  HiOutlineTrash,
  HiCheck,
  HiChevronDown,
  HiChevronUp,
  HiEllipsisHorizontal,
  HiMinus,
  HiPause,
  HiPlay,
  HiPlus,
  HiXMark,
} from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useHardwareBackSubLevel, useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import type { GameType } from '@/types/game';
import { FUTSAL_FIELD_CONFIG } from '@/config/fieldConfigs';
import { chipSelectedStyle, chipStyle, inlineFieldStyle, matchCapsuleButtonStyle } from '@/styles/modalStyles';
import DrillDiagramBoard, { DisplayBoard, boardDiscRadius, displayLinesInset, usePhasePlayback, usePrefersReducedMotion, type BoardPreview } from './DrillDiagramBoard';
import {
  COLOURED_OBJECTS,
  DIAGRAM_SIZE_STEPS,
  ITEM_SCALE_STEPS,
  addFormation,
  countDiagram,
  diagramAtFrame,
  diagramEditorReducer,
  emptyDiagram,
  evenK,
  frameCount,
  handlesFor,
  hitHandle,
  hitTest,
  keptZoneAt,
  initialEditorState,
  insertVia,
  isArrowTool,
  ZONE_LABEL_MAX,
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
  type DiagramHandle,
  type HandleKind,
  type ZoneTool,
  displayTurned,
  GOAL_SHAPE_R,
  selectionCompanions,
  transformSelection,
  type SelectionTransform,
  SNAP_MODES,
  arrowPolyline,
  canReorder,
  isStretchObject,
  stretchHalfPx,
  isLocked,
  pathMetres,
  pointAlong,
  polylineLength,
  unlockedRefs,
  isGoalObject,
  routePoints,
  zoneBounds,
} from './diagram';
import { GrassCanvas } from './boardDrawing';
import {
  TRAINING_FRAME_NAVY,
  hasGoals,
  hasPitchLines,
  metresPerPx,
  paintTrainingGrass,
  paintTrainingPitch,
  pitchEdgeLines,
  pitchLandmarks,
  roundMetres,
  trainingFieldConfig,
} from './trainingPitch';
import { PITCH_LENGTH, PITCH_WIDTH } from '@/playbook/types';
import type { FieldConfig } from '@/types/fieldConfig';
import { COLOR_HEX, GK_COLOR, MagnetDisc, ObjectIcon, PlayerShape, teamHex } from './diagramShapes';
import {
  FullscreenShell,
  ZOOM_FIT,
  boardToBox,
  boxToBoard,
  fitBoard,
  formCardFit,
  formPictureFit,
  isZoomed,
  pinchView,
  turnedBoardStyle,
  turnedNudge,
  useElementSize,
  viewWindow,
  type BoardFit,
  type ZoomView,
} from './DiagramFullscreen';
import { LABEL_NO_BREAK, softHyphenate } from './softHyphen';
import {
  ConceptMenuSheet,
  ConceptWarningSheet,
  MenuSwitch,
  STEP_STRIP_PX,
  StepSheet,
  StepStrip,
  type ConceptDoneProblem,
  type ConceptEditorMode,
} from './ConceptModeParts';
import FeatureVideoLink from '@/components/FeatureVideoLink';
import VideoPlayerSheet from '@/components/VideoPlayerSheet';
import { featureVideo } from '@/config/featureVideos';
import type { AlignInput, BoardRect, SnapMode } from './diagram';
import {
  PEN_PICKER_COLORS,
  TRAINING_LIMITS,
  type DiagramColor,
  type DrillDiagram,
  type AreaSpec,
  type DrillDiagramArea,
  type DrillDiagramDrawing,
  type DrillObjectType,
  GOAL_SIZES,
  type GoalSize,
  type PenColor,
  type PenWidth,
  PITCH_LINES_STYLES,
  linesOf,
  type PitchLinesStyle,
  areaOf,
  type GridSize,
  GRID_SIZE_MAX,
  GRID_SIZE_MIN,
  gridSizePresets,
  areasFor,
  courtOf,
  gridSide,
  gridSizeOf,
  areaPartCount,
  areaPartOf,
  courtSizeOf,
  FUTSAL_COURT_L_MAX,
  FUTSAL_COURT_L_MIN,
  FUTSAL_COURT_PRESETS,
  FUTSAL_COURT_SMALL_HALL,
  FUTSAL_COURT_W_MAX,
  FUTSAL_COURT_W_MIN,
  futsalCourtLength,
  futsalCourtWidth,
} from './types';

/**
 * The drill diagram editor (plan section 13 #17). Dragging is allowed here (an
 * owner decision, the exception to the app's select-and-place, which stays as
 * an option for precise moves):
 * - Pick a tool, tap the board: placing tools stay on, so six players are six
 *   taps. Arrows: drag from start to end, or tap the start and the end (an end
 *   on a player snaps to it). Zones: tap for a default box or drag its size.
 * - Press an item and move the finger: it moves (with the rest of the
 *   selection). Owner r11: with an arrow tool on, a drag from a player or the
 *   ball draws the arrow from it instead; such an item moves with Valitse, or
 *   held still first (the long press adds it to "select several", then the
 *   drag moves the selection). A tap still selects it under any tool. A selected item shows handles: turn, bend an arrow, move an
 *   arrow's ends, resize a zone.
 * - A selected arrow is a route: a tap or a drag on its line adds a waypoint
 *   there (an old single bend becomes the first one), the round handles move
 *   them, and a double-tap on one - or its small "x" after a tap - takes it
 *   away (a slalom between cones). A drag on an arrow that is not selected
 *   still moves the whole arrow.
 * - "Kynä" (the pen): the finger draws a free line, simplified and smoothed
 *   when it lifts; its colour (white / yellow / red) and width are picked on
 *   the open sheet. A stroke is selected, moved, recoloured and deleted like
 *   any item.
 * - Select: tap an item to select it (a tap on the empty board clears the
 *   selection); drag over several items to select them all; a long press on
 *   an item, or "Valitse useita" in "...", adds the next ones with taps. The
 *   selection editor (the sheet, never over the selected item) sizes,
 *   duplicates, turns, mirrors, deletes, aligns, numbers and colours it.
 * - A goal dropped or dragged near a line snaps onto it, its posts on the line
 *   and its net facing out (snapGoalToLine).
 * - Kiinnitys (in "..."): Apuviivat (default) shows dashed guides and gently
 *   pulls a dragged item onto other items' centres and the area's landmarks
 *   (alignTargets / pitchLandmarks); Ruudukko snaps to the grid; Pois neither.
 * - Phases: "+" adds one with the items where they stand (no arrows); the
 *   active phase's number opens its menu (duplicate with the arrows, move,
 *   delete). The "?" on the sheet's edge and "Näin piirrät" in "..." open the
 *   guide at "Piirrä harjoite" over the editor.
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
 * Round 4 (owner 2026-12-11, design A "magnet sheet"):
 * - One slim top bar: Undo, the phases (1 2 3 +), play, "..." (the field
 *   type, the marks' size, the layouts, snapping, select several, team
 *   colours, moving or deleting a phase, clear) and Done.
 * - The pitch hangs right under the bar, edge to edge, fitted above the
 *   collapsed sheet: it never moves when the sheet opens or closes (the open
 *   sheet may cover its bottom edge for a moment).
 * - The magnet sheet has two states. Open: one sideways-scrolling row of
 *   round magnets with every item (MAGNET_TOOLS: the people, the ball and the
 *   markers, the equipment), a scrolling row of labelled tools (Syöttö,
 *   Kuljetus, Juoksu, Teksti, the area shapes, Kynä) and the chips Valitse /
 *   the marks' size / "...". Collapsed (the first touch on the pitch, or
 *   dragged down): one scrolling row - Valitse, the magnets, the last movement
 *   / drawing tool - and the arrow (or dragging it up, or a tap on the grip)
 *   opens it again. The sheet follows the finger and snaps on release
 *   (useSheetDrag); a sideways swipe in a row scrolls the row (PeekRow). The
 *   tool in use stays on through both.
 * - An empty board opens with a one-time card: the field type, four layouts,
 *   "Tyhjä kenttä". A selection turns the sheet into the selection editor
 *   (see SelectionPanel); the pitch slides up if the item would be under it.
 * - Two fingers zoom (100-400 %) and move the picture; a mini-map and
 *   "230 % · Sovita" show while zoomed; two quick taps fit it back. One finger
 *   places, drags and draws as before (the finger maps through the zoom).
 * - Round 5 (owner 2026-12-11): the tool stays on, but a tap on an existing
 *   item selects it (the sheet turns into its editor) and a drag on it moves
 *   it, whatever tool is on. Only a press on the grass uses the tool: a tap
 *   places, a drag from the grass draws (pen, arrows, areas). The one
 *   exception: the second tap of a tapped arrow ends it, on a player too.
 *   The reach of a press is tighter while a tool is on (TOOL_HIT_MARGIN).
 * - Style A "Taktiikkataulu" (owner 2026-12-11): the grass runs from the
 *   screen's top down to the sheet (the run-off round the lines a shade
 *   darker), the controls float over it as round glass buttons, and the hint
 *   is in the sheet's top edge beside the grip: the tool in use on the left,
 *   a short "what now" on the right.
 * - Drawing mode (owner 2026-12-11, after style A): the sheet starts
 *   collapsed and the pitch is fitted above the collapsed row (fitEditorPitch),
 *   so it is large; opened, the sheet slides OVER the pitch's lower part (the
 *   pitch never moves) and goes back to its row when a magnet or a tool is
 *   picked (not for the pen's colours, "...", the size or a scroll). The
 *   run-off round the lines is plain and darker (no bands), like a lit pitch.
 *   While the editor is open the phone's status bar takes the grass's colour
 *   (useThemeColor), restored on close.
 * - Layout r6d (owner-approved 2026-12-12): no navy gaps. The pitch is
 *   fitted to the width, its grass starting right under the top bar; the
 *   COLLAPSED sheet takes the rest of the height in whole, fixed-height rows
 *   (the magnets with Valitse first, the movement / drawing tiles, the
 *   chips) - as many as fit, at least the magnets (planEditorLayout,
 *   measured, never per device). Opened, every row slides OVER the pitch,
 *   which never moves; with every row shown collapsed there is no open state.
 *   The top bar's phase capsule is "play | phases | +", the "+" pinned at its
 *   end; the phases turn into dots (the active one a numbered pill) when the
 *   numbers do not fit, and Valmis into a round check last (useCapsuleMode).
 * - Select several (r6d): a long press on Valitse, or on an item on the
 *   pitch, turns it on (Valitse reads "Useita · N", filled orange); a tap
 *   on Valitse, "Lopeta", Escape or the phone's back turns it off. With
 *   something selected, "Käännä 90°" and "Peilaa" turn / mirror the
 *   selection as one piece (transformSelection).
 * - Orientation: the app is portrait-only (owner round 2), and the board is
 *   shown the one way every surface shows it (displayTurned: the half pitch
 *   turned 90 degrees, goal on the right), in the form's preview and on the
 *   full screen alike (fitBoard / boxToBoard). The stored drawing keeps its
 *   one orientation, and what is read (players' numbers, the coach, cones,
 *   texts) stays upright on the screen (objectDrawnRot / textDrawnRot).
 */

/*
 * The areas offered, biggest first (owner r17: Koko kenttä · Puolikas · Neljännes · Kahdeksannes ·
 * Ruutu; owner r18: futsal has Koko kenttä · Puolikas · Ruutu): areasFor(court).
 */

/**
 * The finger's reach (screen pixels) with Valitse on: at least 44 px across, and never less
 * than the drawn disc and a margin (a zoomed disc is drawn bigger).
 */
const HIT_RADIUS = 22;
/**
 * Round 5 (owner 2026-12-11): with a placing or drawing tool on, a tap on an item selects it and
 * a drag on it moves it - so the reach is tighter: the drawn disc and TOOL_HIT_MARGIN (at the
 * normal size about 32 px across, 4 px round the disc), and lines (arrows, pen strokes, zone
 * edges) only TOOL_LINE_HIT_PX from their middle. A new player can then go right beside another,
 * a pass can start beside a line, and a press on the item itself still finds it. All in screen
 * pixels, so a zoomed pitch (where everything is drawn bigger) reaches the same finger width.
 */
const TOOL_HIT_MARGIN = 4;
const TOOL_LINE_HIT_PX = 10;
/**
 * An arrow's end snaps onto a player this far beyond the tool's reach: a pass drawn from just
 * outside a player's disc starts on the player (a press on the disc itself moves the player).
 */
const ARROW_SNAP_EXTRA = 10;
/** The length label (owner r14) sits this far (screen px) beside the path, and at least this far from the finger. */
const MEASURE_OFFSET_PX = 30;
const MEASURE_FINGER_GAP_PX = 56;
/** A finger that moves less than this is a tap, not a drag. */
const DRAG_THRESHOLD = 6;
/** Two taps on one waypoint within this time take it away. */
const DOUBLE_TAP_MS = 400;
/** The pen keeps a point once the finger has moved this far (pixels). */
const PEN_STEP_PX = 3;

/**
 * The magnet sheet (round 4, design A; owner r5 2026-12-11: one scrolling row, no "Lisää…"): every
 * item that can be put on the pitch is a round magnet in one row, in this order - the people, the
 * ball and the markers, then the equipment. The labelled tiles hold the movements, the text, every
 * area shape and the pen.
 */
const MAGNET_TOOLS: readonly DiagramTool[] = [
  'playerA', 'playerB', 'playerN', 'gkA', 'gkB', 'coach',
  'ball', 'marker', 'cone', 'gate', 'cone_tall',
  'goal_small', 'goal', 'rebounder', 'bench', 'pole', 'corner_flag', 'hurdle', 'ladder', 'ring', 'mannequin', 'pin', 'balls',
];
/** The magnets a sport offers (owner r18): no corner flag indoors on futsal (one already drawn stays). */
const magnetToolsFor = (court: GameType): readonly DiagramTool[] => (court === 'futsal' ? MAGNET_TOOLS.filter((x) => x !== 'corner_flag') : MAGNET_TOOLS);
const TILE_TOOLS: readonly DiagramTool[] = ['pass', 'drib', 'run', 'text', 'zone_rect', 'zone_circle', 'zone_line', 'pen'];
/** The sheet's rows: a magnet's and a tile's least width (px; the full name fits under it). */
const MAGNET_MIN_PX = 62;
const TILE_MIN_PX = 60;
/** A sheet row's width before it has been measured (412 px wide phone). */
const SHEET_ROW_FALLBACK_PX = 396;
/** The start card's ready-made layouts ("All" opens every one). */
const START_TEMPLATES: readonly FormationId[] = ['rondo4v1', 'teams3', 'linesFacing', 'slalom'];
/**
 * The bottom panel (owner-approved r15, 2026-12-14: one panel model for the tools and the selection;
 * r16: no hint line). Its top: a SHEET_GRIP_PX zone for the grip alone, then the title row
 * (SHEET_TITLE_PX, 32 px: the tool's or the item's name, "?" / the lock and the chevron / x on the
 * right as 44 px targets), then SHEET_TITLE_GAP_PX before the first row. Every row has a fixed height,
 * so the collapsed sheet is always a whole number of rows, and SHEET_PAD_PX under the last one:
 * 48 + 80 + 12 = 140 px for the magnets alone, 206 with the tiles, 262 with the chips.
 */
export const SHEET_GRIP_PX = 12;
export const SHEET_TITLE_PX = 32;
const SHEET_TITLE_GAP_PX = 4;
export const SHEET_HEAD_PX = SHEET_GRIP_PX + SHEET_TITLE_PX + SHEET_TITLE_GAP_PX;
/** The panels' side margin (px): the title, every row and a sideways row's first item start here. */
const PANEL_SIDE_PX = 16;
/** The gap (px) a selection and its handles keep from the panel's top and from the top bar (r15). */
export const LIFT_GAP_PX = 12;
/** The board's glide when it moves clear of the selection panel (ms; none under reduced motion). */
const LIFT_GLIDE_MS = 180;

/**
 * How near (screen px) a dragged item's centre has to come to a guide to be pulled onto it. Screen
 * pixels, turned into board units for the board's current size and zoom at each drag: the pull
 * feels the same on a small phone, a big one and zoomed in. 6 px is a gentle pull (a third of a
 * player's disc) that a slow drag goes on past without effort.
 */
export const GUIDE_SNAP_PX = 6;

/** Where "Kiinnitys" is kept (this device; the grid switch before it was not kept at all). */
export const SNAP_MODE_KEY = 'matchops.training.diagramSnap';

export function readSnapMode(): SnapMode {
  try {
    const v = typeof window !== 'undefined' ? window.localStorage.getItem(SNAP_MODE_KEY) : null;
    return v && (SNAP_MODES as readonly string[]).includes(v) ? (v as SnapMode) : 'guides';
  } catch {
    return 'guides';
  }
}

function writeSnapMode(mode: SnapMode): void {
  try {
    window.localStorage.setItem(SNAP_MODE_KEY, mode);
  } catch {
    // Storage unusable (private mode): the choice lasts while the editor is open.
  }
}
export const SHEET_ROWS = ['magnets', 'tiles', 'chips'] as const;
export type SheetRow = (typeof SHEET_ROWS)[number];
export const SHEET_ROW_PX: Record<SheetRow, number> = { magnets: 80, tiles: 66, chips: 56 };
export const SHEET_PAD_PX = 12;
/** The sheet's height with its first `rows` rows (at least the magnets). */
export const sheetHeightFor = (rows: number): number =>
  SHEET_HEAD_PX + SHEET_ROWS.slice(0, Math.max(1, Math.min(SHEET_ROWS.length, rows))).reduce((h, r) => h + SHEET_ROW_PX[r], 0) + SHEET_PAD_PX;
/**
 * The sheet's top and bottom (px) the collapsed rows are chosen with: r6d's 28 px edge and 10 px pad.
 * Owner r15 made the title 34 px taller and approved the PITCH giving that up (about 6-7 % smaller)
 * rather than the collapsed sheet losing a row: the rows are still chosen with this budget, and the
 * pitch is then fitted above the real, taller sheet (planEditorLayout).
 */
export const SHEET_EDGE_BUDGET_PX = 38;
/** The pitch may give up this share of its lines' height so one more whole row fits in the collapsed sheet. */
export const PITCH_BORROW = 0.04;
/** The grass runs this far under the sheet, so its round top corners show grass, never navy. */
const GRASS_UNDER_SHEET_PX = 28;
/**
 * Match view style (owner-approved r6c, 2026-12-11): a solid navy bar on top (the match header's
 * colour), the grass band under it with the match view's narrow side margin, and the magnet sheet
 * in the match capsule's colour. EDGE_PX: the controls' and the overlays' (minimap, zoom chip) side
 * margin.
 */
export const EDGE_PX = 12;
/** The top bar's height under the system bar (px). */
export const EDITOR_BAR_PX = 60;
/** The pitch's lines from the screen's sides (px): the match view's narrow, even margin. */
const FIELD_SIDE_PX = 12;
/**
 * A turned half pitch: the halfway line on the left, the goal (and its net) on the right. A turned
 * goal-end eighth (owner r21) keeps the right one for its half goal's net (its left is a cut edge).
 */
const HALF_SIDE_LEFT_PX = 10;
const HALF_SIDE_RIGHT_PX = 17;
/** Grass past the goal lines of a full pitch (its nets inside it), and round the other areas. */
const FULL_RUN_PX = 16;
const FIELD_RUN_PX = 12;
/**
 * The grass past the pitch's lines on the editor's screen, the SAME at both ends (owner 2026-12-12):
 * a full pitch and the quarter (option A) keep their nets inside FULL_RUN_PX; the others FIELD_RUN_PX.
 */
const editorRun = (area: DrillDiagramArea): number => (area === 'full' || area === 'quarter' ? FULL_RUN_PX : FIELD_RUN_PX);

/**
 * The grass round the lines on the editor's screen (px): `run` above and below (the same at both
 * ends), `sides` left / right. FIXED for the area and the screen (owner 2026-12-13: the pitch never
 * moves when a goal snaps onto a line): at both ends room for a goal's whole net at 100 %
 * (GOAL_SHAPE_R depth, 17-24 px; its selection outline, 5-7 px more, may run under the bar or the
 * sheet: reserving that too would cost the half pitch a row of the sheet). The sides keep the match
 * view's margins (FIELD_SIDE_PX; the turned half HALF_SIDE_*): reserving a net there would cost the
 * pitch 7-12 % of its width on every drill, so a goal's net on a side line draws on to the screen's
 * edge (a few px of it hidden there). A larger goal's net draws on over the margin (under the top
 * bar or the sheet that part is hidden); the pitch is never moved or resized for it.
 */
export function editorMargins(room: { w: number; h: number }, area: AreaSpec, fallbackW: number): { run: number; sides: { l: number; r: number } } {
  const turned = displayTurned(area);
  const on = areaOf(area);
  const run0 = editorRun(on);
  const sides0 =
    turned && on === 'half'
      ? { l: HALF_SIDE_LEFT_PX, r: HALF_SIDE_RIGHT_PX }
      : turned && on === 'eighth' && hasGoals(on, areaPartOf(area))
        ? { l: FIELD_SIDE_PX, r: HALF_SIDE_RIGHT_PX }
        : { l: FIELD_SIDE_PX, r: FIELD_SIDE_PX };
  // The disc radius of a board fitted with the normal margins (near enough for the margin's size).
  const rough = fitBoard({ w: Math.max(1, room.w - sides0.l - sides0.r), h: Math.max(1, room.h) }, area, fallbackW);
  const r = boardDiscRadius(rough.width, false, areaOf(area));
  const ends = Math.ceil(GOAL_SHAPE_R.goal.depth * r + 2);
  return { run: Math.max(run0, ends), sides: sides0 };
}

/** Where the pitch goes on the editor's full screen (EditorPitchPlace). */
export interface EditorPitchPlace {
  fit: BoardFit;
  /** The board box's place in the room. */
  left: number;
  top: number;
  /**
   * The grass (full width): from the top bar's bottom down to the sheet's top and on under its round
   * corners - no navy anywhere between the bar and the sheet (owner r6d).
   */
  grass: { top: number; h: number };
  /** The pitch's lines on the screen (px): their size and their top in the room. */
  lines: { w: number; h: number; top: number };
}

/**
 * Where the pitch goes for a sheet `sheetPx` tall: the largest board whose LINES fit the match
 * view's side margin (FIELD_SIDE_PX; a turned half pitch HALF_SIDE_LEFT / RIGHT) and, with its
 * grass run-off (editorRun: FULL_RUN_PX / FIELD_RUN_PX), the band between the top bar (`barBottom`, px from
 * the room's top) and the sheet. The grass fills that whole band; the lines are centred in it.
 * `left` / `top` are the board box's place in the room.
 */
export function fitEditorPitch(
  room: { w: number; h: number },
  area: AreaSpec,
  barBottom: number,
  fallbackW: number,
  sheetPx: number,
): EditorPitchPlace {
  if (!(room.w > 0 && room.h > 0)) {
    const fit = fitBoard(room, area, fallbackW);
    return { fit, left: 0, top: 0, grass: { top: 0, h: 0 }, lines: { w: fit.boxW, h: fit.boxH, top: 0 } };
  }
  // The lines' inset from the board's edges on the screen (turned: the goal line is on the right).
  const ins = displayLinesInset(area);
  const { run, sides } = editorMargins(room, area, fallbackW);
  const bandTop = barBottom;
  const bandBottom = room.h - sheetPx;
  const availW = Math.max(1, room.w - sides.l - sides.r);
  const availH = Math.max(1, bandBottom - bandTop - 2 * run);
  const fit = fitBoard({ w: availW + ins.l + ins.r, h: availH + ins.t + ins.b }, area, fallbackW);
  const linesW = fit.boxW - ins.l - ins.r;
  const linesH = fit.boxH - ins.t - ins.b;
  const linesTop = bandTop + Math.max(run, Math.round((bandBottom - bandTop - linesH) / 2));
  return {
    fit,
    left: Math.round(sides.l - ins.l + (availW - linesW) / 2),
    top: Math.round(linesTop - ins.t),
    grass: { top: bandTop, h: Math.max(0, bandBottom - bandTop + GRASS_UNDER_SHEET_PX) },
    lines: { w: linesW, h: linesH, top: linesTop },
  };
}

/** The editor's layout for a room: the pitch's place and how many of the sheet's rows show collapsed. */
export interface EditorLayout extends EditorPitchPlace {
  /** The rows the COLLAPSED sheet shows (1..SHEET_ROWS.length; 1 = the magnets). */
  rows: number;
  /** The collapsed sheet's height (px). */
  sheetH: number;
  /** Px of the pitch's width-fitted height given up so the last row fits (the PITCH_BORROW rule; 0 = none). */
  borrowed: number;
}

/**
 * The editor's layout (owner-approved r6d, 2026-12-12), measured - never per device: the pitch is
 * fitted to the WIDTH, its grass from the top bar down; the rest of the room is the COLLAPSED sheet,
 * showing as many whole rows as fit (sheetHeightFor). At least the magnet row: if even that does
 * not fit, the pitch shrinks. If the next row is short by at most PITCH_BORROW of the lines'
 * height, the pitch gives those px up and the row shows (rows chosen on SHEET_EDGE_BUDGET_PX, r15). What is left over (less than a row) goes
 * to the grass, the lines centred in it. Unmeasured (the first paint, jsdom): the magnet row.
 */
export function planEditorLayout(room: { w: number; h: number }, area: AreaSpec, barBottom: number, fallbackW: number): EditorLayout {
  const heightFor = (rows: number) => sheetHeightFor(rows);
  // The rows are chosen on the r6d budget (SHEET_EDGE_BUDGET_PX); the title's extra height comes off the pitch.
  const plannedFor = (rows: number) => sheetHeightFor(rows) - (SHEET_HEAD_PX + SHEET_PAD_PX - SHEET_EDGE_BUDGET_PX);
  if (!(room.w > 0 && room.h > 0)) {
    return { ...fitEditorPitch(room, area, barBottom, fallbackW, heightFor(1)), rows: 1, sheetH: heightFor(1), borrowed: 0 };
  }
  const { run } = editorMargins(room, area, fallbackW);
  // The pitch fitted to the width alone (a room tall enough for anything).
  const natural = fitEditorPitch({ w: room.w, h: 1e6 }, area, barBottom, fallbackW, 0);
  const left = room.h - barBottom - (natural.lines.h + 2 * run);
  let rows = 0;
  for (let i = 1; i <= SHEET_ROWS.length; i++) if (plannedFor(i) <= left) rows = i;
  let borrowed = 0;
  if (rows < SHEET_ROWS.length) {
    const need = plannedFor(rows + 1) - left;
    if (rows === 0 || need <= PITCH_BORROW * natural.lines.h) {
      rows += 1;
      borrowed = Math.max(0, Math.round(need));
    }
  }
  const sheetH = heightFor(rows);
  return { ...fitEditorPitch(room, area, barBottom, fallbackW, sheetH), rows, sheetH, borrowed };
}
/**
 * How far the board slides up (px, >= 0) so a selection never lies under the selection panel (owner
 * r15): its lowest point (the item or one of its handles, `bottom`, px from the room's top) keeps
 * LIFT_GAP_PX above the panel's top - but never so far that its top (`top`) goes under the top bar
 * (`barBottom`, again LIFT_GAP_PX clear). A selection taller than the room between them has its top
 * just under the bar. Rounded to whole px.
 */
export function selectionLift(sel: { top: number; bottom: number }, barBottom: number, panelTop: number, gap = LIFT_GAP_PX): number {
  const need = sel.bottom + gap - panelTop;
  if (!(need > 0)) return 0;
  const room = sel.top - (barBottom + gap);
  return Math.max(0, Math.round(Math.min(need, room)));
}


/**
 * The small things draw at their true size beside the others (a cone is 7 px on an 18 px disc), which
 * reads as a speck in a panel's title (r15 mockup: a cone about as tall as the name). Their title
 * glyph is drawn larger; the 28 px glyph column is unchanged (the extra is transparent margin).
 */
const HEAD_GLYPH_ZOOM: Partial<Record<DrillObjectType, number>> = { cone: 2, gate: 1.3, ball: 1.5, marker: 1.5, pin: 1.5, pole: 1.3 };
function HeadObjectGlyph({ type, color, id }: { type: DrillObjectType; color?: string; id: string }) {
  const zoom = HEAD_GLYPH_ZOOM[type] ?? 1;
  const px = Math.round(26 * zoom);
  const pull = (26 - px) / 2;
  return (
    <span className="flex items-center justify-center" style={{ margin: pull }}>
      <ObjectIcon type={type} color={color} id={id} px={px} />
    </span>
  );
}

/** The status bar's colour while the editor is open: the top bar's (the match header's surface), with no seam. */
export const EDITOR_THEME_COLOR = '#162036';

/**
 * While `active`, every <meta name="theme-color"> says `color` (Chrome on Android, an installed app and
 * the Play Store app colour their status bar from it, and follow a change at once); the earlier values
 * come back when it ends. Nothing else of the page is touched.
 */
export function useThemeColor(color: string, active: boolean): void {
  useEffect(() => {
    if (!active || typeof document === 'undefined') return;
    const metas = Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'));
    const before = metas.map((m) => m.getAttribute('content'));
    for (const m of metas) m.setAttribute('content', color);
    return () => {
      metas.forEach((m, i) => {
        const prev = before[i];
        if (prev === null) m.removeAttribute('content');
        else m.setAttribute('content', prev);
      });
    };
  }, [color, active]);
}

/** Whether the keyboard's focus (a visible ring) is inside the element with this id. */
function keyboardFocusIn(id: string): boolean {
  const el = document.activeElement;
  const host = document.getElementById(id);
  if (!el || !host || !host.contains(el)) return false;
  try {
    return el.matches(':focus-visible');
  } catch {
    // An engine without :focus-visible: no ring to keep.
    return false;
  }
}
/** Two taps this close (px) and quick (DOUBLE_TAP_MS) on a zoomed board fit the picture back. */
const DOUBLE_TAP_PX = 30;
/** A finger that moves this far (px) on the sheet drags it; less is a tap. */
const DRAG_SLOP_PX = 8;
/**
 * A release this fast (px per ms) snaps the sheet the way the finger went, however far it got
 * (350 px/s: a deliberate flick; a slow drag is decided by how far it went).
 */
const FLICK_PX_PER_MS = 0.35;
/** A finger still this long (ms) before it lifts is not a flick. */
const FLICK_REST_MS = 100;
/** The sheet's glide to open / its row after a drag. */
const SHEET_SETTLE_MS = 180;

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
  gate: 'Gate',
  rebounder: 'Rebounder',
  corner_flag: 'Corner flag',
  bench: 'Bench',
  pass: 'Pass',
  run: 'Run',
  drib: 'Dribble',
  zone_rect: 'Area',
  zone_circle: 'Circle',
  zone_line: 'Line',
  text: 'Text',
  pen: 'Pen',
  // Concept mode only (Issue #1270 PR 4); named by CONCEPT_TOOL_FALLBACK there.
  long: 'Long pass',
  press: 'Press',
  shot: 'Shot',
  highlight: 'Highlight',
};

/** English fallbacks of a goal's sizes (owner r17): the name and the measures. */
const GOAL_SIZE_FALLBACK: Record<GoalSize, [string, string]> = {
  '8v8': ['8v8 goal', '5 × 2 m'],
  small: ['Small goal', '3 × 2 m'],
  full: ['Full-size', '7.32 × 2.44 m'],
};

const AREA_FALLBACK: Record<DrillDiagramArea, string> = {
  full: 'Full pitch',
  half: 'Half',
  quarter: 'Quarter',
  eighth: 'Eighth',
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
  // `yellow` draws Joukkue A's white and `blue` the navy (owner r16: named as they look).
  yellow: 'White',
  blue: 'Navy',
  red: 'Red',
  green: 'Green',
  orange: 'Orange',
  white: 'White',
  black: 'Black',
  purple: 'Purple',
  gold: 'Yellow',
  sky: 'Blue',
};

const SECTION_FALLBACK: Record<string, string> = {
  warmup: 'Warm-up',
  drills: 'Drills',
  teams: 'Two teams',
};

/**
 * Concept mode (Pelikirja): team A is always us and team B the opponents, so the players are named
 * that way instead of "Joukkue A / B" (Finnish pass 2026-12-25). The drill editor keeps A / B.
 */
const CONCEPT_TOOL_FALLBACK = {
  playerA: 'Own player',
  playerB: 'Opponent',
  gkA: 'Own keeper',
  gkB: "Opponents' keeper",
  // The Pelikirja's own marks (Issue #1270 PR 4).
  long: 'Long pass',
  press: 'Press',
  shot: 'Shot',
  highlight: 'Highlight',
} as const;

/**
 * A tool's (and a thing's) name. On a futsal drawing the goal is "Futsalmaali" (owner r24): every goal
 * there is the 3 x 2 m futsal goal (goalShapeOf), so the one goal magnet is named for it.
 */
const toolLabel = (t: T, k: DiagramTool, court?: GameType, concept?: boolean) =>
  concept && k in CONCEPT_TOOL_FALLBACK
    ? t(`playbook.steps.tool.${k}`, CONCEPT_TOOL_FALLBACK[k as keyof typeof CONCEPT_TOOL_FALLBACK])
    : k === 'goal' && court === 'futsal'
      ? t('training.diagram.tool.futsalGoal', 'Futsal goal')
      : t(`training.diagram.tool.${k}`, TOOL_FALLBACK[k]);
const formationLabel = (t: T, id: FormationId) => t(`training.diagram.formation.${id}`, FORMATION_FALLBACK[id]);
const colorLabel = (t: T, c: DiagramColor) => t(`training.diagram.color.${c}`, COLOR_FALLBACK[c]);

const BTN_FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';

function ToolIcon({ tool, diagram, px = 28 }: { tool: DiagramTool; diagram: Pick<DrillDiagram, 'teams'>; px?: number }) {
  const common = { width: px, height: px, viewBox: '0 0 26 26', 'aria-hidden': true } as const;
  if (tool === 'select') return <HiOutlineCursorArrowRays style={{ width: px - 4, height: px - 4 }} aria-hidden="true" />;
  if (tool === 'playerA' || tool === 'playerB' || tool === 'playerN' || tool === 'gkA' || tool === 'gkB') {
    const side = tool === 'playerA' || tool === 'gkA' ? 'A' : tool === 'playerB' || tool === 'gkB' ? 'B' : 'N';
    return (
      <svg width={px} height={px} viewBox="-14 -14 28 28" aria-hidden="true">
        <PlayerShape r={10.5} fill={teamHex(diagram, side)} gk={tool.startsWith('gk')} neutral={side === 'N'} />
      </svg>
    );
  }
  if (isObjectTool(tool)) return <ObjectIcon type={tool} id={`tool-${tool}-${px}`} px={px} />;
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
          <path d="M4 20 L19 7" stroke="#fff" strokeWidth={2.2} strokeLinecap="round" strokeDasharray="3.5 3" />
          <path d="M22 4 L14.5 7 L19 11.5 Z" fill="#fff" />
        </svg>
      );
    case 'drib':
      return (
        <svg {...common}>
          <path d="M3 18 C5 14, 7 14, 8.5 17 S12 20, 13.5 16 S17 12, 19 9" fill="none" stroke="#fff" strokeWidth={1.8} strokeLinecap="round" />
          <path d="M22 4 L15 7 L19.5 11 Z" fill="#fff" />
        </svg>
      );
    case 'zone_rect':
      return (
        <svg {...common}>
          <rect x={3} y={6} width={20} height={14} fill="rgba(255,255,255,0.12)" stroke="#fff" strokeWidth={1.6} strokeDasharray="3 2" />
        </svg>
      );
    case 'zone_circle':
      return (
        <svg {...common}>
          <circle cx={13} cy={13} r={9} fill="rgba(255,255,255,0.12)" stroke="#fff" strokeWidth={1.6} strokeDasharray="3 2" />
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
          <path d="M3 19 C6 12, 9 21, 12 15 S17 9, 19 12" fill="none" stroke="#cbd5e1" strokeWidth={2} strokeLinecap="round" />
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

/** A press held this long without moving is a long press (owner r6d: "select several"). */
/** An empty list of items (a steady reference for the board). */
const NO_REFS: readonly DiagramItemRef[] = [];

export const LONG_PRESS_MS = 450;

export interface LongPressHandlers {
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
  onPointerMove: (e: React.PointerEvent<HTMLElement>) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  onClickCapture: (e: React.MouseEvent) => void;
  onContextMenu: (e: React.MouseEvent) => void;
}

/** A short buzz where the phone can (a long press took effect). */
function buzz(): void {
  try {
    navigator.vibrate?.(12);
  } catch {
    // Not every browser lets a page vibrate; the change on the screen is the feedback then.
  }
}

/**
 * A long press on a button (LONG_PRESS_MS, the finger still within DRAG_SLOP_PX): `onLong` runs and
 * the click that ends the press is swallowed (it is not a tap). A press that moves - a scroll of the
 * row, a drag of the sheet - is never a long press. The phone's own long-press menu is kept off.
 */
function useLongPress(onLong: () => void): LongPressHandlers {
  const onLongRef = useRef(onLong);
  useLayoutEffect(() => {
    onLongRef.current = onLong;
  });
  const timer = useRef<number | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  const stop = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => stop, [stop]);
  return useMemo(
    () => ({
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        fired.current = false;
        start.current = { x: e.clientX, y: e.clientY };
        stop();
        timer.current = window.setTimeout(() => {
          timer.current = null;
          fired.current = true;
          buzz();
          onLongRef.current();
        }, LONG_PRESS_MS);
      },
      onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
        const s = start.current;
        if (!s || timer.current === null) return;
        if (Math.hypot(e.clientX - s.x, e.clientY - s.y) >= DRAG_SLOP_PX) stop();
      },
      onPointerUp: stop,
      onPointerCancel: stop,
      onClickCapture: (e: React.MouseEvent) => {
        if (!fired.current) return;
        fired.current = false;
        e.preventDefault();
        e.stopPropagation();
      },
      onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    }),
    [stop],
  );
}

/**
 * A round magnet on the sheet (round 4, design A): the tool's own picture on
 * a raised navy disc, its name under it; the tool in use has the amber ring.
 * Without a label (the collapsed row) the name is the button's accessible name.
 */
function MagnetButton({
  tool,
  label,
  on,
  onClick,
  testId,
  diagram,
  px = 48,
  glyphPx = 32,
  showLabel = true,
  filled = false,
  title,
  pressProps,
  children,
}: {
  tool?: DiagramTool;
  label: string;
  on: boolean;
  onClick: () => void;
  testId: string;
  diagram: Pick<DrillDiagram, 'teams'>;
  px?: number | string;
  glyphPx?: number;
  showLabel?: boolean;
  /**
   * A mode that is ON (Valitse while "select several" is on, owner r6d): a filled orange disc and an
   * orange name - unlike the outline ring of the tool in use. `aria-pressed` says it to a screen reader.
   */
  filled?: boolean;
  /** A tip (a long press does more). */
  title?: string;
  /** A long press's handlers (useLongPress). */
  pressProps?: LongPressHandlers;
  /** A picture of its own (Valitse) instead of the tool's. */
  children?: React.ReactNode;
}) {
  const glyph = children ?? (tool ? <ToolIcon tool={tool} diagram={diagram} px={glyphPx} /> : null);
  return (
    <button
      type="button"
      aria-pressed={on || filled}
      aria-label={showLabel ? undefined : label}
      title={showLabel ? title : (title ?? label)}
      onClick={onClick}
      {...pressProps}
      className={`flex w-full min-w-0 flex-col items-center gap-[5px] rounded-[16px] text-[11.5px] font-semibold leading-[1.15] tracking-[-0.01em] [-webkit-touch-callout:none] ${
        filled ? 'text-action' : on ? 'text-ink' : 'text-ink-2'
      } ${BTN_FOCUS}`}
      data-testid={testId}
      data-filled={filled ? 'true' : undefined}
    >
      {filled ? (
        <span
          className="flex flex-none items-center justify-center rounded-full text-on-action"
          style={{ width: px, height: px, background: 'linear-gradient(180deg,#ffc64f,#ff9a1f)', boxShadow: 'inset 0 1px 0 rgb(255 255 255 / 0.5), 0 6px 14px -6px rgb(255 140 20 / 0.7)' }}
          aria-hidden="true"
          data-testid="magnet-disc"
          data-filled="true"
        >
          {glyph}
        </span>
      ) : (
        <MagnetDisc px={px} on={on} flat>
          {glyph}
        </MagnetDisc>
      )}
      {/* The full name (owner r5): never cut; a two-word name may take a second line, a long compound
          breaks only at its seam (owner r13: never "Lautaskarti/o"). */}
      {showLabel && (
        <span className={`max-w-full text-center ${LABEL_NO_BREAK}`} data-testid="magnet-label">
          {softHyphenate(label)}
        </span>
      )}
    </button>
  );
}

/** A labelled chalk tile (Syöttö, Kuljetus, Juoksu, Teksti, Alue, Kynä): a well with the tool's line picture. */
function TileButton({
  label,
  on,
  onClick,
  testId,
  children,
  compact = false,
}: {
  label: string;
  on: boolean;
  onClick: () => void;
  testId: string;
  children: React.ReactNode;
  /** In the 56 px chips row (concept mode's marks): 48 px tall. */
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`flex ${compact ? 'h-[48px] gap-[2px]' : 'h-[56px] gap-[3px]'} w-full min-w-0 flex-col items-center justify-center rounded-[16px] px-0.5 text-[11.5px] font-semibold leading-tight ${BTN_FOCUS} ${
        on ? `${ACTION_RING} text-ink` : 'bg-white/[0.07] text-[#e2e8f0]'
      }`}
      data-testid={testId}
    >
      <span className="flex h-6 items-center" aria-hidden="true">
        {children}
      </span>
      <span className={`max-w-full text-center leading-[1.1] ${LABEL_NO_BREAK}`} data-testid="tile-label">
        {softHyphenate(label)}
      </span>
    </button>
  );
}

/**
 * The item width of a row that scrolls sideways (owner r5 2026-12-11): as many whole items as fit at
 * `minItem` or wider, and half of the next one peeking at the right edge (it reads as "more"). A row
 * whose items all fit shares the width out evenly.
 */
export function peekItemWidth(rowWidth: number, count: number, minItem: number, gap: number): number {
  if (count <= 0 || rowWidth <= 0) return minItem;
  if (count * minItem + (count - 1) * gap <= rowWidth) return (rowWidth - (count - 1) * gap) / count;
  const whole = Math.max(1, Math.floor((rowWidth - minItem / 2) / (minItem + gap)));
  return (rowWidth - whole * gap) / (whole + 0.5);
}

/** The soft fade at a scrolling row's ends: only on a side where there is more to see. */
const rowFade = (start: boolean, end: boolean): React.CSSProperties => {
  if (start && end) return {};
  const mask = `linear-gradient(to right, ${start ? '#000 0' : 'transparent 0, #000 18px'}, ${end ? '#000 100%' : '#000 calc(100% - 26px), transparent 100%'})`;
  return { WebkitMaskImage: mask, maskImage: mask };
};

/**
 * A row of the sheet that scrolls sideways (owner r5 2026-12-11): the magnets, the tool tiles, the
 * collapsed row. The last visible item half-peeks at the right edge and the ends fade softly; there is
 * no scrollbar. `touch-action: pan-x`: a sideways swipe scrolls the row (the browser's own pan), a
 * vertical one stays with the sheet's drag (useSheetDrag drops a press that goes sideways first).
 */
function PeekRow({
  children,
  minItem,
  gap,
  fallbackWidth,
  className = '',
  align = 'start',
  padX = 0,
  testId,
}: {
  children: React.ReactNode;
  minItem: number;
  /** The row's own horizontal padding in px (its className's pl-4 = 16). */
  padX?: number;
  gap: number;
  /** The row's width before it has been measured (jsdom, the first paint). */
  fallbackWidth: number;
  className?: string;
  align?: 'start' | 'center';
  testId: string;
}) {
  const [sizeRef, size] = useElementSize<HTMLDivElement>();
  const el = useRef<HTMLDivElement | null>(null);
  const setRef = useCallback(
    (node: HTMLDivElement | null) => {
      el.current = node;
      sizeRef(node);
    },
    [sizeRef],
  );
  const items = React.Children.toArray(children);
  // clientWidth counts the row's own padding: the items share what is left, so a row whose items all
  // fit shows the last one whole instead of cut by the padding.
  const width = peekItemWidth(size.w ? size.w - padX : fallbackWidth, items.length, minItem, gap);
  const [edges, setEdges] = useState({ start: true, end: true });
  const readEdges = useCallback(() => {
    const node = el.current;
    if (!node) return;
    const start = node.scrollLeft <= 1;
    const end = node.scrollLeft + node.clientWidth >= node.scrollWidth - 1;
    setEdges((e) => (e.start === start && e.end === end ? e : { start, end }));
  }, []);
  useEffect(readEdges, [readEdges, size.w, items.length]);
  return (
    <div
      ref={setRef}
      onScroll={readEdges}
      className={`no-scrollbar flex overflow-x-auto overscroll-x-contain ${align === 'center' ? 'items-center' : 'items-start'} ${className}`}
      style={{ gap, touchAction: 'pan-x', ...rowFade(edges.start, edges.end) }}
      data-testid={testId}
      data-scroll-start={edges.start ? 'true' : 'false'}
      data-scroll-end={edges.end ? 'true' : 'false'}
    >
      {items.map((child, i) => (
        <div key={React.isValidElement(child) && child.key != null ? child.key : i} className="flex flex-shrink-0 justify-center" style={{ width }}>
          {child}
        </div>
      ))}
    </div>
  );
}

/** A round chip of the sheet (the marks' size, the layouts, "..."): 44 px tall (in px: the chips row is a fixed 56 px). */
const SHEET_CHIP = `flex h-[44px] min-w-0 flex-shrink-0 items-center gap-2 rounded-full pl-3 pr-4 text-[14px] font-semibold ${BTN_FOCUS}`;
/** The sheet's pills (Valitse, the size, ...): flat on the capsule's navy, the chosen one with the action ring. */
const sheetChipClass = (on: boolean) => `${SHEET_CHIP} text-ink ${on ? ACTION_RING : 'bg-white/[0.07]'}`;

/** The room: the match view's navy round the grass band. */
const ROOM_NAVY: React.CSSProperties = { background: TRAINING_FRAME_NAVY };

/** The sheet's face: the match bottom capsule's navy (modalStyles matchCapsuleStyle), its fine light edge. */
const SHEET_FACE: React.CSSProperties = {
  background: '#1e293b',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.08), inset 0 0 0 1px rgba(255,255,255,0.05), 0 -12px 28px -10px rgba(2,6,23,0.75)',
};
/** The open sheet lies OVER the pitch: a softer, wider shadow along its top edge shows the layer. */
const SHEET_OVER_SHADOW = 'inset 0 1px 0 rgba(255,255,255,0.08), inset 0 0 0 1px rgba(255,255,255,0.05), 0 -6px 14px -4px rgba(2,6,23,0.55), 0 -22px 44px -10px rgba(2,6,23,0.6)';
/** A disabled control on the navy (the match capsule's buttons) is plain grey. */
const FLAT_DISABLED = 'disabled:text-ink disabled:opacity-40';
/** The chosen tool / chip: the action ring (orange only for actions). */
const ACTION_RING = 'bg-action/[0.12] shadow-[0_0_0_2px_var(--color-action)]';
/** A frosted chip over the pitch (the zoom). */
const GLASS_CHIP =
  'bg-[rgb(12_19_36/0.72)] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.12),0_12px_28px_-12px_rgb(0_0_0/0.6)] backdrop-blur-md';

/**
 * A bottom sheet over the editor (the palette, the layouts). Back / Escape
 * closes it. Rendered into <body>: inside the drill editor's own stacking
 * context its fixed Save / Cancel bar would cover the bottom of the sheet.
 */
function Sheet({ title, aside, onClose, children, testId }: { title: string; /** A short note beside the title. */ aside?: string; onClose: () => void; children: React.ReactNode; testId: string }) {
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
          {aside && <span className="min-w-0 truncate text-[12px] font-medium text-ink-3">{aside}</span>}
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
const FormationPreview = React.memo(function FormationPreview({ id, width, court }: { id: FormationId; width: number; /** The drawing's sport (r28 O11): the layout shown on its floor. */ court: GameType }) {
  const diagram = useMemo(() => {
    const result = addFormation(emptyDiagram('grid', court), id);
    return result.ok ? result.diagram : emptyDiagram('grid', court);
  }, [id, court]);
  return <DrillDiagramBoard diagram={diagram} width={width} still />;
});

/**
 * The colours offered (owner r16, 2026-12-14: eight in one row, in this order): white, a real yellow
 * (`gold`), a real blue (`sky`), the navy (`blue`), red, green, orange, purple. `yellow` (drawn as
 * Joukkue A's white) and `black` (the panel's own navy) are not offered - a drawing that has them
 * keeps them and draws as before (COLOR_HEX is untouched).
 */
export const PICKER_COLORS: readonly DiagramColor[] = ['white', 'gold', 'sky', 'blue', 'red', 'green', 'orange', 'purple'];
/** The offered colour a stored one shows as chosen: the two not offered look like white and the navy. */
export const pickerColorOf = (c: string | undefined): DiagramColor | undefined =>
  c === 'yellow' ? 'white' : c === 'black' ? 'blue' : (PICKER_COLORS as readonly string[]).includes(c ?? '') ? (c as DiagramColor) : undefined;

/**
 * The colours in one row (owner r16): eight equal cells across the panel. Eight 44 px buttons need
 * 352 px; a 360 px phone has 328 px inside the 16 px margins, so a cell may be 41 px wide - the
 * button stays 44 x 44 and overlaps its neighbour's cell by 1.5 px (no colour hidden behind a
 * scroll), the visible disc is 32 px. The chosen one is ringed white.
 */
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
  const shown = pickerColorOf(value);
  return (
    <div role="group" aria-label={label} className="grid min-w-0 flex-1 grid-cols-8 items-center justify-items-center" data-testid={testId}>
      {PICKER_COLORS.map((c) => {
        const on = shown === c;
        return (
          <button
            key={c}
            type="button"
            aria-pressed={on}
            aria-label={colorLabel(t, c)}
            onClick={() => onPick(c)}
            className={`flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full ${BTN_FOCUS}`}
            data-testid={`${testId}-${c}`}
          >
            <span
              className="block h-8 w-8 rounded-full"
              style={{
                background: COLOR_HEX[c],
                boxShadow: on ? '0 0 0 2px #1e293b, 0 0 0 4px #fff' : 'inset 0 0 0 2px rgb(255 255 255 / 0.22)',
              }}
              aria-hidden="true"
            />
          </button>
        );
      })}
    </div>
  );
}

/** The house chips (X9) in the panels: 44 px tall (owner r15: every control at least 44 x 44). */
const chipClass = (on: boolean) => `${on ? chipSelectedStyle : chipStyle} min-h-11! h-11 px-[15px]!`;

const SIZE_KEYS: Record<number, { key: string; fallback: string }> = {
  0.5: { key: 'xs', fallback: 'Very small' },
  0.75: { key: 's', fallback: 'Small' },
  1: { key: 'm', fallback: 'Normal' },
  1.25: { key: 'l', fallback: 'Large' },
};
/** The drawing's size for the marks by name; a stored size between the steps as a percentage. */
/** "Koko ja viivat": as wide as the mockup (348 px, less on a narrow phone: menuPlace). */
const LOOK_POPOVER_W = 348;
/** The "..." menu (owner r15 mockup): 340 px, less on a narrow phone. */
const ACTIONS_MENU_W = 340;
/** The selection's "…" menu. */
const ITEM_MENU_W = 260;

function linesName(t: T, k: PitchLinesStyle): string {
  if (k === 'bounds') return t('training.diagram.linesName.bounds', 'Bounds only');
  if (k === 'faint') return t('training.diagram.linesName.faint', 'Faint');
  return t('training.diagram.linesName.all', 'All');
}

/** Two players on the area (board units), for the lines tiles' tiny pictures. */
const LINES_PREVIEW_PLAYERS: DrillDiagram['players'] = [
  { id: 'w', x: 18, y: 42, side: 'A' },
  { id: 'n', x: 34, y: 36, side: 'B' },
];

/** A lines style's tiny picture (a quarter, or the grid square on Ruutu), drawn by the app's own board. */
const LinesPreview = React.memo(function LinesPreview({ area, lines, court }: { area: DrillDiagramArea; lines: PitchLinesStyle; court: GameType }) {
  const diagram = useMemo<DrillDiagram>(
    () => ({ ...emptyDiagram(area, court), players: LINES_PREVIEW_PLAYERS, ...(lines === 'all' ? {} : { lines }) }),
    [area, lines, court],
  );
  return (
    <span className="drill-pic block overflow-hidden" aria-hidden="true" data-testid={`diagram-lines-preview-${lines}`}>
      <DisplayBoard diagram={diagram} boxWidth={78} still />
    </span>
  );
});

function sizeName(t: T, value: number): string {
  const named = SIZE_KEYS[value];
  return named
    ? t(`training.diagram.sizeName.${named.key}`, named.fallback)
    : t('training.diagram.itemSizeValue', '{{n}}%', { n: Math.round(value * 100) });
}

interface DrillDiagramEditorProps {
  value: DrillDiagram | null;
  /**
   * The drill's sport (owner r18): a new drawing starts on its court, and when it changes (the drill's
   * "Laji") the drawing moves to the new court (the reducer's `court`). The drawing then carries it.
   */
  gameType?: GameType;
  onChange: (diagram: DrillDiagram | null) => void;
  /** Told when the full screen opens / closes (the drill editor stands its Escape down meanwhile). */
  onFullscreenChange?: (open: boolean) => void;
  /** Faint strokes over the board, never edited or saved (the AI draft's sketch, #35). */
  overlay?: readonly DrillDiagramDrawing[];
  /**
   * Concept mode (the Pelikirja's own concepts, Issue #1270 PR 3): the editor opens straight on the
   * full screen as a concept's STEPS editor - each phase a step with its title and text (the strip
   * under the top bar, the step sheet), only the tools a concept stores, Valmis saves through
   * `onDone`, back asks through `onExit`. Absent for a drill: the editor is exactly the drill editor.
   */
  concept?: ConceptEditorMode;
}

/**
 * The tools a concept stores (concept mode): the players, the goalkeepers, the ball; the arrows (where
 * the ball goes: pass, long ball, shot; with the ball: dribble; without it: run); and the Pelikirja's
 * marks - the press, the highlight ring and the areas (Issue #1270 PR 4). Five tiles a row: every one
 * shows whole on a 360 px phone (no sideways scroll), its name under it.
 */
const CONCEPT_MAGNETS: readonly DiagramTool[] = ['playerA', 'playerB', 'gkA', 'gkB', 'ball'];
const CONCEPT_TILES: readonly DiagramTool[] = ['pass', 'long', 'shot', 'drib', 'run'];
export const CONCEPT_MARK_TILES: readonly DiagramTool[] = ['press', 'highlight', 'zone_rect', 'zone_circle'];
/** A concept arrow's kind chooser (the selection panel), in the tool rows' order. */
const CONCEPT_ARROW_ORDER = ['pass', 'long', 'shot', 'drib', 'run', 'press'] as const;

type Target =
  | { kind: 'handle'; handle: HandleKind; index?: number; offset?: number }
  /**
   * An item. `arrow` (owner r11, an arrow tool on): a player or the ball, where a drag draws an
   * arrow from it rather than moving it (a tap still selects; held first, then moved = moves it).
   */
  | { kind: 'item'; hit: DiagramItemRef; arrow?: { tool: ArrowTool; from: DiagramPoint } }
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
  /** A long press on the item took effect ("select several" on): its lift is not a tap. */
  held?: boolean;
}

/** The mini pitch of the piece picker (owner r19): 68 x 105 m at this many px a metre, upright, a goal at the top. */
const PIECE_PX_M = 1.8;
const PIECE_W = 68 * PIECE_PX_M;
const PIECE_H = 105 * PIECE_PX_M;

/** A piece's name for the screen reader and the caption: its end of the pitch and its side (owner r19). */
export function areaPartName(t: TFunction, area: DrillDiagramArea, part: number): string {
  const row = Math.floor(part / 2);
  const side = part % 2 === 0 ? t('training.diagram.pieceSide.left', 'left touchline') : t('training.diagram.pieceSide.right', 'right touchline');
  const rowName =
    area === 'quarter'
      ? row === 0
        ? t('training.diagram.pieceRow.quarterTop', 'Top end')
        : t('training.diagram.pieceRow.quarterBottom', 'Bottom end')
      : [
          t('training.diagram.pieceRow.eighthTopGoal', 'Top end, goal side'),
          t('training.diagram.pieceRow.eighthTopHalfway', 'Top end, halfway side'),
          t('training.diagram.pieceRow.eighthBottomHalfway', 'Bottom end, halfway side'),
          t('training.diagram.pieceRow.eighthBottomGoal', 'Bottom end, goal side'),
        ][row];
  return t('training.diagram.pieceName', '{{row}}, {{side}}', { row: rowName, side });
}

/**
 * Which piece of the pitch (owner r19): a small full pitch, a goal at the top, split into the area's 4
 * quarters or 8 eighths; the coach taps the piece the drill is on (the chosen one amber). In the "..."
 * menu (`menu`: menu items, the menu's arrow keys) and on the start card (toggle buttons).
 */
export function AreaPartPicker({
  area,
  part,
  onPick,
  menu = false,
  testId = 'diagram-piece',
}: {
  area: DrillDiagramArea;
  part: number;
  onPick: (part: number) => void;
  menu?: boolean;
  testId?: string;
}) {
  const { t } = useTranslation();
  const count = areaPartCount(area);
  if (count === 0) return null;
  const rows = count / 2;
  const m = 3;
  const w = PIECE_W - 2 * m;
  const h = PIECE_H - 2 * m;
  const k = PIECE_PX_M;
  const line = { fill: 'none', stroke: '#fff', strokeOpacity: 0.75, strokeWidth: 1.1 } as const;
  const cut = { stroke: '#fff', strokeOpacity: 0.55, strokeWidth: 1, strokeDasharray: '3 3' } as const;
  const box = (bw: number, bh: number, top: boolean) => (
    <rect x={m + (w - bw * k) / 2} y={top ? m : m + h - bh * k} width={bw * k} height={bh * k} {...line} />
  );
  const titleId = `${testId}-title`;
  return (
    <div className="flex items-center gap-3 px-2 pb-2 pt-1" data-testid={testId}>
      <div className="relative flex-shrink-0" style={{ width: PIECE_W, height: PIECE_H }}>
        <svg viewBox={`0 0 ${PIECE_W} ${PIECE_H}`} width={PIECE_W} height={PIECE_H} aria-hidden="true" className="absolute inset-0">
          <rect x={m} y={m} width={w} height={h} rx={2} {...line} fill="#2f7d3b" />
          <path d={`M${m} ${m + h / 2} H${m + w}`} {...line} />
          <circle cx={m + w / 2} cy={m + h / 2} r={9.15 * k} {...line} />
          {box(40.3, 16.5, true)}
          {box(18.3, 5.5, true)}
          {box(40.3, 16.5, false)}
          {box(18.3, 5.5, false)}
          {/* Where the pieces are cut: the long centre line, and across each half for the eighths. */}
          <path d={`M${m + w / 2} ${m} V${m + h}`} {...cut} />
          {count === 8 && <path d={`M${m} ${m + h / 4} H${m + w} M${m} ${m + (3 * h) / 4} H${m + w}`} {...cut} />}
        </svg>
        <div
          role="group"
          aria-labelledby={titleId}
          className="absolute grid"
          style={{ left: m, top: m, width: w, height: h, gridTemplateColumns: 'repeat(2, 1fr)', gridTemplateRows: `repeat(${rows}, 1fr)` }}
        >
          {Array.from({ length: count }, (_, i) => {
            const on = i === part;
            return (
              <button
                key={i}
                type="button"
                {...(menu ? { role: 'menuitemradio', 'aria-checked': on } : { 'aria-pressed': on })}
                aria-label={areaPartName(t, area, i)}
                onClick={() => onPick(i)}
                className={`min-h-11 rounded-[3px] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white ${
                  on ? 'bg-action/45 shadow-[inset_0_0_0_2px_var(--color-action)]' : 'hover:bg-white/[0.12]'
                }`}
                data-testid={`${testId}-${i}`}
              />
            );
          })}
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <span id={titleId} className="text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3">
          {t('training.diagram.pieceTitle', 'Where on the pitch')}
        </span>
        <span className="text-[15px] font-semibold leading-[1.25] text-ink" data-testid={`${testId}-name`}>
          {areaPartName(t, area, part)}
        </span>
        <span className="text-[12.5px] leading-[1.35] text-ink-3">{t('training.diagram.pieceHint', 'Tap the part of the pitch the drill is on. The drawing stays as it is.')}</span>
      </div>
    </div>
  );
}

interface SizeSide {
  key: 'w' | 'h';
  label: string;
  min: number;
  max: number;
  /** The typed value as a side (whole metres within min..max), or null when not a number. */
  clamp: (v: unknown) => number | null;
}

/**
 * A size in metres in the "..." menu (Ruutu owner-approved r14; the futsal court owner r20): the
 * ready sizes and "Oma koko" (each side in whole metres within its bounds, set when the field is left
 * or Enter is pressed). The board takes the size's shape; the marks keep their places on it.
 * `sides` are the custom fields in their order; `order` is the size's two numbers as shown.
 */
function SizeControl({
  size,
  presets,
  sides,
  title,
  order,
  note,
  testId,
  onSize,
}: {
  size: GridSize;
  presets: readonly GridSize[];
  sides: readonly [SizeSide, SizeSide];
  title: string;
  order: (size: GridSize) => [number, number];
  /** A ready size's name under its numbers (the court's small hall), if it has one. */
  note?: (size: GridSize) => string | undefined;
  testId: string;
  onSize: (size: GridSize) => void;
}) {
  const { t } = useTranslation();
  const preset = presets.some((p) => p.w === size.w && p.h === size.h);
  const [custom, setCustom] = useState(!preset);
  const [draft, setDraft] = useState({ w: String(size.w), h: String(size.h) });
  // The fields follow a size set elsewhere (a ready size, undo): adjusted while rendering, no effect.
  const [shown, setShown] = useState(size);
  if (shown.w !== size.w || shown.h !== size.h) {
    setShown(size);
    setDraft({ w: String(size.w), h: String(size.h) });
  }
  const sideOf = (key: 'w' | 'h') => (sides[0].key === key ? sides[0] : sides[1]);
  const apply = () => {
    const w = sideOf('w').clamp(Number(draft.w));
    const h = sideOf('h').clamp(Number(draft.h));
    if (w === null || h === null || draft.w.trim() === '' || draft.h.trim() === '') {
      setDraft({ w: String(size.w), h: String(size.h) });
      return;
    }
    setDraft({ w: String(w), h: String(h) });
    if (w !== size.w || h !== size.h) onSize({ w, h });
  };
  const chip = (on: boolean) =>
    `flex h-11 min-w-0 items-center justify-center whitespace-nowrap rounded-[12px] px-1 text-[12.5px] font-semibold tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-action ${
      on ? 'bg-white/[0.08] text-action ring-2 ring-inset ring-action' : 'bg-white/[0.03] text-ink-2 hover:bg-white/[0.06]'
    }`;
  const field = ({ key, label, min, max }: SizeSide) => (
    <label key={key} className="flex min-w-0 flex-1 items-center gap-1.5 rounded-[12px] bg-white/[0.04] px-2.5">
      <span className="text-[12.5px] text-ink-3">{label}</span>
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step={1}
        value={draft[key]}
        onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
        onBlur={apply}
        onKeyDown={(e) => {
          if (e.key === 'Enter') apply();
        }}
        className="h-11 w-full min-w-0 bg-transparent text-right text-[15px] font-semibold tabular-nums text-ink focus:outline-none"
        data-testid={`${testId}-${key}`}
      />
      <span className="text-[12.5px] text-ink-3">m</span>
    </label>
  );
  return (
    <div className="px-1 pb-1.5" data-testid={testId}>
      <p className="flex items-baseline gap-2 px-2 pb-1 pt-0.5 text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3" id={`${testId}-label`}>
        {title}
        <span className="normal-case tracking-normal tabular-nums text-ink-2" data-testid={`${testId}-value`}>
          {t('training.diagram.gridSizeValue', '{{w}} × {{h}} m', { w: order(size)[0], h: order(size)[1] })}
        </span>
      </p>
      <div role="group" aria-labelledby={`${testId}-label`} className="grid grid-cols-4 gap-1">
        {presets.map((p) => {
          const on = !custom && p.w === size.w && p.h === size.h;
          return (
            <button
              key={`${p.w}x${p.h}`}
              type="button"
              role="menuitemradio"
              aria-checked={on}
              onClick={() => {
                setCustom(false);
                onSize(p);
              }}
              className={chip(on)}
              data-testid={`${testId}-${p.w}x${p.h}`}
            >
              {note?.(p) ? (
                <span className="flex flex-col items-center leading-[1.15]">
                  <span>{order(p).join('\u202F×\u202F')}</span>
                  <span className="text-[10.5px] font-medium text-ink-3">{note(p)}</span>
                </span>
              ) : (
                order(p).join('\u202F×\u202F')
              )}
            </button>
          );
        })}
        <button type="button" role="menuitemradio" aria-checked={custom} onClick={() => setCustom(true)} className={`${chip(custom)} col-span-4`} data-testid={`${testId}-custom`}>
          {t('training.diagram.gridSizeCustom', 'Custom')}
        </button>
      </div>
      {custom && (
        <div className="flex flex-col gap-1.5 pt-1.5" data-testid={`${testId}-fields`}>
          {sides.map(field)}
        </div>
      )}
    </div>
  );
}

/** Ruutu's size (owner-approved r14), in the "..." menu while the area is Ruutu: width x length as stored. */
function GridSizeControl({ size, court, onSize }: { size: GridSize; /** The drawing's sport: its ready sizes (owner r18: indoor ones on futsal). */ court: GameType; onSize: (size: GridSize) => void }) {
  const { t } = useTranslation();
  const side = (key: 'w' | 'h', label: string): SizeSide => ({ key, label, min: GRID_SIZE_MIN, max: GRID_SIZE_MAX, clamp: gridSide });
  return (
    <SizeControl
      size={size}
      presets={gridSizePresets(court)}
      sides={[side('w', t('training.diagram.gridSizeW', 'Width')), side('h', t('training.diagram.gridSizeH', 'Length'))]}
      title={t('training.diagram.gridSizeLabel', 'Grid size')}
      order={(g) => [g.w, g.h]}
      testId="diagram-grid-size"
      onSize={onSize}
    />
  );
}

/**
 * The futsal court's size (owner r20, 2026-12-14), in the "..." menu on a futsal drawing's full or
 * half court: 38 x 25 (the default), 40 x 20, 40 x 25, 30 x 15 ("small hall") and "Oma koko" within
 * the rules' limits (length 25..42 m, width 16..25 m). Shown length x width, as a court's size is said.
 */
function CourtSizeControl({ size, onSize }: { size: GridSize; onSize: (size: GridSize) => void }) {
  const { t } = useTranslation();
  return (
    <SizeControl
      size={size}
      presets={FUTSAL_COURT_PRESETS}
      sides={[
        { key: 'h', label: t('training.diagram.gridSizeH', 'Length'), min: FUTSAL_COURT_L_MIN, max: FUTSAL_COURT_L_MAX, clamp: futsalCourtLength },
        { key: 'w', label: t('training.diagram.gridSizeW', 'Width'), min: FUTSAL_COURT_W_MIN, max: FUTSAL_COURT_W_MAX, clamp: futsalCourtWidth },
      ]}
      title={t('training.diagram.courtSizeLabel', 'Court size')}
      order={(g) => [g.h, g.w]}
      note={(g) => (g.w === FUTSAL_COURT_SMALL_HALL.w && g.h === FUTSAL_COURT_SMALL_HALL.h ? t('training.diagram.courtSizeSmallHall', 'small hall') : undefined)}
      testId="diagram-court-size"
      onSize={onSize}
    />
  );
}

export default function DrillDiagramEditor({ value, gameType = 'soccer', onChange, onFullscreenChange, overlay, concept }: DrillDiagramEditorProps) {
  const { t, i18n } = useTranslation();
  const conceptMode = !!concept;
  const conceptRef = useRef(concept);
  useLayoutEffect(() => {
    conceptRef.current = concept;
  });
  const [state, dispatch] = useReducer(diagramEditorReducer, value, (v) => ({ ...initialEditorState(v, gameType, { concept: conceptMode }), snapMode: readSnapMode() }));
  const { diagram, doc, frame, tool, selected, arrowStart, full, past, multi, snapMode } = state;
  // The drawing's own sport (owner r18): its court, its areas, its Ruutu sizes and its magnets.
  const court = courtOf(doc);
  // The drill's "Laji" changed: the drawing moves to that court (one step, its undo history let go).
  useEffect(() => {
    if (courtOf(state.doc) !== gameType) dispatch({ type: 'court', court: gameType });
    // Only a change of the drill's sport moves the drawing, never an edit of the drawing itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameType]);
  // "Kiinnitys" is the coach's choice on this device (like the other training views' choices).
  const setSnapMode = (mode: SnapMode) => {
    dispatch({ type: 'snapMode', mode });
    writeSnapMode(mode);
  };
  /** What a turn / mirror would take along (the selected players' arrows, the ball at their feet): lightly marked. */
  const linked = useMemo(() => {
    if (selected.length === 0) return NO_REFS;
    const { whole, ends } = selectionCompanions(diagram, selected);
    return [...whole, ...ends.map((index): DiagramItemRef => ({ list: 'arrows', index }))];
  }, [diagram, selected]);
  const frames = frameCount(doc);
  const [sheet, setSheet] = useState<'formations' | 'colors' | null>(null);
  /**
   * The open menu ("...", the marks' size, the selection's "…"); `menuFrom`: the button it opens from,
   * where focus goes back to.
   */
  const [menu, setMenu] = useState<'actions' | 'size' | 'item' | null>(null);
  // The drawing video from the "..." menu (r33 T10): plays over the editor, which stays as it was.
  const [drawVideoOpen, setDrawVideoOpen] = useState(false);
  /** The active phase's menu (r9 phase popover), under the bar. */
  const [phaseMenu, setPhaseMenu] = useState(false);
  /** The guide ("Näin piirrät", the "?" on the sheet's edge), opened at its "Draw a drill" section over the editor. */
  const [guideOpen, setGuideOpen] = useState(false);
  const actionsTriggerRef = useRef<HTMLButtonElement>(null);
  const sheetActionsRef = useRef<HTMLButtonElement>(null);
  const sizeTriggerRef = useRef<HTMLButtonElement>(null);
  const itemMoreRef = useRef<HTMLButtonElement>(null);
  const [menuFrom, setMenuFrom] = useState<'bar' | 'sheet' | 'size' | 'item'>('bar');
  const triggerOf = { bar: actionsTriggerRef, sheet: sheetActionsRef, size: sizeTriggerRef, item: itemMoreRef };
  const [preview, setPreview] = useState<BoardPreview | null>(null);

  // Report every change up (an empty board is stored as "no diagram"); not mid-drag.
  const onChangeRef = useRef(onChange);
  useLayoutEffect(() => {
    onChangeRef.current = onChange;
  });
  const first = useRef(true);
  const dragging = state.dragBase !== null;
  /** An area's resize handle is being dragged (owner r13): its handles and its size in metres show. */
  const [resizing, setResizing] = useState(false);
  /**
   * The finger while an arrow's end, bend or route or a gate's width is dragged (owner r14: the
   * length in metres shows beside it, never under it); null when no such drag is on.
   */
  const [shaping, setShaping] = useState<DiagramPoint | null>(null);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (dragging) return;
    // The whole drill goes up (every frame), not only the frame shown.
    // Concept mode reports the drawing always (its steps' words are in it even with an empty board).
    onChangeRef.current(conceptMode || !isDiagramEmpty(doc) ? doc : null);
  }, [doc, dragging, conceptMode]);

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
  // The form's preview: the container's width, never taller than about half the screen - shown
  // the one way every surface shows it (fitBoard: a half pitch turned, goal on the right).
  // r28 O3: as big as the empty "Piirrä harjoite" card or bigger (formPictureFit).
  const inlineFit = formPictureFit(containerW, viewportH, diagram);
  /** The form's preview shows frame 1 (a phased drill says so with a badge). */
  const firstFrame = useMemo(() => diagramAtFrame(doc, 0), [doc]);

  // Full screen (#21): the board fills its slot of the overlay; turning the phone only changes the layout.
  // Concept mode IS the full screen (there is no form behind it).
  const [fullscreen, setFullscreenState] = useState(conceptMode);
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
  /** Back, Escape: concept mode asks its caller (which asks about unsaved changes); a drill's full screen closes. */
  const leaveFullscreen = useCallback(() => {
    if (conceptRef.current) conceptRef.current.onExit();
    else setFullscreen(false);
  }, [setFullscreen]);
  /** Concept mode: a concept's areas do not turn (a concept stores an upright box), so no turn handle on an area. */
  const conceptHandles = (list: DiagramHandle[]): DiagramHandle[] =>
    conceptMode && only?.list === 'zones' ? list.filter((x) => x.kind !== 'rotate') : list;
  // ---- concept mode: the step sheet, the "…" sheet, the check at Valmis ----
  const [conceptSheet, setConceptSheet] = useState<
    | { kind: 'step'; error?: { field: 'title' | 'text'; message: string } }
    | { kind: 'menu' }
    | { kind: 'warning'; problem: ConceptDoneProblem }
    | null
  >(null);
  const [saving, setSaving] = useState(false);
  const docRef = useRef(doc);
  useLayoutEffect(() => {
    docRef.current = doc;
  });
  const showProblem = (problem: ConceptDoneProblem) => {
    if (problem.frame !== undefined) dispatch({ type: 'frame', index: problem.frame });
    if (problem.handled) {
      setConceptSheet(null);
      return;
    }
    if (problem.field && problem.frame !== undefined) setConceptSheet({ kind: 'step', error: { field: problem.field, message: problem.message } });
    else setConceptSheet({ kind: 'warning', problem });
  };
  // Concept mode: the caller's back guard waits while any of the editor's own layers is open.
  const layersOpen = conceptSheet !== null || phaseMenu || sheet !== null || menu !== null || guideOpen || state.multi;
  const onLayersChange = concept?.onLayersChange;
  useEffect(() => {
    onLayersChange?.(layersOpen);
  }, [layersOpen, onLayersChange]);
  const conceptDone = async (force = false) => {
    const mode = conceptRef.current;
    if (!mode || saving) return;
    setSaving(true);
    try {
      const problem = await mode.onDone(docRef.current, { force });
      if (problem) showProblem(problem);
      else setConceptSheet(null);
    } finally {
      setSaving(false);
    }
  };
  // The phone's status bar takes the grass's colour while the editor is open (restored on close).
  useThemeColor(EDITOR_THEME_COLOR, fullscreen);
  const [slotRef, slot] = useElementSize<HTMLDivElement>();
  // #23: the largest board in the room between the top bar and the collapsed sheet, its display
  // turned 90 degrees where the pitch's long side then lies along the screen's (fitBoard). The
  // stored drawing never turns: the finger maps back (boxToBoard), and what is read stays upright
  // (turnDeg: objectDrawnRot / textDrawnRot).
  // Match style (owner r6c 2026-12-11): a solid top bar, the grass band between it and the collapsed
  // sheet; the size never changes with the sheet, a half pitch slides up while it is open (fitEditorPitch).
  const barRef = useRef<HTMLDivElement>(null);
  const [barBottom, setBarBottom] = useState(EDITOR_BAR_PX);
  useLayoutEffect(() => {
    // The bar reaches under the system bar (the safe area): read where it ends in the room.
    const bar = barRef.current;
    const parent = bar?.offsetParent as HTMLElement | null | undefined;
    if (!bar || !parent) return;
    const b = Math.round(bar.getBoundingClientRect().bottom - parent.getBoundingClientRect().top);
    const next = Math.max(EDITOR_BAR_PX, b);
    setBarBottom((prev) => (prev === next ? prev : next));
  }, [fullscreen, slot.w, slot.h]);
  // The full screen's width before its slot is measured: the form preview's old size (kept as it was
  // when r28 O3 made the form's picture larger - the editor's own layout does not change with it).
  const editorFallbackW = fitBoard({ w: containerW > 0 ? containerW : 340, h: Math.max(200, viewportH * 0.45) }, diagram, 340).boxW;
  const placed = planEditorLayout(slot, diagram, barBottom, editorFallbackW);
  /** A passing note (owner r16: the panels have no hint line): a refused turn; it goes after a few seconds. */
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (notice === null) return;
    const timer = window.setTimeout(() => setNotice(null), TRANSFORM_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const fit: BoardFit = fullscreen ? placed.fit : inlineFit;
  const fieldTop = placed.top;
  const { width, height, turned } = fit;
  const turnDeg = turned ? 90 : 0;
  const disc = boardDiscRadius(width, false, diagram.area);

  const only = selected.length === 1 ? selected[0] : null;
  // The waypoint last touched on the selected arrow (it shows an "x"); let go with the selection.
  const onlyKey = only ? `${only.list}:${only.index}` : '';
  const [touchedVia, setTouchedVia] = useState<{ key: string; index: number } | null>(null);
  // Let go of it with the selection (a render-time reset, so a later reselection starts without an "x").
  if (touchedVia && touchedVia.key !== onlyKey) setTouchedVia(null);
  const activeVia = touchedVia && touchedVia.key === onlyKey ? touchedVia.index : null;
  const setActiveVia = (index: number | null) => setTouchedVia(index === null ? null : { key: onlyKey, index });
  /** The part of the board on the screen (board px), between the top bar and the sheet (for the pointer handler; set after each render below). */
  const visibleRef = useRef<BoardRect | undefined>(undefined);
  /** The handles drawn now (a box's side handles are hit-tested from them, owner r13). */
  const drawnHandlesRef = useRef<readonly DiagramHandle[]>([]);
  const newText = t('training.diagram.newText', 'Text');

  // ---- pointer handling (tap, drag, handles, drawn arrows / zones, lasso) ----
  const boardRef = useRef<HTMLDivElement>(null);
  /** The board's box (it never moves or scales; the zoom layer inside it does). */
  const boxRef = useRef<HTMLDivElement>(null);
  /** The fingers on the board (client pixels): two make a pinch. */
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  /** The pinch going on: the view and the fingers' middle (box pixels) and distance when it began. */
  const pinch = useRef<{ view: ZoomView; mid: { x: number; y: number }; dist: number } | null>(null);
  /** After a pinch the last finger does nothing until it lifts too. */
  const pinched = useRef(false);
  /** The last plain tap on a zoomed board (a second one soon after on the same spot fits it). */
  const lastTap = useRef<{ time: number; x: number; y: number } | null>(null);
  const gesture = useRef<Gesture | null>(null);
  /** A press on an item waiting to become a long press (owner r6d: "select several" with that item). */
  const holdTimer = useRef<number | null>(null);
  const stopHold = () => {
    if (holdTimer.current !== null) window.clearTimeout(holdTimer.current);
    holdTimer.current = null;
  };
  useEffect(
    () => () => {
      if (holdTimer.current !== null) window.clearTimeout(holdTimer.current);
    },
    [],
  );
  /** The pen's path so far (diagram units) and the last kept point in pixels. */
  const stroke = useRef<{ points: DiagramPoint[]; lastPx: DiagramPoint } | null>(null);
  /** The last tap on a waypoint (a second one soon after takes it away). */
  const lastViaTap = useRef<{ index: number; time: number } | null>(null);
  /** The finger in the board's own pixels (a turned display maps back, see boxToBoard). */
  /**
   * The guides' landmarks and snap distance for a drag on a board drawn `w` x `h` px (zoom included):
   * GUIDE_SNAP_PX screen pixels whatever the size or zoom, so the pull feels the same everywhere.
   */
  const alignInput = (w: number, h: number): AlignInput => {
    const config = trainingFieldConfig(diagram);
    const marks = pitchLandmarks(diagram.area, w, h, config, areaPartOf(diagram));
    // (Owner r13: an area's edges line up with the pitch's own lines too.)
    const lines = pitchEdgeLines(diagram.area, w, h, config, areaPartOf(diagram));
    return {
      landmarks: { xs: marks.xs.map((x) => (x / w) * PITCH_WIDTH), ys: marks.ys.map((y) => (y / h) * PITCH_LENGTH) },
      edges: { xs: lines.xs.map((x) => (x / w) * PITCH_WIDTH), ys: lines.ys.map((y) => (y / h) * PITCH_LENGTH) },
      tol: [(GUIDE_SNAP_PX / w) * PITCH_WIDTH, (GUIDE_SNAP_PX / h) * PITCH_LENGTH],
      // Equal spacing (owner r14): another item is in the row when its centre is within a disc's radius.
      band: (() => {
        const discPx = disc * itemScaleOf(diagram) * (width > 0 ? w / width : 1);
        return [(discPx / w) * PITCH_WIDTH, (discPx / h) * PITCH_LENGTH] as [number, number];
      })(),
    };
  };

  const local = (e: React.PointerEvent): { px: DiagramPoint; at: DiagramPoint; w: number; h: number } => {
    const rect = boardRef.current?.getBoundingClientRect();
    const p = boxToBoard(e.clientX - (rect?.left ?? 0), e.clientY - (rect?.top ?? 0), rect?.width || fit.boxW, rect?.height || fit.boxH, turned);
    return { px: [p.x, p.y], at: toDiagramPoint(p.x, p.y, p.w, p.h), w: p.w, h: p.h };
  };

  /**
   * The reach of a press on the board (its own pixels `w` x `h`, which grow with the zoom): the
   * drawn disc, the reach of a press on an item and on a line, and of an arrow end onto a player.
   */
  const reachAt = useCallback(
    (w: number) => {
      // The disc is drawn at the unzoomed board's size, then scaled with the zoom layer.
      const discPx = disc * (width > 0 ? w / width : 1);
      if (tool === 'select') {
        const r = Math.max(HIT_RADIUS, discPx + TOOL_HIT_MARGIN);
        return { discPx, item: r, line: r, snap: r };
      }
      const item = discPx + TOOL_HIT_MARGIN;
      return { discPx, item, line: TOOL_LINE_HIT_PX, snap: Math.max(HIT_RADIUS, item + ARROW_SNAP_EXTRA) };
    },
    [disc, width, tool],
  );
  /** The item under a press, whatever tool is on (round 5: an item is selected and moved with any tool). */
  const hitAt = useCallback(
    /** `skipLocked`: a locked item is not there (owner r14: a drag on it, or another tool's tap, goes through it). */
    (at: DiagramPoint, w: number, h: number, skipLocked = false) => {
      const r = reachAt(w);
      // Concept mode, Valitse: a press on an area's free grass takes the area (its edge is often
      // under the players' discs, owner 2026-12-25).
      return hitTest(diagram, at, w, h, r.item, r.discPx, turnDeg, r.line, skipLocked, conceptMode && tool === 'select');
    },
    [diagram, reachAt, turnDeg, conceptMode, tool],
  );
  const snapAt = useCallback(
    (at: DiagramPoint, w: number, h: number) => snapToPlayer(diagram, at, w, h, reachAt(w).snap),
    [diagram, reachAt],
  );

  /**
   * Owner r11 "nuoli pelaajasta": with Syöttö / Kuljetus / Juoksu on, a drag that starts on a
   * player or the ball draws the arrow from it, its start on the item's centre (as an end tapped on
   * a player). Not while "select several" is on (a drag there moves the selection).
   */
  const arrowFromItem = (hit: DiagramItemRef): { tool: ArrowTool; from: DiagramPoint } | undefined => {
    if (!isArrowTool(tool) || multi) return undefined;
    if (hit.list === 'players') {
      const p = diagram.players[hit.index];
      return p ? { tool, from: [p.x, p.y] } : undefined;
    }
    if (hit.list === 'objects') {
      const o = diagram.objects[hit.index];
      return o?.type === 'ball' ? { tool, from: [o.x, o.y] } : undefined;
    }
    return undefined;
  };

  /** Concept mode: this step's read-only areas (the kept marks), for the "can't be edited yet" note. */
  const keptTeachingOf = concept?.teaching;
  const conceptKeptZones = useMemo(() => (keptTeachingOf ? (keptTeachingOf(doc, frame)?.zones ?? []) : []), [keptTeachingOf, doc, frame]);
  const tapAt = useCallback(
    /** `pick`: an item under the tap is selected (the keyboard's Enter places with the tool, as before). */
    (at: DiagramPoint, w: number, h: number, pick = true) => {
      // Lukitse (owner r14): Valitse selects a locked item with a tap; any other tool reaches what is under it.
      const hit = pick || tool === 'select' ? hitAt(at, w, h, tool !== 'select') : null;
      const snapPoint = isArrowTool(tool) ? snapAt(at, w, h) : undefined;
      // Concept mode, Valitse: a tap on an area the editor cannot edit yet (a band, a players' area, a
      // dividing line) says so instead of doing nothing (owner 2026-12-25).
      const kept = !hit && tool === 'select' && conceptKeptZones.length > 0 && keptZoneAt(conceptKeptZones, at, w, h, reachAt(w).line);
      if (kept) setNotice(t('playbook.steps.keptArea', "This area can't be edited yet."));
      dispatch({ type: 'tap', at, hit, snap: snapPoint, text: newText });
    },
    [hitAt, snapAt, tool, newText, conceptKeptZones, reachAt, t],
  );

  /** The two fingers' middle in the box's own pixels, and their distance. */
  const fingerSpread = () => {
    const [a, b] = Array.from(fingers.current.values());
    const rect = boxRef.current?.getBoundingClientRect();
    return {
      mid: { x: (a.x + b.x) / 2 - (rect?.left ?? 0), y: (a.y + b.y) / 2 - (rect?.top ?? 0) },
      dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
    };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    // The first touch on the pitch puts the open sheet down to its row (round 4); the tool stays. It is
    // also a choice for the start card (it was "Tyhjä kenttä").
    setSheetOpen(false);
    setStartCard(false);
    if (fingers.current.size >= 2) {
      // A second finger: a pinch. What the first finger began (a drag, a line, a placing tap) is let go.
      if (!pinch.current && fingers.current.size === 2) {
        stopHold();
        if (gesture.current) {
          gesture.current = null;
          stroke.current = null;
          setPreview(null);
          dispatch({ type: 'dragCancel' });
        }
        const { mid, dist } = fingerSpread();
        pinch.current = { view, mid, dist };
        pinched.current = true;
      }
      try {
        e.currentTarget.setPointerCapture?.(e.pointerId);
      } catch {
        // See below.
      }
      return;
    }
    if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
    pinched.current = false;
    if (previewing) {
      // A touch during the preview only stops it (the board is back on the frame being edited).
      stopPreview();
      return;
    }
    const { px, at, w, h } = local(e);
    let target: Target;
    // A box's side handles (owner r13) are the ones drawn (which edge middles show depends on the
    // box's size on the board, not on the zoom), brought to this press's scale.
    const isSide = (x: DiagramHandle) => x.kind === 'resize' && x.index !== undefined;
    const sides = width > 0 && height > 0 ? drawnHandlesRef.current.filter(isSide).map((x): DiagramHandle => ({ ...x, at: [(x.at[0] * w) / width, (x.at[1] * h) / height] })) : [];
    const others = conceptHandles(handlesFor(diagram, only, w, h, boardDiscRadius(w, false, diagram.area), activeVia, turnDeg, visibleRef.current)).filter((x) => !isSide(x));
    const handle = hitHandle([...others, ...sides], px, HIT_RADIUS);
    // Round 5: a press on an item is the item's whatever tool is on (a tap selects it, a drag moves
    // it); only a press on the grass places or draws with the tool.
    // Lukitse (owner r14): a locked item is never grabbed - the press goes to what is under it (another
    // item, or the tool on the grass); a tap with Valitse or a long press still selects it.
    const anyHit = handle ? null : hitAt(at, w, h);
    const lockedHit = anyHit && isLocked(diagram, anyHit) ? anyHit : null;
    const hit = lockedHit ? hitAt(at, w, h, true) : anyHit;
    // On the line of the one selected arrow: shape its route (a new waypoint follows the finger).
    // (A concept's arrow has no route: concept mode only moves the arrow.)
    const route = hit && only && !multi && !conceptMode && hit.list === 'arrows' && sameRef(hit, only) ? insertVia(diagram.arrows[hit.index], at, diagram) : null;
    if (handle) target = { kind: 'handle', handle: handle.kind, index: handle.index, offset: handle.offset };
    else if (route) target = { kind: 'route', at, index: route.index };
    else if (hit) target = { kind: 'item', hit, arrow: arrowFromItem(hit) };
    else if (tool === 'pen') {
      target = { kind: 'pen' };
      stroke.current = { points: [at], lastPx: px };
    } else if (isArrowTool(tool)) target = { kind: 'arrow', tool, from: snapAt(at, w, h) };
    else if (isZoneTool(tool)) target = { kind: 'zone', tool };
    else target = { kind: 'empty' };
    const g: Gesture = { pointerId: e.pointerId, startPx: px, startAt: at, target, moved: false };
    gesture.current = g;
    stopHold();
    // A locked item under the press (owner r14): held still, it joins "select several" too.
    const holdOn = target.kind === 'item' ? target.hit : lockedHit;
    if (holdOn) {
      // Held still on an item: "select several" with it (a press that moves first is a drag, as before;
      // one that moves after the long press drags the whole selection).
      const hit = holdOn;
      holdTimer.current = window.setTimeout(() => {
        holdTimer.current = null;
        if (gesture.current !== g || g.moved) return;
        g.held = true;
        buzz();
        dispatch({ type: 'multiAdd', hit });
        setSheetOpen(false);
      }, LONG_PRESS_MS);
    }
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Capture is a nicety (the finger may leave the board); without it the drag still works on the board.
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (fingers.current.has(e.pointerId)) fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const p = pinch.current;
    if (p && fingers.current.size >= 2) {
      const { mid, dist } = fingerSpread();
      setView(pinchView(p.view, p.mid, p.dist, mid, dist, { w: fit.boxW, h: fit.boxH }));
      return;
    }
    if (pinched.current) return;
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId) return;
    const { px, at, w, h } = local(e);
    if (!g.moved) {
      if (Math.hypot(px[0] - g.startPx[0], px[1] - g.startPx[1]) < DRAG_THRESHOLD) return;
      g.moved = true;
      stopHold();
      // An arrow tool, a drag from a player or the ball: the arrow starts on it (held still first = move it).
      if (g.target.kind === 'item' && g.target.arrow && !g.held) g.target = { kind: 'arrow', ...g.target.arrow };
      if (g.target.kind === 'item') dispatch({ type: 'dragStart', hit: g.target.hit, align: snapMode === 'guides' ? alignInput(w, h) : undefined });
      else if (g.target.kind === 'handle' && g.target.handle === 'resize') {
        // An area's size (owner r13): its edges snap with the guides; the handles and the size in metres stay up.
        dispatch({ type: 'dragStart', align: snapMode === 'guides' ? alignInput(w, h) : undefined });
        setResizing(true);
      } else if (g.target.kind === 'handle' || g.target.kind === 'route') dispatch({ type: 'dragStart' });
    }
    switch (g.target.kind) {
      case 'item':
        dispatch({ type: 'dragMove', dx: at[0] - g.startAt[0], dy: at[1] - g.startAt[1] });
        break;
      case 'handle':
        // The "x" is not dragged.
        if (g.target.handle !== 'viaRemove') dispatch({ type: 'dragHandle', handle: g.target.handle, at, index: g.target.index, turn: turnDeg, offset: g.target.offset });
        if (g.target.handle !== 'rotate' && g.target.handle !== 'resize' && g.target.handle !== 'viaRemove') setShaping(at);
        break;
      case 'route':
        dispatch({ type: 'dragHandle', handle: 'via', at, insertAt: g.target.at });
        setShaping(at);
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
        setPreview({ kind: 'arrow', arrow: g.target.tool, from: g.target.from, to: snapAt(at, w, h) });
        break;
      case 'zone':
        setPreview({ kind: 'zone', tool: g.target.tool, from: g.startAt, to: at });
        break;
      case 'empty':
        if (tool === 'select') setPreview({ kind: 'lasso', from: g.startAt, to: at });
        break;
    }
  };

  /** A finger lifted or lost: a pinch ends when fewer than two are left; after it nothing happens until all lift. */
  const releaseFinger = (pointerId: number): boolean => {
    fingers.current.delete(pointerId);
    if (pinch.current && fingers.current.size < 2) pinch.current = null;
    if (pinched.current) {
      if (fingers.current.size === 0) pinched.current = false;
      return true;
    }
    return false;
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (releaseFinger(e.pointerId)) return;
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId) return;
    gesture.current = null;
    stopHold();
    const { at, w, h } = local(e);
    setPreview(null);
    setShaping(null);
    const path = stroke.current;
    stroke.current = null;
    // The long press did its job (the item is in the selection): lifting the finger is not a tap.
    if (g.held && !g.moved) return;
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
          const now = e.timeStamp;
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
      // Zoomed: two quick taps on one spot fit the whole picture back (the first tap did its job).
      if (zoomed) {
        const now = e.timeStamp;
        const last = lastTap.current;
        if (last && now - last.time <= DOUBLE_TAP_MS && Math.hypot(e.clientX - last.x, e.clientY - last.y) <= DOUBLE_TAP_PX) {
          lastTap.current = null;
          setView(ZOOM_FIT);
          return;
        }
        lastTap.current = { time: now, x: e.clientX, y: e.clientY };
      }
      tapAt(g.startAt, w, h);
      // A tap on the selected arrow's line put a waypoint there: it is the one to drag or take away.
      if (target.kind === 'route') setActiveVia(target.index);
      return;
    }
    switch (g.target.kind) {
      case 'item':
        dispatch({ type: 'dragEnd' });
        // r38 A24: a moved item is not left selected - the tool row (Syöttö, Kuljetus…) comes straight
        // back. A plain tap still selects; "select several" (a long press, or the mode) keeps its picks.
        if (!g.held && !multi) dispatch({ type: 'deselect' });
        break;
      case 'handle':
        dispatch({ type: 'dragEnd' });
        setResizing(false);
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
        dispatch({ type: 'drawArrow', kind: g.target.tool, from: g.target.from, to: snapAt(at, w, h) });
        break;
      case 'zone':
        dispatch({ type: 'drawZone', tool: g.target.tool, from: g.startAt, to: at });
        break;
      case 'empty':
        if (tool === 'select') dispatch({ type: 'lasso', from: g.startAt, to: at });
        break;
    }
  };

  const onPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (releaseFinger(e.pointerId)) return;
    stopHold();
    if (!gesture.current) return;
    gesture.current = null;
    stroke.current = null;
    setPreview(null);
    setShaping(null);
    dispatch({ type: 'dragCancel' });
    setResizing(false);
  };

  const onBoardKey = (e: React.KeyboardEvent) => {
    // Working on the board from the keyboard is a choice for the start card ("Tyhjä kenttä").
    setStartCard(false);
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      // A second Enter for an arrow ends it a little up the board.
      const y = isArrowTool(tool) && arrowStart ? height * 0.25 : height / 2;
      tapAt(toDiagramPoint(width / 2, y, width, height), width, height, false);
      return;
    }
    if (selected.length === 0) return;
    const step = e.shiftKey ? 5 : 1;
    const k = evenK(diagram);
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
  else if (selected.length > 1) hint = t('training.diagram.hintGroup', '{{n}} selected: drag one to move them all. Tap the empty field to let go.', { n: selected.length });
  else if (only && isLocked(diagram, only))
    hint = t('training.diagram.hintLocked', '{{name}} is locked. To move it, tap the lock in the bottom panel.', { name: itemName(t, diagram, only, conceptMode) });
  else if (only?.list === 'arrows') hint = t('training.diagram.hintRoute', 'Drag the line to add a bend point. Double-tap a point to remove it.');
  else if (only?.list === 'zones' && diagram.zones[only.index]?.kind === 'rect')
    hint = t('training.diagram.hintArea', '{{name}} · drag to move, or a corner or an edge to resize', { name: itemName(t, diagram, only, conceptMode) });
  else if (only) hint = t('training.diagram.hintSelected', '{{name}} · drag to move', { name: itemName(t, diagram, only, conceptMode) });
  else if (tool === 'select' && frame > 0 && !multi) {
    hint = t('training.phases.hintFrame', 'Phase {{n}}: move the players and the ball to where they go.', { n: frame + 1 });
  } else if (tool === 'select') {
    hint = multi
      ? t('training.diagram.hintMulti', 'Tap items to add them to the selection.')
      : t('training.diagram.hintSelect', 'Tap an item to select it, or drag over several.');
  } else if (isArrowTool(tool)) {
    hint = arrowStart
      ? t('training.diagram.hintArrowEnd', 'Tap where the arrow ends.')
      : t('training.diagram.hintArrowStart', 'Drag from a player or the ball, or tap where the arrow starts.');
  } else if (tool === 'pen') {
    hint = t('training.diagram.hintPen', 'Draw with your finger. Pick the colour below.');
  } else if (tool === 'highlight') {
    hint = t('playbook.steps.hintHighlight', 'Press the player you highlight in this step.');
  } else if (isZoneTool(tool)) {
    hint = t('training.diagram.hintZone', 'Tap the field, or drag its size: {{tool}}. Select an area to resize it from its corners and edges.', { tool: toolLabel(t, tool) });
  } else {
    hint = t('training.diagram.hintPlace', 'Tap the field to place: {{tool}}', { tool: toolLabel(t, tool, court, conceptMode) });
  }

  // On the full screen Escape first lets go of the selection (its sheet), then closes.
  useEscapeToClose(fullscreen && selected.length > 0 && !multi && sheet === null && menu === null, () => dispatch({ type: 'deselect' }));

  // ---- round 4 (design A): the magnet sheet, the start card, the zoom ----
  const empty = isDiagramEmpty(diagram);
  /**
   * The magnet sheet (owner r6d): collapsed it shows the whole rows that fit under the pitch
   * (planEditorLayout); open, every row (and the pen's colours) slides OVER the pitch - the pitch
   * never moves. When every row fits collapsed there is no open state (and no grip), except for
   * the pen, whose colours only the open sheet has. The first touch on the pitch, or picking a
   * tool in the open sheet, collapses it.
   */
  const [sheetOpenWanted, setSheetOpen] = useState(false);
  const canOpen = placed.rows < SHEET_ROWS.length || tool === 'pen';
  const sheetOpen = sheetOpenWanted && canOpen;
  /** "Mihin harjoite piirretään?": once, when an empty board opens. */
  const [startCard, setStartCard] = useState(false);
  const closeStartCard = () => setStartCard(false);
  /** The form's empty card (owner r27): its "Avautuu koko näytölle" line describes the button. */
  const entryId = useId();
  useEscapeToClose(fullscreen && startCard && sheet === null && menu === null, closeStartCard);
  // The sheet follows a finger dragged on it and snaps open / to its row (a tap on the grip toggles it).
  const reducedMotion = usePrefersReducedMotion();
  const sheetDrag = useSheetDrag(sheetOpen, setSheetOpen, reducedMotion, placed.sheetH);
  /** A tool picked in the open sheet whose button in the collapsed row takes the keyboard focus. */
  const refocusTool = useRef<DiagramTool | null>(null);
  const pickTool = (k: DiagramTool) => {
    dispatch({ type: 'tool', tool: k });
    setStartCard(false);
    // Drawing mode: a magnet or a tool picked in the open sheet puts it down to its row, back to the
    // large pitch. The pen stays open: its colours are in the open sheet (the first touch on the pitch
    // puts it down). The "..." / size chips and a sideways scroll in a row never collapse it.
    if (k === 'pen') {
      // The pen's colours are in the open sheet: it opens to show them.
      setSheetOpen(true);
    } else if (sheetOpen) {
      // A keyboard pick keeps the focus: the same tool's button in the collapsed sheet takes it (a finger's tap has no ring).
      if (keyboardFocusIn('diagram-sheet')) refocusTool.current = k;
      setSheetOpen(false);
    }
  };
  /**
   * "Select several" (owner r6d): a long press on Valitse turns it on or off (a long press on an item
   * on the pitch turns it on with that item). While it is on, a tap on Valitse turns it off; otherwise
   * a tap picks Valitse as before.
   */
  const toggleMulti = (on: boolean) => {
    dispatch({ type: 'multi', on });
    setStartCard(false);
    if (on && sheetOpen) setSheetOpen(false);
  };
  const onSelectTile = () => {
    if (multi) toggleMulti(false);
    else pickTool('select');
  };
  const selectPress = useLongPress(() => toggleMulti(!multi));
  // The phone's back and Escape end "select several" first (the selection stays), then let go of it.
  useHardwareBackSubLevel(fullscreen && multi, () => dispatch({ type: 'multi', on: false }));
  useEscapeToClose(fullscreen && multi && sheet === null && menu === null, () => dispatch({ type: 'multi', on: false }));
  // The bar (owner r6d): the phase capsule shows its numbers while they fit, else dots; Valmis turns round last.
  const capRoomRef = useRef<HTMLDivElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const barMode = useCapsuleMode(fullscreen, capRoomRef, doneRef, measureRef, `${frames}:${playback.reduced}`);
  useLayoutEffect(() => {
    const k = refocusTool.current;
    if (sheetOpen || k === null) return;
    refocusTool.current = null;
    document.querySelector<HTMLElement>(`#diagram-sheet [data-testid="diagram-tool-${k}"]`)?.focus();
  }, [sheetOpen]);

  // The zoom (two fingers): back to the whole picture whenever the area or the pitch's size changes.
  const [view, setView] = useState<ZoomView>(ZOOM_FIT);
  const fitKey = `${diagram.area}:${fit.boxW}x${fit.boxH}`;
  const [viewKey, setViewKey] = useState(fitKey);
  if (viewKey !== fitKey) {
    setViewKey(fitKey);
    setView(ZOOM_FIT);
  }
  const zoomed = isZoomed(view);

  // The sheet's height (whichever state it is in): a selected item is kept clear of it.
  const [sheetRef, sheetSize] = useElementSize<HTMLDivElement>();
  const showSelection = selected.length > 0 && !dragging && !previewing;
  const measured = slot.w > 0 && slot.h > 0;
  // While dragged, the part of the sheet that shows (the open sheet pushed down by the drag).
  const sheetTop = measured ? slot.h - Math.max(placed.sheetH, (sheetSize.h || placed.sheetH) - (sheetDrag.offset ?? 0)) : 0;
  const openStill = sheetOpen && !showSelection && sheetDrag.offset === null;
  const { noteOpenHeight } = sheetDrag;
  useEffect(() => {
    if (openStill) noteOpenHeight(sheetSize.h);
  }, [openStill, sheetSize.h, noteOpenHeight]);
  const fieldLeft = placed.left;
  // The selection and its handles keep LIFT_GAP_PX clear of the selection panel (owner r15): where
  // they reach on the screen (px from the room's top) with the board where it is now (not slid up).
  const liftHandles = useMemo(
    () => (showSelection ? handlesFor(diagram, only, width, height, disc, activeVia, turnDeg).filter((h) => h.kind !== 'rotate') : []),
    [showSelection, diagram, only, width, height, disc, activeVia, turnDeg],
  );
  let selReach: { top: number; bottom: number } | null = null;
  if (showSelection && measured && width > 0 && height > 0) {
    const ys: number[] = [];
    const reach = (bx: number, by: number, pad: number) => {
      const y = fieldTop + view.y + view.s * boardToBox(bx, by, width, height, turned).y;
      ys.push(y - pad * view.s, y + pad * view.s);
    };
    const px = ([x, y]: DiagramPoint): [number, number] => [(x / PITCH_WIDTH) * width, (y / PITCH_LENGTH) * height];
    const markPad = (scale: number) => disc * itemScaleOf(diagram) * scale + 8;
    for (const r of selected) {
      if (r.list === 'players' || r.list === 'objects' || r.list === 'texts') {
        const item = r.list === 'players' ? diagram.players[r.index] : r.list === 'objects' ? diagram.objects[r.index] : diagram.texts[r.index];
        if (!item) continue;
        // A goal's net reaches out further than a disc.
        const goal = r.list === 'objects' && isGoalObject(diagram.objects[r.index].type);
        reach(...px([item.x, item.y]), markPad(ownScale(item)) * (goal ? 1.6 : 1));
      } else if (r.list === 'zones') {
        const z = diagram.zones[r.index];
        const b = z ? zoneBounds(z, diagram) : null;
        if (b) for (const p of [[b.x0, b.y0], [b.x1, b.y0], [b.x0, b.y1], [b.x1, b.y1]] as DiagramPoint[]) reach(...px(p), 6);
        else if (z && z.kind === 'line') for (const p of [[z.x, z.y], [z.x2, z.y2]] as DiagramPoint[]) reach(...px(p), 8);
      } else if (r.list === 'arrows') {
        const a = diagram.arrows[r.index];
        if (a) for (const p of routePoints(a)) reach(...px(p), 8);
      } else {
        const d = (diagram.drawings ?? [])[r.index];
        if (d) for (const p of d.points) reach(...px(p), 6);
      }
    }
    // The handles (a box's corners and sides, an arrow's ends and bends): their discs too. Not the turn
    // handle: handlesFor already keeps it on the part of the board in view.
    for (const h of liftHandles) reach(h.at[0], h.at[1], 14);
    if (ys.length) selReach = { top: Math.min(...ys), bottom: Math.max(...ys) };
  }
  const wantLift = selReach && sheetSize.h > 0 ? selectionLift(selReach, barBottom, sheetTop) : 0;
  /**
   * The board's slide (owner r15). Worked out again whenever the selection, its handles or the panel
   * change; kept still while something is dragged. Once the coach pinches or pans with the board slid
   * up, it is theirs: it stays where it is (held) for this selection, and after the selection closes
   * while they are still zoomed in (so what they zoomed to never jumps); back to fit, or with nothing
   * held, it glides back down.
   */
  const selKey = showSelection ? selected.map((r) => `${r.list}:${r.index}`).join(',') : '';
  const [slide, setSlide] = useState<{ lift: number; held: boolean; key: string; view: ZoomView }>({ lift: 0, held: false, key: '', view: ZOOM_FIT });
  let nextSlide = slide;
  if (!dragging) {
    if (showSelection) {
      if (nextSlide.key !== selKey) nextSlide = { lift: wantLift, held: false, key: selKey, view };
      else if (nextSlide.view !== view) nextSlide = { ...nextSlide, view, held: nextSlide.held || nextSlide.lift > 0 };
      if (!nextSlide.held && nextSlide.lift !== wantLift) nextSlide = { ...nextSlide, lift: wantLift };
    } else if (!(nextSlide.held && zoomed) && (nextSlide.lift !== 0 || nextSlide.key !== '' || nextSlide.held)) {
      nextSlide = { lift: 0, held: false, key: '', view };
    }
  }
  if (nextSlide !== slide) setSlide(nextSlide);
  const lift = nextSlide.lift;
  /** How far the field is moved up (px): only for a selection (owner r6d: the open sheet lies over it). */
  const shift = lift;
  // The part of the board on the screen (board px): below the top bar, above the sheet, through the zoom.
  // A turn handle is kept inside it (owner 2026-12-13: never under the sheet or the bar).
  let visible: BoardRect | undefined;
  if (fullscreen && measured) {
    const boxTop = fieldTop - shift;
    const toBoard = (X: number, Y: number) => {
      const bx = (X - fieldLeft - view.x) / view.s;
      const by = (Y - boxTop - view.y) / view.s;
      return boxToBoard(bx, by, fit.boxW, fit.boxH, turned);
    };
    const a = toBoard(0, barBottom);
    const b = toBoard(slot.w, sheetTop);
    visible = { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
  }
  useLayoutEffect(() => {
    visibleRef.current = visible;
  });
  const visibleKey = visible ? `${Math.round(visible.x0)},${Math.round(visible.y0)},${Math.round(visible.x1)},${Math.round(visible.y1)}` : '';
  // Handles hide while something is dragged (the finger is on one).
  // (The visible part by its rounded key, so a sub-pixel change does not recompute.)
  const handles = useMemo(() => {
    if (dragging && !resizing) return [];
    const [x0, y0, x1, y1] = visibleKey ? visibleKey.split(',').map(Number) : [];
    return conceptHandles(handlesFor(diagram, only, width, height, disc, activeVia, turnDeg, visibleKey ? { x0, y0, x1, y1 } : undefined));
    // conceptHandles depends on conceptMode only (fixed for the editor's life).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diagram, only, width, height, disc, dragging, resizing, activeVia, turnDeg, visibleKey]);
  useLayoutEffect(() => {
    drawnHandlesRef.current = handles;
  });

  // The area's size while it is resized (owner r13): from the real pitch's metres, gone on lift.
  const sizedZone = resizing && dragging && only?.list === 'zones' ? diagram.zones[only.index] : undefined;
  let zoneLabel: { index?: number; at?: DiagramPoint; text: string } | null = null;
  if (sizedZone && sizedZone.kind !== 'line' && only && width > 0 && height > 0) {
    const [mx, my] = metresPerPx(diagram, width, height);
    const rad = ((sizedZone.rot ?? 0) * Math.PI) / 180;
    const c = Math.cos(rad);
    const sn = Math.sin(rad);
    // Each side's length on the screen (px) through the metres across and along.
    const lx = (sizedZone.w * width) / PITCH_WIDTH;
    const ly = (sizedZone.h * height) / PITCH_LENGTH;
    const wm = roundMetres(lx * Math.hypot(c * mx, sn * my));
    const hm = roundMetres(ly * Math.hypot(sn * mx, c * my));
    const fmt = (n: number) => n.toLocaleString(i18n?.language, { maximumFractionDigits: 1 });
    zoneLabel = { index: only.index, text: t('training.diagram.areaSize', '{{w}} × {{h}} m', { w: fmt(wm), h: fmt(hm) }) };
  }
  // A new area drawn by dragging (owner r14): its box's size in the same metres, at its middle.
  if (!previewing && preview?.kind === 'zone' && preview.tool !== 'zone_line' && width > 0 && height > 0) {
    const [mx, my] = metresPerPx(diagram, width, height);
    const [x1, y1] = [(preview.from[0] / PITCH_WIDTH) * width, (preview.from[1] / PITCH_LENGTH) * height];
    const [x2, y2] = [(preview.to[0] / PITCH_WIDTH) * width, (preview.to[1] / PITCH_LENGTH) * height];
    if (Math.abs(x2 - x1) > 4 && Math.abs(y2 - y1) > 4) {
      const fmt = (n: number) => n.toLocaleString(i18n?.language, { maximumFractionDigits: 1 });
      const text = t('training.diagram.areaSize', '{{w}} × {{h}} m', { w: fmt(roundMetres(Math.abs(x2 - x1) * mx)), h: fmt(roundMetres(Math.abs(y2 - y1) * my)) });
      zoneLabel = { at: [(x1 + x2) / 2, (y1 + y2) / 2], text };
    }
  }

  // A length in metres while the finger is down (owner r14): an arrow drawn or shaped (along its
  // curve or route), a gate stretched - the area labels' metres (metresPerPx). Beside the middle of
  // the path, on the side away from the finger, upright; gone when the finger lifts.
  let measure: { at: DiagramPoint; text: string } | null = null;
  if (!previewing && width > 0 && height > 0) {
    const bpx = (p: DiagramPoint): DiagramPoint => [(p[0] / PITCH_WIDTH) * width, (p[1] / PITCH_LENGTH) * height];
    let poly: DiagramPoint[] | null = null;
    let finger: DiagramPoint | null = null;
    if (preview?.kind === 'arrow') {
      poly = arrowPolyline({ kind: preview.arrow, from: preview.from, to: preview.to }, bpx);
      finger = bpx(preview.to);
    } else if (preview?.kind === 'zone' && preview.tool === 'zone_line') {
      // A new line drawn by dragging (owner r14): its length.
      poly = [bpx(preview.from), bpx(preview.to)];
      finger = bpx(preview.to);
    } else if (shaping && dragging && only?.list === 'arrows' && diagram.arrows[only.index]) {
      poly = arrowPolyline(diagram.arrows[only.index], bpx);
      finger = bpx(shaping);
    } else if (shaping && dragging && only?.list === 'objects' && !!diagram.objects[only.index] && isStretchObject(diagram.objects[only.index].type)) {
      // A gate's width or a bench's length (owner r18) while it is stretched.
      const o = diagram.objects[only.index];
      const half = stretchHalfPx(o, disc * itemScaleOf(diagram) * ownScale(o), width / PITCH_WIDTH, diagram);
      const rad = ((o.rot ?? 0) * Math.PI) / 180;
      const c = bpx([o.x, o.y]);
      poly = [
        [c[0] - Math.cos(rad) * half, c[1] - Math.sin(rad) * half],
        [c[0] + Math.cos(rad) * half, c[1] + Math.sin(rad) * half],
      ];
      finger = bpx(shaping);
    }
    if (poly && finger && poly.length >= 2) {
      const total = polylineLength(poly);
      const metres = pathMetres(poly, metresPerPx(diagram, width, height));
      if (total > 4 && metres > 0) {
        const { p: mid, dir } = pointAlong(poly, total / 2);
        const fingerGap = MEASURE_FINGER_GAP_PX / Math.max(1, view.s);
        const off = MEASURE_OFFSET_PX / Math.max(1, view.s);
        const sides: DiagramPoint[] = [
          [mid[0] - dir[1] * off, mid[1] + dir[0] * off],
          [mid[0] + dir[1] * off, mid[1] - dir[0] * off],
        ];
        const away = (p: DiagramPoint) => Math.hypot(p[0] - finger![0], p[1] - finger![1]);
        let at = away(sides[0]) >= away(sides[1]) ? sides[0] : sides[1];
        // The finger on the middle (a bend dragged): further along the path, away from it.
        if (away(at) < fingerGap) {
          const s = (at[0] - finger[0]) * dir[0] + (at[1] - finger[1]) * dir[1] >= 0 ? 1 : -1;
          at = [at[0] + dir[0] * s * fingerGap, at[1] + dir[1] * s * fingerGap];
        }
        at = [Math.min(width - 24, Math.max(24, at[0])), Math.min(height - 14, Math.max(14, at[1]))];
        const fmt = (n: number) => n.toLocaleString(i18n?.language, { maximumFractionDigits: 1 });
        measure = { at, text: t('training.diagram.lengthM', '{{n}} m', { n: fmt(roundMetres(metres)) }) };
      }
    }
  }

  // Screen readers hear every hint from the live region; while zoomed (nothing selected) how to get back.
  const liveHint = zoomed && selected.length === 0 ? t('training.diagram.hintZoom', 'Two fingers: zoom and move · double-tap fits') : hint;

  const areaName = (a: DrillDiagramArea) => t(`training.diagram.areaName.${a}`, AREA_FALLBACK[a]);
  /** The short name under an area's pictogram in the "..." menu (Koko, not Koko kenttä). */
  const areaShort = (a: DrillDiagramArea) => (a === 'full' ? t('training.diagram.areaShort.full', 'Full') : areaName(a));
  const areaChoices = areasFor(court);
  const menuItem = MENU_ROW;
  /** The drawing video in the app's language (src/config/featureVideos.ts). */
  const drawVideo = featureVideo('drawDrill', i18n?.language);
  const closeMenu = () => setMenu(null);
  const openMenu = (which: 'actions' | 'size' | 'item', from: 'bar' | 'sheet' | 'size' | 'item') => {
    if (conceptMode && which === 'actions') {
      // Concept mode: "…" is a sheet of its own (the concept's name and phase, the question, Toista alusta, Hylkää muutokset).
      setMenu(null);
      setConceptSheet({ kind: 'menu' });
      return;
    }
    const same = menu === which && menuFrom === from;
    setMenuFrom(from);
    setMenu(same ? null : which);
  };
  const openFormations = () => {
    closeMenu();
    setSheet('formations');
  };

  // Concept mode (owner 2026-12-25): the previous step's arrows faintly under this step's, so the coach
  // sees where everyone came from. Editing only (not while playing); "…" turns them off.
  const [showGhosts, setShowGhosts] = useState(true);
  const ghostArrows = useMemo(
    () => (conceptMode && showGhosts && !previewing && frame > 0 ? diagramAtFrame(doc, frame - 1).arrows : undefined),
    [conceptMode, showGhosts, previewing, frame, doc],
  );
  const teachingOf = concept?.teaching;
  const conceptTeaching = useMemo(() => {
    if (!teachingOf) return undefined;
    const shown = teachingOf(doc, previewing ? playback.frame : frame);
    return shown && previewing ? { ...shown, marksOpacity: playback.arrowOpacity } : shown;
  }, [teachingOf, doc, frame, previewing, playback.frame, playback.arrowOpacity]);
  // The board: its box stays put; the zoom layer over it moves and scales (pinch), the finger maps back through it.
  const pitch = (
    <div ref={boxRef} className="relative flex-shrink-0" style={{ width: fit.boxW, height: fit.boxH }} data-testid="drill-diagram-box" data-turned={turned ? 'true' : undefined}>
      <div
        style={zoomed ? { transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})`, transformOrigin: '0 0' } : undefined}
        data-testid="diagram-zoom-layer"
        data-zoom={view.s.toFixed(2)}
      >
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
           
            selected={previewing ? undefined : selected}
            linked={previewing ? undefined : linked}
            arrowStart={previewing ? null : arrowStart}
            handles={previewing ? undefined : handles}
            preview={previewing ? null : preview}
            grid={snapMode === 'grid' && !previewing}
            guides={previewing ? null : state.guides}
            zoneLabel={previewing ? null : zoneLabel}
            measure={measure}
            lockBadges={!previewing}
            ariaLabel={summary}
            turn={turnDeg}
            arrowOpacity={previewing ? playback.arrowOpacity : 1}
            overlay={overlay}
            // The grass band under it paints the grass, lines and nets; zoomed, the board draws its own lines.
            grass={zoomed ? 'lines' : 'none'}
            // A goal on a line reaches out of the pitch into the grass round it (never cut).
            spill
            // Concept mode: the marks the editor cannot edit yet, read-only at this frame's places.
            teaching={conceptTeaching}
            ghostArrows={ghostArrows}
          />
        </div>
      </div>
      <p id="drill-diagram-hint" aria-live="polite" className="sr-only" data-testid="drill-diagram-hint">
        {liveHint}
      </p>
    </div>
  );

  const undoLabel = t('training.diagram.undo', 'Undo');
  const scale = itemScaleOf(diagram);
  const menuUp = menuFrom !== 'bar';
  // The selection's "…" (owner r15): Tuo eteen / Vie taakse, which are seldom needed.
  const canFront = canReorder(diagram, selected, 'front');
  const canBack = canReorder(diagram, selected, 'back');
  const menus = (
    <>
      {menu === 'size' && (
        // "Koko ja viivat" (owner-approved r10, 2026-12-13): the marks' size and the pitch's lines, one popover.
        <BarMenu
          label={t('training.diagram.lookChip', 'Size and lines')}
          onClose={closeMenu}
          triggerRef={triggerOf[menuFrom]}
          align={menuFrom === 'size' ? 'start' : 'end'}
          up={menuUp}
          testId="diagram-size"
          width={LOOK_POPOVER_W}
        >
          <p className={MENU_TITLE} id="diagram-size-label">
            {t('training.diagram.size', 'Size of marks')}
          </p>
          <div role="group" aria-labelledby="diagram-size-label" className="flex gap-1 pb-1.5 pt-0.5">
            {DIAGRAM_SIZE_STEPS.map((value, i) => {
              const on = scale === value;
              const dot = [1.6, 2.4, 3.3, 4.4][i] ?? 3.3;
              return (
                <button
                  key={value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={on}
                  onClick={() => dispatch({ type: 'itemScale', value })}
                  className={`flex h-[54px] min-w-0 flex-1 flex-col items-center justify-center gap-[5px] rounded-[12px] text-[11.5px] font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-action ${
                    on ? 'bg-white/[0.08] text-action ring-2 ring-inset ring-action' : 'text-ink-2 hover:bg-white/[0.05]'
                  }`}
                  data-testid={`diagram-size-${value}`}
                >
                  <svg width={dot * 2 + 2} height={dot * 2 + 2} aria-hidden="true">
                    <circle cx={dot + 1} cy={dot + 1} r={dot} fill={on ? 'currentColor' : '#e2e8f0'} />
                  </svg>
                  <span className="max-w-full truncate">{sizeName(t, value)}</span>
                </button>
              );
            })}
          </div>
          <div className="mx-2 my-1 h-px bg-white/10" role="separator" />
          <p className={MENU_TITLE} id="diagram-lines-label">
            {t('training.diagram.linesLabel', 'Pitch lines')}
          </p>
          <div role="group" aria-labelledby="diagram-lines-label" className="flex gap-1.5 pb-1 pt-0.5" data-testid="diagram-lines-choices">
            {PITCH_LINES_STYLES.map((k) => {
              const on = linesOf(diagram) === k;
              const off = !hasPitchLines(diagram.area);
              return (
                <button
                  key={k}
                  type="button"
                  role="menuitemradio"
                  aria-checked={on}
                  aria-disabled={off || undefined}
                  onClick={() => {
                    if (!off) dispatch({ type: 'lines', value: k });
                  }}
                  className={`flex min-w-0 flex-1 flex-col items-center gap-1.5 rounded-[12px] py-2 text-[12.5px] font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-action ${
                    on ? 'bg-white/[0.08] text-action ring-2 ring-inset ring-action' : 'bg-white/[0.03] text-ink-2'
                  } ${off ? 'opacity-40' : ''}`}
                  data-testid={`diagram-lines-${k}`}
                >
                  <LinesPreview area={off ? 'grid' : court === 'futsal' ? 'half' : 'quarter'} lines={k} court={court} />
                  <span className="max-w-full truncate">{linesName(t, k)}</span>
                </button>
              );
            })}
          </div>
          <p className="px-2 pb-2 pt-1 text-[12.5px] leading-[1.35] text-ink-3" data-testid="diagram-lines-note">
            {hasPitchLines(diagram.area)
              ? t('training.diagram.linesNote', 'Applies to the whole drill, the share picture and the PDF too.')
              : t('training.diagram.linesGridNote', 'The grid square only has an edge line, so its lines cannot be changed. The choice comes back when you switch the area to a pitch.')}
          </p>
        </BarMenu>
      )}
      {menu === 'actions' && (
        <BarMenu label={t('training.diagram.actions', 'More actions')} onClose={closeMenu} triggerRef={triggerOf[menuFrom]} align="end" up={menuUp} testId="diagram-actions-menu" width={ACTIONS_MENU_W}>
          {/* The field (owner-approved r9 menu, 2026-12-13): one row of four pictograms, the chosen one ringed amber. */}
          <p className={MENU_TITLE} id="diagram-area-label">
            {t('training.diagram.areaField', 'Pitch')}
          </p>
          <div role="group" aria-labelledby="diagram-area-label" className="flex gap-1 pb-1.5 pt-1" data-testid="diagram-area-choices">
            {areaChoices.map((a) => {
              const on = diagram.area === a;
              return (
                <button
                  key={a}
                  type="button"
                  role="menuitemradio"
                  aria-checked={on}
                  aria-label={areaName(a)}
                  onClick={() => {
                    dispatch({ type: 'area', area: a });
                    closeMenu();
                  }}
                  className={`flex min-w-0 flex-1 flex-col items-center gap-1 rounded-[12px] pb-[7px] pt-2 text-[11px] font-semibold tracking-[-0.01em] focus:outline-none focus-visible:ring-2 focus-visible:ring-action ${
                    on ? 'bg-white/[0.08] text-action ring-2 ring-inset ring-action' : 'text-ink-2 hover:bg-white/[0.06]'
                  }`}
                  data-testid={`diagram-area-${a}`}
                >
                  <AreaPictogram area={a} court={court} className="h-10 w-10 flex-shrink-0" />
                  <AreaLabel text={areaShort(a)} />
                </button>
              );
            })}
          </div>
          {diagram.area === 'grid' && <GridSizeControl size={gridSizeOf(diagram)} court={court} onSize={(size) => dispatch({ type: 'gridSize', size })} />}
          {court === 'futsal' && diagram.area !== 'grid' && (
            <CourtSizeControl size={courtSizeOf(diagram)} onSize={(size) => dispatch({ type: 'courtSize', size })} />
          )}
          {areaPartCount(diagram.area) > 0 && (
            <AreaPartPicker
              area={diagram.area}
              part={areaPartOf(diagram) ?? 0}
              menu
              onPick={(part) => {
                dispatch({ type: 'areaPart', part });
                closeMenu();
              }}
            />
          )}
          {/* "Kiinnitys" (owner 2026-12-13): guides (default) · grid · off, one row. The label is never cut
              (r18: "Kiinn…" at 360 px): it keeps its whole word and the choice wraps under it when both do not fit. */}
          <div className="flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1 px-2 py-0.5" data-testid="diagram-snap">
            <span className="flex-1 whitespace-nowrap text-[15px] font-semibold text-ink" id="diagram-snap-label">
              {t('training.diagram.snapLabel', 'Snap')}
            </span>
            <div role="group" aria-labelledby="diagram-snap-label" className="ml-auto flex h-11 flex-shrink-0 rounded-full bg-black/30">
              {SNAP_MODES.map((m) => (
                <button
                  key={m}
                  type="button"
                  role="menuitemradio"
                  aria-checked={snapMode === m}
                  onClick={() => {
                    setSnapMode(m);
                    closeMenu();
                  }}
                  className={`h-11 rounded-full border-[3px] border-transparent bg-clip-padding px-[9px] text-[13.5px] font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-action ${
                    snapMode === m ? 'bg-action text-on-action' : 'text-ink-3 hover:text-ink'
                  }`}
                  data-testid={`diagram-snap-${m}`}
                >
                  {m === 'guides' ? t('training.diagram.snapGuides', 'Guides') : m === 'grid' ? t('training.diagram.snapGrid', 'Grid') : t('training.diagram.snapOff', 'Off')}
                </button>
              ))}
            </div>
          </div>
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
            <span className={MENU_ICON} aria-hidden="true">
              <HiOutlineSwatch className="h-[22px] w-[22px]" />
            </span>
            <span className="flex-1">{t('training.diagram.teamColors', 'Team colours')}</span>
          </button>
          <span className="mx-2 my-1.5 h-px bg-white/[0.07]" aria-hidden="true" />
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
            <span className={MENU_ICON} aria-hidden="true">
              <HiOutlineCursorArrowRays className="h-[22px] w-[22px]" />
            </span>
            <span className="flex flex-1 flex-col">
              <span>{t('training.diagram.multi', 'Select several')}</span>
              <span className="text-[12.5px] font-medium leading-snug text-ink-3">{t('training.diagram.multiSub', 'or long-press a mark')}</span>
            </span>
            <MenuSwitch on={multi} />
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              closeMenu();
              setGuideOpen(true);
            }}
            className={menuItem}
            data-testid="diagram-guide-open"
          >
            <span className={MENU_ICON} aria-hidden="true">
              <HiOutlineQuestionMarkCircle className="h-[22px] w-[22px]" />
            </span>
            <span className="flex-1">{t('training.diagram.howToDraw', 'How to draw')}</span>
          </button>
          {/* r28 O2 (owner option C): the drawing video, right under the guide; it plays in the app (r33 T10). */}
          <a
            href={drawVideo.url}
            role="menuitem"
            onClick={(e) => {
              e.preventDefault();
              closeMenu();
              setDrawVideoOpen(true);
            }}
            className={menuItem}
            data-testid="diagram-video-open"
          >
            <span className={MENU_ICON} aria-hidden="true">
              <HiOutlinePlayCircle className="h-[22px] w-[22px]" />
            </span>
            <span className="flex flex-1 flex-col">
              <span>{t('training.video.watch', 'Watch the video')}</span>
              <span className="text-[12.5px] font-medium leading-snug text-ink-3">
                {t('training.video.drawMenuSub', 'Draw a drill · {{length}}', { length: drawVideo.length })}
              </span>
            </span>
          </a>
          <span className="mx-2 my-1.5 h-px bg-white/[0.07]" aria-hidden="true" />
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
            <span className={`${MENU_ICON} text-loss!`} aria-hidden="true">
              <HiOutlineTrash className="h-[22px] w-[22px]" />
            </span>
            <span className="flex-1">{t('training.diagram.clear', 'Clear')}</span>
          </button>
        </BarMenu>
      )}
      {menu === 'item' && showSelection && (
        // The selection's "…" (owner r15): the draw order, seldom needed, out of the panel's rows.
        <BarMenu label={t('training.diagram.itemMore', 'More for the selection')} onClose={closeMenu} triggerRef={itemMoreRef} align="end" up testId="diagram-item-menu" width={ITEM_MENU_W}>
          <p className={MENU_TITLE} id="diagram-order-label">
            {t('training.diagram.orderGroup', 'Draw order')}
          </p>
          <button
            type="button"
            role="menuitem"
            disabled={!canFront}
            onClick={() => {
              dispatch({ type: 'order', how: 'front' });
              closeMenu();
            }}
            className={menuItem}
            data-testid="diagram-order-front"
          >
            <span className={MENU_ICON} aria-hidden="true">
              <HiOutlineBarsArrowUp className="h-[22px] w-[22px]" />
            </span>
            <span className="flex-1">{t('training.diagram.orderFront', 'Bring to front')}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={!canBack}
            onClick={() => {
              dispatch({ type: 'order', how: 'back' });
              closeMenu();
            }}
            className={menuItem}
            data-testid="diagram-order-back"
          >
            <span className={MENU_ICON} aria-hidden="true">
              <HiOutlineBarsArrowDown className="h-[22px] w-[22px]" />
            </span>
            <span className="flex-1">{t('training.diagram.orderBack', 'Send to back')}</span>
          </button>
          {!canFront && !canBack && (
            <p className="px-2 pb-2 pt-1 text-[13px] leading-[1.4] text-ink-3" data-testid="diagram-order-none">
              {t('training.diagram.orderNone', 'No other marks on the same layer.')}
            </p>
          )}
        </BarMenu>
      )}
    </>
  );

  const sheets = (
    <>
      {sheet === 'colors' && (
        <Sheet title={t('training.diagram.teamColors', 'Team colours')} onClose={() => setSheet(null)} testId="diagram-team-colors">
          <div className="flex flex-col gap-3">
            {(['A', 'B'] as const).map((side) => (
              <div key={side} className="flex flex-col gap-1">
                <span className="text-[13px] font-semibold uppercase tracking-[0.08em] text-ink-3">{toolLabel(t, side === 'A' ? 'playerA' : 'playerB', undefined, conceptMode)}</span>
                <ColorSwatches
                  t={t}
                  value={diagram.teams?.[side] ?? (side === 'A' ? 'white' : 'blue')}
                  onPick={(color) => dispatch({ type: 'teamColor', side, color })}
                  label={toolLabel(t, side === 'A' ? 'playerA' : 'playerB', undefined, conceptMode)}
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
                        setStartCard(false);
                        setSheet(null);
                      }}
                      className={`drill-card s1-raised flex flex-col items-center gap-1 p-1.5 text-[12.5px] font-semibold leading-tight text-ink-2 ${BTN_FOCUS}`}
                      data-testid={`diagram-formation-${id}`}
                    >
                      <span className="overflow-hidden" aria-hidden="true" data-court={court}>
                        <FormationPreview id={id} width={84} court={court} />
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
    // Nothing to see: no items and no phases (a phased drill keeps its picture and pencil).
    const blank = empty && !phased;
    if (blank) {
      // Owner r27 (mock V3, no area chip): the empty pitch, bright, in a dashed orange frame; the big pencil
      // and "Piirrä harjoite" in the middle. The whole card is one button; the editor asks the area first
      // ("Mihin harjoite piirretään?"). The frame takes 8 px a side (2 px border + 6 px padding); the card may
      // stand a little taller than a picture (about half the screen) so it fills the width as the mock does.
      const hintId = `${entryId}-hint`;
      const cardFit = formCardFit(containerW, viewportH, diagram);
      return (
        <div className="flex flex-col gap-2" data-testid="drill-diagram-editor">
          <div ref={wrapRef} className="flex w-full justify-center">
            <button
              type="button"
              onClick={() => {
                setStartCard(true);
                setSheetOpen(false);
                setView(ZOOM_FIT);
                setFullscreen(true);
              }}
              aria-label={t('training.diagram.previewDrawShort', 'Draw the drill')}
              aria-describedby={hintId}
              className={`drill-card block flex-shrink-0 border-2 border-dashed border-action/90 bg-action/[0.06] p-1.5 ${BTN_FOCUS}`}
              data-testid="diagram-fullscreen-open"
            >
              <span className="drill-pic relative block overflow-hidden" style={{ width: cardFit.boxW }}>
                <DisplayBoard diagram={firstFrame} boxWidth={cardFit.boxW} still runoff overlay={overlay} />
                <span className="absolute inset-0 flex flex-col items-center justify-center px-4 text-center" data-testid="diagram-preview-empty">
                  <span className="grid h-[84px] w-[84px] place-items-center rounded-full border-2 border-action bg-[rgba(11,18,32,0.78)] shadow-[0_8px_24px_rgba(0,0,0,0.4)]">
                    <HiOutlinePencil className="h-10 w-10 text-action" aria-hidden="true" />
                  </span>
                  <span className="mt-3.5 font-display text-[32px] font-extrabold leading-none tracking-[0.01em] text-white [text-shadow:0_2px_10px_rgba(0,0,0,0.55)]">
                    {t('training.diagram.previewDrawShort', 'Draw the drill')}
                  </span>
                  <span id={hintId} className="mt-1.5 text-[13px] font-semibold text-slate-200 [text-shadow:0_1px_6px_rgba(0,0,0,0.6)]">
                    {t('training.diagram.previewHint', 'Opens on the full screen')}
                  </span>
                </span>
              </span>
            </button>
          </div>
          {/* r28 O2 (owner option A): the drawing video, quiet, under the picture. */}
          <div className="flex justify-center">
            <FeatureVideoLink
              id="drawDrill"
              text={(length) => t('training.video.watchShort', 'Watch the video ({{length}})', { length })}
              testId="drill-form-video"
            />
          </div>
        </div>
      );
    }
    return (
      <div className="flex flex-col gap-2" data-testid="drill-diagram-editor">
        <div ref={wrapRef} className="flex w-full justify-center">
          <button
            type="button"
            onClick={() => {
              // Drawing mode: the sheet opens down to its row (the pitch is large); a picture opens without the start card.
              setStartCard(false);
              setSheetOpen(false);
              setView(ZOOM_FIT);
              setFullscreen(true);
            }}
            aria-label={t('training.diagram.previewEdit', 'Edit the picture on the full screen: {{summary}}', { summary })}
            className={`relative block flex-shrink-0 overflow-hidden ${BTN_FOCUS}`}
            style={{ width: inlineFit.boxW, height: inlineFit.boxH }}
            data-testid="diagram-fullscreen-open"
          >
            <DisplayBoard diagram={firstFrame} boxWidth={inlineFit.boxW} still runoff overlay={overlay} />
            {/* Owner r24: one small pencil (was "⤢ Muokkaa"); the whole picture is the button, its label says what it does. */}
            <span
              className="absolute right-2 top-2 grid h-9 w-9 place-items-center rounded-full bg-black/70 text-white shadow-lg"
              aria-hidden="true"
              title={t('training.diagram.previewEditShort', 'Edit')}
              data-testid="diagram-preview-edit"
            >
              <HiOutlinePencil className="h-[18px] w-[18px]" />
            </span>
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
        {/* r28 O2 (owner option A): the drawing video, quiet, under the picture. */}
        <div className="flex justify-center">
          <FeatureVideoLink
            id="drawDrill"
            text={(length) => t('training.video.watchShort', 'Watch the video ({{length}})', { length })}
            testId="drill-form-video"
          />
        </div>
      </div>
    );
  }

  // ---- the full screen (match view style, owner r6c): the solid navy bar, the grass band, the magnet sheet ----
  // r38 A28: the bar has a fixed px height, so its controls are px too - with a large system text
  // (rem-sized) they grew past the bar and the round Valmis ran off its top edge.
  const roundBtn = `${matchCapsuleButtonStyle} ${FLAT_DISABLED} h-[44px]! w-[44px]!`;
  const doneLabel = t('training.diagram.fullscreenDone', 'Done');
  const capsuleProps = {
    t,
    count: frames,
    frame: previewing ? playback.frame : frame,
    previewing,
    canPlay: frames > 1,
    showPlay: !playback.reduced,
    onFrame: (index: number) => {
      stopPreview();
      // The active phase's number opens its menu (r9: duplicate, move, delete); another number shows that phase.
      if (index === frame && !previewing) {
        setMenu(null);
        setPhaseMenu((v) => !v);
        return;
      }
      dispatch({ type: 'frame', index });
    },
    phaseMenuOpen: phaseMenu,
    onAdd: () => {
      stopPreview();
      dispatch({ type: 'addFrame' });
    },
    onPlay: startPreview,
    concept: conceptMode,
  };
  const bar = (
    <div
      ref={barRef}
      // The match header's solid surface, under the system bar too (the safe area); the controls in one row.
      // Concept mode: the step strip under the controls (the bar grows by it; the pitch is fitted below).
      className={`absolute inset-x-0 top-0 z-[8] flex ${conceptMode ? 'items-start' : 'items-center'} gap-1 bg-surface shadow-[inset_0_-1px_0_rgb(255_255_255/0.07)]`}
      style={{
        height: `calc(env(safe-area-inset-top) + ${EDITOR_BAR_PX + (conceptMode ? STEP_STRIP_PX : 0)}px)`,
        paddingTop: conceptMode ? `calc(env(safe-area-inset-top) + ${(EDITOR_BAR_PX - 44) / 2}px)` : 'env(safe-area-inset-top)',
        paddingLeft: 8,
        paddingRight: 8,
      }}
      data-testid="diagram-bar"
      data-capsule={barMode}
    >
      <button
        type="button"
        onClick={() => dispatch({ type: 'undo' })}
        disabled={past.length === 0}
        aria-label={undoLabel}
        title={undoLabel}
        className={roundBtn}
        data-testid="diagram-undo"
      >
        <HiArrowUturnLeft className="h-5 w-5" aria-hidden="true" />
      </button>
      {/* The capsule's room: everything between undo and "..." (measured: useCapsuleMode). */}
      <div ref={capRoomRef} className="flex min-w-0 flex-1 items-center" data-testid="diagram-capsule-room">
        <PhaseCapsule {...capsuleProps} compact={barMode !== 'numbers'} />
      </div>
      <button
        type="button"
        ref={actionsTriggerRef}
        aria-haspopup="menu"
        aria-expanded={menu === 'actions' && menuFrom === 'bar'}
        aria-label={t('training.diagram.actions', 'More actions')}
        title={t('training.diagram.actions', 'More actions')}
        onClick={() => openMenu('actions', 'bar')}
        className={roundBtn}
        data-testid="diagram-actions-open"
      >
        <HiEllipsisHorizontal className="h-[22px] w-[22px]" aria-hidden="true" />
      </button>
      <button
        type="button"
        ref={doneRef}
        onClick={conceptMode ? () => void conceptDone() : closeFullscreen}
        disabled={conceptMode && saving}
        aria-busy={conceptMode && saving ? true : undefined}
        aria-label={barMode === 'tight' ? doneLabel : undefined}
        title={barMode === 'tight' ? doneLabel : undefined}
        className={barMode === 'tight' ? `s1-primary flex h-[44px] w-[44px] flex-shrink-0 items-center justify-center rounded-full ${BTN_FOCUS}` : `${DONE_CLASS} ${BTN_FOCUS}`}
        data-testid="diagram-fullscreen-done"
      >
        <HiCheck className={barMode === 'tight' ? 'h-5 w-5' : 'h-[18px] w-[18px]'} aria-hidden="true" />
        {barMode !== 'tight' && doneLabel}
      </button>
      {phaseMenu && !previewing && (
        <PhasePopover
          t={t}
          frame={frame}
          count={frames}
          concept={conceptMode}
          onClose={() => setPhaseMenu(false)}
          onDuplicate={() => {
            dispatch({ type: 'duplicateFrame' });
            setPhaseMenu(false);
          }}
          onMove={(dir) => dispatch({ type: 'moveFrame', dir })}
          onDelete={() => {
            // Undoable, like every change.
            dispatch({ type: 'removeFrame' });
            setPhaseMenu(false);
          }}
        />
      )}
      {conceptMode && (
        <StepStrip
          n={(previewing ? playback.frame : frame) + 1}
          note={doc.stepNotes?.[previewing ? playback.frame : frame]}
          onOpen={() => {
            stopPreview();
            setPhaseMenu(false);
            setConceptSheet({ kind: 'step' });
          }}
        />
      )}
      {/* What the capsule and Valmis would take in each look: measured, never shown (useCapsuleMode). */}
      <div ref={measureRef} inert className="pointer-events-none invisible absolute left-0 top-0 flex w-max flex-col items-start" aria-hidden="true" data-testid="diagram-capsule-measure">
        <PhaseCapsule {...capsuleProps} compact={false} measure />
        <PhaseCapsule {...capsuleProps} compact measure />
        <span className={DONE_CLASS}>
          <HiCheck className="h-[18px] w-[18px]" />
          {doneLabel}
        </span>
      </div>
    </div>
  );

  // The sheet's top (owner r15): the grip zone, then the title row - the tool in use and its hint on the
  // left, "?" (the guide) and the chevron on the right. Without an open state (every row fits) there is
  // no grip bar and no chevron; the grip zone stays.
  const sheetToggleLabel = sheetOpen ? t('training.diagram.sheetCollapse', 'Fewer tools') : t('training.diagram.sheetExpand', 'Show all tools');
  const sheetHead = (
    <div className="relative" style={{ paddingTop: SHEET_GRIP_PX, paddingBottom: SHEET_TITLE_GAP_PX }} data-testid="diagram-sheet-head">
      {canOpen && (
        // The grip: its bar 4-8 px from the top, its 112 x 44 target reaching over the sheet's edge (its
        // twin, the chevron, is the one in the tab order).
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          onClick={() => setSheetOpen(!sheetOpen)}
          className="absolute left-1/2 top-[-16px] z-[1] flex h-11 w-28 -translate-x-1/2 items-start justify-center rounded-full"
          data-testid="diagram-sheet-grip"
        >
          <span className={`mt-[20px] block rounded-full bg-white/30 ${sheetOpen ? 'h-[5px] w-10' : 'h-1 w-9'}`} />
        </button>
      )}
      <PanelHeader
        glyph={
          TILE_TOOLS.includes(tool) || CONCEPT_TILES.includes(tool) || CONCEPT_MARK_TILES.includes(tool) ? <TileIcon tool={tool} /> : isObjectTool(tool) ? <HeadObjectGlyph type={tool} id="diagram-edge-glyph" /> : <ToolIcon tool={tool} diagram={diagram} px={24} />
        }
        name={toolLabel(t, tool, court, conceptMode)}
        testId="diagram-edge-hint"
        nameTestId="diagram-edge-tool"
        textHidden
        right={
          <>
            <button
              type="button"
              onClick={() => setGuideOpen(true)}
              aria-label={t('training.diagram.howToDraw', 'How to draw')}
              title={t('training.diagram.howToDraw', 'How to draw')}
              className={`${SEL_ROUND}`}
              data-testid="diagram-help"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-full border-[1.5px] border-ink-3 text-[13px] font-bold leading-none text-ink-2" aria-hidden="true">
                ?
              </span>
            </button>
            {canOpen && (
              <button
                type="button"
                onClick={() => setSheetOpen(!sheetOpen)}
                aria-expanded={sheetOpen}
                aria-controls="diagram-sheet"
                aria-label={sheetToggleLabel}
                className={`${SEL_ROUND} text-ink-3`}
                data-testid={sheetOpen ? 'diagram-sheet-collapse' : 'diagram-sheet-expand'}
              >
                {sheetOpen ? <HiChevronDown className="h-5 w-5" aria-hidden="true" /> : <HiChevronUp className="h-5 w-5" aria-hidden="true" />}
              </button>
            )}
          </>
        }
      />
    </div>
  );
  const selectTileLabel = multi ? t('training.diagram.multiTile', 'Several · {{n}}', { n: selected.length }) : toolLabel(t, 'select');
  const sheetRows: Record<SheetRow, React.ReactNode> = {
    magnets: (
      // A two-line name at a large text size makes the magnets taller than the row: open, the row grows
      // with them; collapsed (a fixed height) they hang from its top. Never centred past the top edge,
      // where the rows' scroller cut the tool in use's ring flat (owner 2026-12-25).
      <div
        key="magnets"
        className={`flex ${sheetOpen ? 'items-center' : 'items-start'}`}
        style={sheetOpen ? { minHeight: SHEET_ROW_PX.magnets } : { height: SHEET_ROW_PX.magnets }}
        data-testid="diagram-sheet-row-magnets"
      >
        <PeekRow minItem={MAGNET_MIN_PX} gap={2} padX={16} fallbackWidth={SHEET_ROW_FALLBACK_PX} className="relative z-[1] min-w-0 flex-1 py-1 pl-4" testId="diagram-magnet-row">
          <MagnetButton
            key="select"
            label={selectTileLabel}
            on={tool === 'select' && !multi}
            filled={multi}
            onClick={onSelectTile}
            testId="diagram-tool-select"
            diagram={diagram}
            title={t('training.diagram.selectLongPress', 'Long press: select several')}
            pressProps={selectPress}
          >
            <HiOutlineCursorArrowRays className="h-[22px] w-[22px]" aria-hidden="true" />
          </MagnetButton>
          {(conceptMode ? CONCEPT_MAGNETS.filter((k) => k !== 'ball' || !doc.objects.some((o) => o.type === 'ball')) : magnetToolsFor(court)).map((k) => (
            <MagnetButton key={k} tool={k} label={toolLabel(t, k, court, conceptMode)} on={tool === k} onClick={() => pickTool(k)} testId={`diagram-tool-${k}`} diagram={diagram} />
          ))}
        </PeekRow>
      </div>
    ),
    tiles: (
      <div key="tiles" className="flex items-center" style={{ height: SHEET_ROW_PX.tiles }} data-testid="diagram-sheet-row-tiles">
        <PeekRow minItem={TILE_MIN_PX} gap={6} padX={16} fallbackWidth={SHEET_ROW_FALLBACK_PX} className="min-w-0 flex-1 py-1 pl-4" testId="diagram-tile-row">
          {(conceptMode ? CONCEPT_TILES : TILE_TOOLS).map((k) => (
            <TileButton key={k} label={toolLabel(t, k, court, conceptMode)} on={tool === k} onClick={() => pickTool(k)} testId={`diagram-tool-${k}`}>
              <TileIcon tool={k} />
            </TileButton>
          ))}
        </PeekRow>
      </div>
    ),
    chips: (
      <div key="chips" className="relative flex items-center gap-2 px-4" style={{ height: SHEET_ROW_PX.chips }} data-testid="diagram-sheet-row-chips">
        {/* Concept mode: a concept has no size of marks, lines or layouts; its own marks stand here instead. */}
        {conceptMode && (
          <div className="flex min-w-0 flex-1 items-center gap-2" data-testid="diagram-mark-row">
            {CONCEPT_MARK_TILES.map((k) => (
              <div key={k} className="min-w-0 flex-1">
                <TileButton label={toolLabel(t, k, court, conceptMode)} on={tool === k} onClick={() => pickTool(k)} testId={`diagram-tool-${k}`} compact>
                  <TileIcon tool={k} />
                </TileButton>
              </div>
            ))}
          </div>
        )}
        {!conceptMode && (
          <>
          <button
            type="button"
            ref={sizeTriggerRef}
            aria-haspopup="menu"
            aria-expanded={menu === 'size' && menuFrom === 'size'}
            onClick={() => openMenu('size', 'size')}
            className={`${sheetChipClass(menu === 'size' && menuFrom === 'size')} min-w-0 flex-shrink`}
            data-testid="diagram-size-open"
          >
            {/* A small pitch: the marks' size and the pitch's lines (r10). */}
            <svg width={20} height={20} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} className="flex-shrink-0" aria-hidden="true">
              <rect x={2} y={3.5} width={16} height={13} rx={1.5} />
              <path d="M10 3.5v13" />
              <circle cx={10} cy={10} r={2.6} />
            </svg>
            <span className="truncate">{t('training.diagram.lookChip', 'Size and lines')}</span>
          </button>
          <button type="button" aria-haspopup="dialog" onClick={openFormations} className={`${sheetChipClass(false)} min-w-0 flex-shrink`} data-testid="diagram-sheet-layouts">
            <HiOutlineRectangleGroup className="h-[18px] w-[18px] flex-shrink-0" aria-hidden="true" />
            <span className="truncate">{t('training.diagram.layoutsShort', 'Layouts')}</span>
          </button>
          </>
        )}
        <button
          type="button"
          ref={sheetActionsRef}
          aria-haspopup="menu"
          aria-expanded={menu === 'actions' && menuFrom === 'sheet'}
          aria-label={t('training.diagram.actions', 'More actions')}
          onClick={() => openMenu('actions', 'sheet')}
          className={`${sheetChipClass(menu === 'actions' && menuFrom === 'sheet')} ml-auto w-[44px] justify-center px-0!`}
          data-testid="diagram-sheet-actions"
        >
          <HiEllipsisHorizontal className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
    ),
  };
  let sheetBody: React.ReactNode;
  let sheetState: 'selection' | 'open' | 'collapsed';
  const rowsShown = sheetOpen ? SHEET_ROWS.length : placed.rows;
  // A menu dropped from the chips row closes with it (the row went down with the sheet, or a selection took its place).
  if (menu !== null && menuFrom !== 'bar' && menuFrom !== 'item' && (showSelection || rowsShown < SHEET_ROWS.length)) setMenu(null);
  // The selection's "…" closes with the selection.
  if (menu === 'item' && !showSelection) setMenu(null);
  if (showSelection) {
    sheetState = 'selection';
    sheetBody = (
      <SelectionPanel
        t={t}
        state={state}
        dispatch={dispatch}
        turned={turned}
        onNotice={setNotice}
        onClose={() => {
          // × is the selection's one way out (owner r15): it ends "select several" too.
          if (multi) dispatch({ type: 'multi', on: false });
          dispatch({ type: 'deselect' });
          closeMenu();
        }}
        onMore={() => openMenu('item', 'item')}
        moreOpen={menu === 'item'}
        moreRef={itemMoreRef}
      />
    );
  } else {
    sheetState = sheetOpen ? 'open' : 'collapsed';
    sheetBody = (
      <>
        {sheetHead}
        {/* Open, at most 60 % of the screen in all (owner r15): the rows scroll under the title beyond that. */}
        <div
          className={sheetOpen ? 'no-scrollbar overflow-y-auto overscroll-contain' : undefined}
          style={sheetOpen ? { maxHeight: `calc(60vh - ${SHEET_HEAD_PX + SHEET_PAD_PX}px)` } : undefined}
          data-testid="diagram-sheet-rows"
        >
          {SHEET_ROWS.slice(0, rowsShown).map((r) => sheetRows[r])}
          {sheetOpen && tool === 'pen' && (
            <div className="px-4 pb-1 pt-1">
              <PenPanel t={t} value={state.pen} onPick={(patch) => dispatch({ type: 'penStyle', patch })} bare />
            </div>
          )}
        </div>
      </>
    );
  }
  const dragOn = sheetState !== 'selection' && canOpen;
  const sheetEl = (
    <div
      ref={sheetRef}
      id="diagram-sheet"
      role="toolbar"
      aria-label={t('training.diagram.tools', 'Tools')}
      className={`absolute inset-x-0 bottom-0 z-[6] select-none rounded-t-[24px] ${sheetState === 'selection' ? 'overflow-y-auto overscroll-contain' : ''}`}
      style={{
        ...SHEET_FACE,
        // Collapsed: exactly its whole rows (planEditorLayout); open: every row, lying over the pitch, at
        // most 60 % of the screen; the selection at most 50 % (owner r15). Beyond that they scroll inside.
        ...(sheetState === 'collapsed' ? { height: placed.sheetH, paddingBottom: SHEET_PAD_PX } : { boxShadow: SHEET_OVER_SHADOW }),
        ...(sheetState === 'open' ? { paddingBottom: `calc(${SHEET_PAD_PX}px + env(safe-area-inset-bottom))` } : {}),
        ...(sheetState === 'selection'
          ? { paddingTop: SHEET_GRIP_PX, paddingBottom: `calc(${SHEET_PAD_PX}px + env(safe-area-inset-bottom))`, maxHeight: '50vh' }
          : {}),
        // A vertical finger move on the sheet is ours (a drag), never a page pan that cancels the pointer.
        ...(sheetState === 'selection' ? {} : { touchAction: 'pan-x' }),
        ...(sheetDrag.offset !== null && sheetState === 'open'
          ? { transform: `translateY(${sheetDrag.offset}px)`, transition: sheetDrag.settling ? `transform ${SHEET_SETTLE_MS}ms ease-out` : 'none' }
          : {}),
      }}
      onPointerDown={dragOn ? sheetDrag.onPointerDown : undefined}
      onPointerMove={dragOn ? sheetDrag.onPointerMove : undefined}
      onPointerUp={dragOn ? sheetDrag.onPointerUp : undefined}
      onPointerCancel={dragOn ? sheetDrag.onPointerCancel : undefined}
      onClickCapture={dragOn ? sheetDrag.onClickCapture : undefined}
      data-dragging={sheetDrag.offset !== null ? 'true' : undefined}
      data-testid="diagram-sheet"
      data-state={sheetState}
      data-rows={sheetState === 'selection' ? undefined : rowsShown}
      data-can-open={canOpen ? 'true' : 'false'}
    >
      {sheetBody}
    </div>
  );

  // While zoomed: the whole pitch small with the part in view, and "230 % · Sovita".
  let zoomBits: React.ReactNode = null;
  if (zoomed) {
    const mmW = 74;
    const mmH = Math.round((mmW * fit.boxH) / Math.max(1, fit.boxW));
    const win = viewWindow(view, { w: fit.boxW, h: fit.boxH }, { x: -fieldLeft, y: shift - fieldTop, w: measured ? slot.w : fit.boxW, h: measured ? sheetTop : fit.boxH });
    zoomBits = (
      <>
        <div
          className="drill-pic pointer-events-none absolute z-[5] overflow-hidden shadow-[0_0_0_1px_rgb(255_255_255/0.35),0_6px_14px_-4px_rgb(0_0_0/0.7)]"
          style={{ width: mmW, height: mmH, left: EDGE_PX, top: barBottom + 10 }}
          aria-hidden="true"
          data-testid="diagram-minimap"
        >
          <DisplayBoard diagram={diagram} boxWidth={mmW} still />
          <span
            className="absolute rounded-[2px] shadow-[0_0_0_2px_#fff,0_0_0_400px_rgb(8_12_24/0.45)]"
            style={{ left: win.u0 * mmW, top: win.v0 * mmH, width: (win.u1 - win.u0) * mmW, height: (win.v1 - win.v0) * mmH }}
            data-testid="diagram-minimap-window"
          />
        </div>
        <div className={`absolute z-[5] flex h-11 items-center gap-2 rounded-full pl-3 pr-1 text-[12.5px] font-semibold text-ink ${GLASS_CHIP}`} style={{ right: EDGE_PX, top: barBottom + 10 }}>
          <HiOutlineMagnifyingGlassPlus className="h-4 w-4" aria-hidden="true" />
          <span className="tabular-nums" data-testid="diagram-zoom-value">
            {t('training.diagram.itemSizeValue', '{{n}}%', { n: Math.round(view.s * 100) })}
          </span>
          <span className="h-4 w-px bg-white/15" aria-hidden="true" />
          <button type="button" onClick={() => setView(ZOOM_FIT)} className={`flex h-11 items-center rounded-full px-2.5 font-bold text-action ${BTN_FOCUS}`} data-testid="diagram-zoom-fit">
            {t('training.diagram.zoomFit', 'Fit')}
          </button>
        </div>
      </>
    );
  }

  // "Mihin harjoite piirretään?": an empty board's one-time choice (the field type or a layout); gone after a choice.
  const startCardEl = startCard && (
    <>
      <button
        type="button"
        tabIndex={-1}
        aria-label={t('common.close', 'Close')}
        onClick={closeStartCard}
        className="absolute inset-0 z-[4] bg-[rgb(6_10_20/0.5)]"
        data-testid="diagram-start-scrim"
      />
      <section
        role="dialog"
        aria-labelledby="diagram-start-title"
        className={`absolute inset-x-3.5 z-[7] overflow-y-auto rounded-[26px] px-4 pb-4 pt-[18px] ${GLASS_CHIP}`}
        style={{ top: barBottom + 8, maxHeight: `calc(100% - ${barBottom + 8 + 76}px)` }}
        data-testid="diagram-start"
      >
        <h3 id="diagram-start-title" className="font-display text-[24px] font-bold leading-none text-ink">
          {t('training.diagram.startTitle', 'Where is the drill drawn?')}
        </h3>
        {/* Five areas (owner r17): a hair more room each on a 360 px phone, so "Neljännes" stays whole. */}
        <div className="-mx-1 mb-3.5 mt-3 flex gap-1" role="group" aria-label={t('training.diagram.area', 'Area')}>
          {areaChoices.map((a) => (
            <button
              key={a}
              type="button"
              aria-pressed={diagram.area === a}
              onClick={() => {
                dispatch({ type: 'area', area: a });
                // A quarter or an eighth asks which piece of the pitch next (owner r19), on this card.
                if (areaPartCount(a) === 0) closeStartCard();
              }}
              className={`flex h-[72px] min-w-0 flex-1 flex-col items-center justify-center gap-1.5 rounded-[14px] text-[11px] font-semibold ${BTN_FOCUS} ${
                diagram.area === a
                  ? 'bg-action/[0.13] text-ink shadow-[inset_0_0_0_2px_var(--color-action)]'
                  : 'bg-black/20 text-ink-2 shadow-[inset_0_1px_2px_rgb(0_0_0/0.35),0_1px_0_rgb(255_255_255/0.05)]'
              }`}
              data-testid={`diagram-start-area-${a}`}
            >
              <AreaPictogram area={a} court={court} className="h-[30px] w-[30px] flex-shrink-0" />
              <AreaLabel text={areaName(a)} className="tracking-[-0.02em]" />
            </button>
          ))}
        </div>
        {areaPartCount(diagram.area) > 0 && (
          <div className="-mx-2 mb-2.5">
            <AreaPartPicker
              area={diagram.area}
              part={areaPartOf(diagram) ?? 0}
              testId="diagram-start-piece"
              onPick={(part) => {
                dispatch({ type: 'areaPart', part });
                closeStartCard();
              }}
            />
          </div>
        )}
        <div className="mb-2 flex items-center justify-between px-0.5">
          <h4 className="text-[12.5px] font-semibold text-ink-3">{t('training.diagram.templatesTitle', 'Or start from a ready-made layout')}</h4>
          <button type="button" onClick={openFormations} aria-haspopup="dialog" className={`flex min-h-11 items-center px-2 text-[13px] font-semibold text-ink-2 ${BTN_FOCUS}`} data-testid="diagram-templates-all">
            {t('training.diagram.templatesAll', 'All')}
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2.5" data-testid="diagram-templates">
          {START_TEMPLATES.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                dispatch({ type: 'formation', id });
                closeStartCard();
              }}
              className={`drill-card flex min-w-0 flex-col gap-1.5 text-left text-[12px] font-semibold text-ink-2 ${BTN_FOCUS}`}
              data-testid={`diagram-template-${id}`}
            >
              <TemplateThumb id={id} court={court} />
              <span className="max-w-full truncate">{formationLabel(t, id)}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={closeStartCard}
          className={`mt-3.5 flex h-11 w-full items-center justify-center rounded-full bg-white/[0.03] text-[14px] font-bold text-ink shadow-[inset_0_0_0_1px_rgb(255_255_255/0.16)] ${BTN_FOCUS}`}
          data-testid="diagram-start-blank"
        >
          {t('training.diagram.startBlank', 'Start with an empty pitch')}
        </button>
      </section>
    </>
  );

  return (
    <div data-testid="drill-diagram-editor" data-fullscreen="true">
      {drawVideoOpen && <VideoPlayerSheet id="drawDrill" onClose={() => setDrawVideoOpen(false)} />}
      {/* Keeps the form's width measured for the way back. */}
      <div ref={wrapRef} className="w-full" />
      {!conceptMode && <p className="bg-surface px-4 py-6 text-center text-[14px] text-ink-3">{t('training.diagram.fullscreenOpen', 'The picture is open on the full screen.')}</p>}
      <FullscreenShell
        label={t('training.diagram.fullscreenTitle', 'Drill picture, full screen')}
        onClose={leaveFullscreen}
        escape={sheet === null && menu === null && !phaseMenu && !guideOpen && selected.length === 0 && !multi && !startCard && conceptSheet === null && !concept?.covered}
        testId="diagram-fullscreen"
        bare
      >
        {/* The room is the match view's navy from the screen's very top (the bar covers the system bar);
            the grass band sits between the bar and the collapsed sheet, painted with the match drawing. */}
        <div
          ref={slotRef}
          className="relative min-h-0 w-full flex-1 overflow-hidden"
          style={{ ...ROOM_NAVY, marginTop: 'calc(-1 * env(safe-area-inset-top))' }}
          data-testid="diagram-fullscreen-slot"
          data-rows={placed.rows}
          data-borrowed={placed.borrowed || undefined}
        >
          <div
            // The field moves as one (the grass, the lines and the board), only up for a selection (lift);
            // it glides (LIFT_GLIDE_MS) only when the phone allows motion - otherwise it is there at once.
            // The open sheet lies over it (owner r6d).
            className="absolute motion-safe:transition-transform motion-safe:ease-out"
            style={{ left: fieldLeft, top: fieldTop, transform: shift ? `translateY(${-shift}px)` : undefined, transitionDuration: `${LIFT_GLIDE_MS}ms` }}
            data-testid="diagram-field"
            data-lift={lift || undefined}
            data-lift-held={nextSlide.held ? 'true' : undefined}
          >
            {measured && (
              <FieldBand
                room={slot}
                grass={placed.grass}
                left={fieldLeft}
                top={fieldTop}
                boardW={width}
                boardH={height}
                turned={turned}
                area={diagram.area}
                part={areaPartOf(diagram)}
                config={trainingFieldConfig(diagram)}
                lines={!zoomed}
                linesStyle={linesOf(diagram)}
              />
            )}
            {pitch}
          </div>
          {bar}
          {zoomBits}
          {startCardEl}
          {sheetEl}
          {/* The passing note, or "the board is full" while a placing tool cannot add (owner r16). */}
          {(notice || full) && (
            <EditorToast
              text={notice ?? t('training.diagram.hintFull', 'The board is full for this item.')}
              tone={notice ? 'action' : 'loss'}
              bottom={(measured ? slot.h - sheetTop : placed.sheetH) + 10}
            />
          )}
        </div>
      </FullscreenShell>
      {menus}
      {sheets}
      {concept && conceptSheet?.kind === 'step' && (
        <StepSheet
          key={`step-${frame}`}
          index={frame}
          count={frames}
          note={doc.stepNotes?.[frame] ?? { title: '', text: '' }}
          error={conceptSheet.error}
          kept={concept.hasKeptMarks?.(doc.stepNotes?.[frame]) ?? false}
          titleMax={concept.stepTitleMax}
          textMax={concept.textMax}
          onOk={(note, placesFromFirst) => {
            dispatch({ type: 'stepNote', index: frame, note, ...(placesFromFirst ? { placesFrom: 0 } : {}) });
            setConceptSheet(null);
          }}
          onClose={() => setConceptSheet(null)}
        />
      )}
      {concept && conceptSheet?.kind === 'menu' && (
        <ConceptMenuSheet
          // A row opens the caller's sheet in place of this one (never two sheets on top of each other).
          items={concept.menuItems.map((item) => ({
            ...item,
            onSelect: () => {
              setConceptSheet(null);
              item.onSelect();
            },
          }))}
          canReplay={frames > 1 && !playback.reduced}
          ghosts={{ on: showGhosts, onToggle: () => setShowGhosts((v) => !v) }}
          changed={concept.changed ?? true}
          onReplay={() => {
            setConceptSheet(null);
            startPreview();
          }}
          onDiscard={() => {
            setConceptSheet(null);
            concept.onExit();
          }}
          onClose={() => setConceptSheet(null)}
        />
      )}
      {concept && conceptSheet?.kind === 'warning' && (
        <ConceptWarningSheet
          message={conceptSheet.problem.message}
          busy={saving}
          onFix={() => setConceptSheet(null)}
          onForce={conceptSheet.problem.warning ? () => void conceptDone(true) : undefined}
        />
      )}
      {/* On the body, over the full screen's own layer (the editor may sit in a modal's stacking context). */}
      {guideOpen && typeof document !== 'undefined' && createPortal(<EditorGuide concept={conceptMode} onClose={() => setGuideOpen(false)} />, document.body)}
    </div>
  );
}

/** The app's guide, loaded when first opened from the editor. */
const InstructionsModal = React.lazy(() => import('@/components/InstructionsModal'));

/**
 * The guide ("Näin se toimii") opened from the editor (the "?" and "Näin piirrät"), at its "Piirrä
 * harjoite" section, over the editor's full screen. Back, Escape and its X close only the guide: the
 * editor stays open underneath.
 */
function EditorGuide({ onClose, concept }: { onClose: () => void; concept: boolean }) {
  useModalHardwareBack(true, () => {
    onClose();
    return false;
  });
  return (
    <React.Suspense fallback={null}>
      <InstructionsModal isOpen onClose={onClose} section="drawDrill" layerClass="z-[95]" drawMode={concept ? 'concept' : 'drill'} />
    </React.Suspense>
  );
}

/**
 * The editor's grass band (match view style): the full room width, from `grass.top` for `grass.h`,
 * painted with the match drawing - the grass upright, the training seed - and the pitch's lines and
 * nets in the board's own plane (turned like the board). Navy above and below it is the room's. It
 * sits in the field's layer (it slides with the pitch). `lines` false leaves the lines out (while
 * zoomed the zoomed board draws its own; these would not line up). Repainted only when the pitch's
 * place or size changes.
 */
function FieldBand({
  room,
  grass,
  left,
  top,
  boardW,
  boardH,
  turned,
  area,
  part,
  config,
  lines,
  linesStyle,
}: {
  room: { w: number; h: number };
  grass: { top: number; h: number };
  left: number;
  top: number;
  boardW: number;
  boardH: number;
  turned: boolean;
  area: DrillDiagramArea;
  /** Which piece of the pitch a quarter or an eighth is (owner r19). */
  part: number | null;
  /** The drawing's court: its floor and lines (trainingFieldConfig: the sport, the futsal court's size). */
  config: FieldConfig;
  lines: boolean;
  linesStyle: PitchLinesStyle;
}) {
  const painter = useMemo(() => {
    return (ctx: CanvasRenderingContext2D, cw: number, ch: number) => {
      paintTrainingGrass(ctx, cw, ch, config);
      if (!lines) return;
      ctx.save();
      // The board's origin in the band (the band starts at grass.top in the room).
      const oy = top - grass.top;
      if (turned) {
        // Board (x, y) -> band (left + H - y, oy + x): the board's clockwise turn.
        ctx.translate(left + boardH, oy);
        ctx.rotate(Math.PI / 2);
      } else {
        ctx.translate(left, oy);
      }
      const reach = Math.max(cw, ch) * 2;
      paintTrainingPitch(ctx, { W: boardW, H: boardH, area, part, config, grass: false, linesStyle, fill: { x: -reach, y: -reach, w: boardW + 2 * reach, h: boardH + 2 * reach } });
      ctx.restore();
    };
  }, [turned, left, top, grass.top, boardW, boardH, area, part, config, lines, linesStyle]);
  if (!(grass.h > 0)) return null;
  return (
    <div className="pointer-events-none absolute" style={{ left: -left, top: grass.top - top, width: room.w, height: grass.h }} aria-hidden="true" data-testid="diagram-grass-band">
      <GrassCanvas width={room.w} height={grass.h} painter={painter} maxDpr={2} />
    </div>
  );
}

/**
 * Dragging the magnet sheet (owner r3 fix 2026-12-11): the sheet follows the
 * finger and, on release, snaps open or to its row - by a flick (speed) or by
 * how far it went (past half way). A press that does not move past
 * DRAG_SLOP_PX stays a tap (the grip, the magnets, the arrow work as buttons).
 *
 * Why the old swipe did nothing on Android: the sheet had `touch-action: auto`,
 * so Chrome took a vertical finger move as a page pan and sent `pointercancel`
 * instead of `pointerup` - the swipe was never seen (jsdom has no such pan).
 * The sheet is now `touch-action: pan-x`: a vertical move stays with us.
 *
 * `offset` is how far the OPEN sheet is pushed down (0 = open, `range` = only
 * the collapsed sheet's rows show, `collapsedH` tall - owner r6d: as many
 * whole rows as fit under the pitch). A drag from the collapsed sheet renders
 * the open sheet at once, pushed down by `range`.
 */
function useSheetDrag(open: boolean, setOpen: (open: boolean) => void, reducedMotion: boolean, collapsedH: number) {
  const press = useRef<{
    id: number;
    x: number;
    y: number;
    fromOpen: boolean;
    dragging: boolean;
    last: { y: number; t: number };
    prev: { y: number; t: number };
  } | null>(null);
  /** The open sheet's height when it was last seen (the first drag from the row has not measured it yet). */
  const openHeight = useRef(sheetHeightFor(SHEET_ROWS.length));
  /** The collapsed sheet's height (the rows that fit under the pitch), read by the drag's handlers. */
  const collapsed = useRef(collapsedH);
  useEffect(() => {
    collapsed.current = collapsedH;
  }, [collapsedH]);
  /** A press that became a drag: its click (on a button under the finger) is not a tap. */
  const justDragged = useRef(false);
  const [offset, setOffset] = useState<number | null>(null);
  const [settling, setSettling] = useState(false);
  const settleTimer = useRef<number | null>(null);
  const clickTimer = useRef<number | null>(null);
  /** A glide after a release: where it ends, and the sheet's state when it began. */
  const glide = useRef<{ toOpen: boolean; openAtStart: boolean } | null>(null);
  /** The sheet's state as last rendered (read by the glide's timer). */
  const openNow = useRef(open);
  useEffect(() => {
    openNow.current = open;
  }, [open]);
  useEffect(
    () => () => {
      if (settleTimer.current !== null) window.clearTimeout(settleTimer.current);
      if (clickTimer.current !== null) window.clearTimeout(clickTimer.current);
    },
    [],
  );

  /** The open sheet's height (measured by the host while it is open and still). */
  const noteOpenHeight = useCallback((h: number) => {
    if (h > collapsed.current) openHeight.current = h;
  }, []);
  const range = () => Math.max(0, openHeight.current - collapsed.current);
  /** Ends a glide now; returns whether the sheet is open after it. */
  const endGlide = (): boolean => {
    const g = glide.current;
    glide.current = null;
    if (settleTimer.current !== null) window.clearTimeout(settleTimer.current);
    settleTimer.current = null;
    setSettling(false);
    setOffset(null);
    // Something else moved the sheet meanwhile (a tap on the pitch closes it): that wins.
    if (!g || openNow.current !== g.openAtStart) return openNow.current;
    setOpen(g.toOpen);
    return g.toOpen;
  };
  const finish = (toOpen: boolean) => {
    press.current = null;
    // A click right after the release is the drag's own (on the button under the finger), not a tap.
    if (clickTimer.current !== null) window.clearTimeout(clickTimer.current);
    clickTimer.current = window.setTimeout(() => {
      clickTimer.current = null;
      justDragged.current = false;
    }, 0);
    if (reducedMotion) {
      setOpen(toOpen);
      setOffset(null);
      return;
    }
    // Glide to the end position, then switch the state (the row replaces the pushed-down sheet).
    glide.current = { toOpen, openAtStart: openNow.current };
    setSettling(true);
    setOffset(toOpen ? 0 : range());
    if (settleTimer.current !== null) window.clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(endGlide, SHEET_SETTLE_MS);
  };

  return {
    offset,
    settling,
    noteOpenHeight,
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      // A new press during the glide ends it at once (a quick second swipe is not dropped).
      const startOpen = glide.current ? endGlide() : open;
      const now = { y: e.clientY, t: e.timeStamp };
      press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, fromOpen: startOpen, dragging: false, last: now, prev: now };
      justDragged.current = false;
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const p = press.current;
      if (!p || p.id !== e.pointerId) return;
      const dy = e.clientY - p.y;
      if (!p.dragging) {
        // A press that goes sideways first is a swipe in a row (PeekRow scrolls it), never a drag.
        const dx = e.clientX - p.x;
        if (Math.abs(dx) >= DRAG_SLOP_PX && Math.abs(dx) > Math.abs(dy)) {
          press.current = null;
          return;
        }
        // Only a move towards the other state starts a drag (an open sheet goes down, the row goes up).
        if (Math.abs(dy) < DRAG_SLOP_PX || (p.fromOpen ? dy < 0 : dy > 0)) return;
        p.dragging = true;
        justDragged.current = true;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        if (!p.fromOpen) setOpen(true);
      }
      p.prev = p.last;
      p.last = { y: e.clientY, t: e.timeStamp };
      const r = range();
      setOffset(Math.min(r, Math.max(0, (p.fromOpen ? 0 : r) + dy)));
    },
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
      const p = press.current;
      if (!p || p.id !== e.pointerId) return;
      if (!p.dragging) {
        press.current = null;
        return;
      }
      const r = range();
      const dy = e.clientY - p.y;
      const at = Math.min(r, Math.max(0, (p.fromOpen ? 0 : r) + dy));
      // The finger's speed over its last move (px per ms, + is down); a finger that rested before lifting has none.
      const dt = p.last.t - p.prev.t;
      const speed = dt > 0 && e.timeStamp - p.last.t < FLICK_REST_MS ? (p.last.y - p.prev.y) / dt : 0;
      const toOpen = Math.abs(speed) >= FLICK_PX_PER_MS ? speed < 0 : at < r / 2;
      finish(toOpen);
    },
    onPointerCancel: (e: React.PointerEvent<HTMLElement>) => {
      const p = press.current;
      if (!p || p.id !== e.pointerId) return;
      if (!p.dragging) {
        press.current = null;
        return;
      }
      finish(p.fromOpen);
    },
    /** Swallows the click that ends a drag (it is not a tap on the button under the finger). */
    onClickCapture: (e: React.MouseEvent) => {
      if (!justDragged.current) return;
      justDragged.current = false;
      e.stopPropagation();
      e.preventDefault();
    },
  };
}

/** A layout's small picture for the start card: the layout on a grid board, its middle in a wide frame. */
function TemplateThumb({ id, court }: { id: FormationId; court: GameType }) {
  const [ref, size] = useElementSize<HTMLSpanElement>();
  const w = size.w || 150;
  const h = Math.round(w * 0.46);
  return (
    <span ref={ref} className="drill-pic relative block w-full overflow-hidden" style={{ height: h }} aria-hidden="true" data-court={court}>
      <span className="absolute left-0" style={{ top: -(w - h) / 2 }}>
        <FormationPreview id={id} width={w} court={court} />
      </span>
    </span>
  );
}

/** The chalk tiles' line pictures (as the owner's sheet draws them: thin white lines). */
function TileIcon({ tool }: { tool: DiagramTool }) {
  const p = { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: '#e2e8f0', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;
  switch (tool) {
    case 'pass':
      return (
        <svg {...p}>
          <path d="M5 19 L18 6" />
          <path d="M10 6 H18 V14" />
        </svg>
      );
    case 'drib':
      return (
        <svg {...p}>
          <path d="M3 15c1.5-2.6 3-2.6 4.5 0s3 2.6 4.5 0 3-2.6 4.5 0" />
          <path d="M15 9h5.5v5.5" />
        </svg>
      );
    case 'run':
      return (
        <svg {...p} strokeDasharray="3 2.6">
          <path d="M5 19 L18 6" />
          <path d="M11 6 H18 V13" strokeDasharray="none" />
        </svg>
      );
    case 'long':
      // A long ball: a high curve.
      return (
        <svg {...p}>
          <path d="M4 20 Q6 4 19 6" />
          <path d="M13.5 3.5 L19 6 L15 10.5" />
        </svg>
      );
    case 'shot':
      // A shot: a thick line into a goal.
      return (
        <svg {...p}>
          <path d="M4 20 L15 9" strokeWidth={2.8} />
          <path d="M10 9 H15 V14" strokeWidth={2.4} />
          <path d="M14 3 H22 V6" strokeWidth={1.5} />
        </svg>
      );
    case 'press':
      // A press: a short thick arrow with a bar across its tip (⊣), as the board draws it.
      return (
        <svg {...p}>
          <path d="M4 18 L14 8" strokeWidth={2.6} />
          <path d="M10.5 7.5 L14.5 7.5 L14.5 11.5" strokeWidth={2.2} />
          <path d="M14 3.5 L20.5 10" strokeWidth={2.4} />
        </svg>
      );
    case 'highlight':
      // A disc with the amber highlight ring.
      return (
        <svg {...p}>
          <circle cx={12} cy={12} r={5} fill="#e2e8f0" stroke="none" />
          <circle cx={12} cy={12} r={9} stroke="#ffb224" strokeWidth={2} />
        </svg>
      );
    case 'text':
      return (
        <svg {...p}>
          <path d="M5 5 H19 M12 5 V20 M9 20 H15" />
        </svg>
      );
    case 'zone_rect':
      return (
        <svg {...p} strokeDasharray="2.6 2.2">
          <rect x={4} y={5} width={16} height={14} />
        </svg>
      );
    case 'zone_circle':
      return (
        <svg {...p} strokeDasharray="2.6 2.2">
          <circle cx={12} cy={12} r={8} />
        </svg>
      );
    case 'zone_line':
      return (
        <svg {...p} strokeDasharray="2.6 2.2">
          <path d="M12 3 V21" />
        </svg>
      );
    case 'pen':
      return (
        <svg {...p}>
          <path d="M3 17 C6 9, 9 19, 12 13 S18 6, 21 10" />
        </svg>
      );
    default:
      return null;
  }
}

/** Valmis in the bar: the orange pill with its word (DONE_CLASS); in the tightest bar a round ✓ instead. */
const DONE_CLASS = 's1-primary flex h-[44px] flex-shrink-0 items-center justify-center gap-[5px] whitespace-nowrap rounded-full pl-[11px] pr-[14px] text-[15px] font-bold';

/** How the bar fits (owner r6d): the phases as numbers, the inactive ones as dots, or dots and a round Valmis. */
export type CapsuleMode = 'numbers' | 'dots' | 'tight';

/**
 * The bar's look for the room it has (px): `room` = the capsule's room with Valmis showing its word,
 * `numbersW` / `dotsW` = what the capsule takes with numbers / with dots. Numbers while they fit, then
 * dots, and only if even the dots do not fit (a large system font) Valmis turns into a round ✓.
 * Unmeasured (0): numbers.
 */
export function capsuleMode(room: number, numbersW: number, dotsW: number): CapsuleMode {
  if (!(room > 0) || !(numbersW > 0)) return 'numbers';
  if (numbersW <= room + 0.5) return 'numbers';
  if (dotsW <= room + 0.5) return 'dots';
  return 'tight';
}

const widthOf = (el: Element | null | undefined): number => (el ? el.getBoundingClientRect().width : 0);

/**
 * Measures the bar (ResizeObserver: the phone turned, the system font changed, a phase added) and says
 * how it fits (capsuleMode). The measuring copies in `measureRef` hold the capsule with numbers, with
 * dots, and the Valmis pill; `roomRef` is the capsule's room as it is now (a round Valmis gives it more,
 * so that is taken back out: the choice never depends on itself and never flickers).
 */
function useCapsuleMode(
  active: boolean,
  roomRef: React.RefObject<HTMLDivElement | null>,
  doneRef: React.RefObject<HTMLButtonElement | null>,
  measureRef: React.RefObject<HTMLDivElement | null>,
  key: string,
): CapsuleMode {
  const [mode, setMode] = useState<CapsuleMode>('numbers');
  useLayoutEffect(() => {
    if (!active) return;
    const room = roomRef.current;
    const measure = measureRef.current;
    if (!room || !measure) return;
    const read = () => {
      const [numbers, dots, done] = Array.from(measure.children);
      const doneNow = widthOf(doneRef.current);
      const doneFull = widthOf(done);
      // The room as if Valmis showed its word (a round one left more of it to the capsule).
      const full = widthOf(room) - Math.max(0, doneFull - doneNow);
      const next = capsuleMode(full, widthOf(numbers), widthOf(dots));
      setMode((m) => (m === next ? m : next));
    };
    read();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(read) : null;
    ro?.observe(room);
    ro?.observe(measure);
    window.addEventListener('resize', read);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', read);
    };
  }, [active, roomRef, doneRef, measureRef, key]);
  return mode;
}

/**
 * The phase capsule (#33; owner-approved r6d): play | the phases | "+" in one capsule. A number shows
 * that phase for editing; "+" adds a copy of the phase shown after it and is pinned at the capsule's
 * end - it never scrolls away (gone only at DIAGRAM_FRAMES_MAX phases); play previews the movement
 * (it needs two phases; left out where the phone asks for reduced motion). `compact`: the inactive
 * phases are dots and the active one a numbered amber pill (the bar measures which fits:
 * useCapsuleMode); if even the dots do not fit, they scroll with the active one kept in view. Moving
 * and deleting a phase are in the "..." menu. `measure`: an unseen copy for the measuring (no ids).
 */
function PhaseCapsule({
  t,
  count,
  frame,
  previewing,
  canPlay,
  showPlay,
  onFrame,
  onAdd,
  onPlay,
  compact,
  phaseMenuOpen = false,
  measure = false,
  concept = false,
}: {
  t: T;
  count: number;
  frame: number;
  previewing: boolean;
  canPlay: boolean;
  showPlay: boolean;
  onFrame: (index: number) => void;
  onAdd: () => void;
  onPlay: () => void;
  compact: boolean;
  /** The active phase's menu is open (its number ringed). */
  phaseMenuOpen?: boolean;
  measure?: boolean;
  /** Concept mode: "+" starts the new step where this one's arrows end (addConceptFrame). */
  concept?: boolean;
}) {
  const cellsRef = useRef<HTMLDivElement>(null);
  // The active phase scrolled into view (only where even the dots do not fit).
  useLayoutEffect(() => {
    const cells = cellsRef.current;
    if (measure || !cells) return;
    const on = cells.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!on) return;
    const left = on.offsetLeft;
    const right = left + on.offsetWidth;
    if (left < cells.scrollLeft) cells.scrollLeft = Math.max(0, left - 4);
    else if (right > cells.scrollLeft + cells.clientWidth) cells.scrollLeft = right - cells.clientWidth + 4;
  }, [frame, count, compact, measure]);
  const id = (testId: string) => (measure ? undefined : testId);
  const playLabel = previewing ? t('training.phases.pause', 'Pause') : t('training.phases.play', 'Play');
  const addLabel = concept
    ? t('training.phases.addConcept', 'Add the next step: the players and the ball move to the arrow ends')
    : t('training.phases.add', 'Add a phase (a copy of phase {{n}})', { n: frame + 1 });
  const amber = 'bg-[linear-gradient(180deg,#ffc64f,#ff9a1f)] text-on-action shadow-[inset_0_1px_0_rgb(255_255_255/0.5)]';
  return (
    <div
      role={measure ? undefined : 'group'}
      aria-label={measure ? undefined : t('training.phases.label', 'Phases')}
      // U15: a drag on the board that slides over the capsule never selects its text.
      className="flex h-[44px] min-w-0 max-w-full flex-shrink select-none items-center rounded-full bg-white/[0.07] p-[3px]"
      data-testid={id('diagram-frames')}
      data-compact={compact ? 'true' : undefined}
    >
      {showPlay && (
        <>
          <button
            type="button"
            tabIndex={measure ? -1 : undefined}
            onClick={onPlay}
            disabled={!canPlay && !previewing}
            aria-label={playLabel}
            aria-pressed={previewing}
            title={canPlay ? playLabel : t('training.phases.playNeedsTwo', 'Add a phase to play the movement')}
            // HIT_40: a 40 px tap area around the 32 px look (final review 2026-12-25), no layout change.
            className={`relative flex h-[32px] w-[32px] flex-shrink-0 items-center justify-center rounded-full text-ink ${HIT_40} ${FLAT_DISABLED} ${BTN_FOCUS}`}
            data-testid={id('diagram-frame-play')}
          >
            {previewing ? <HiPause className="h-[18px] w-[18px]" aria-hidden="true" /> : <HiPlay className="h-[18px] w-[18px]" aria-hidden="true" />}
          </button>
          <span className="mr-0.5 h-5 w-px flex-shrink-0 bg-white/15" aria-hidden="true" />
        </>
      )}
      <div ref={cellsRef} className="no-scrollbar relative flex min-w-[32px] items-center overflow-x-auto" data-testid={id('diagram-frame-cells')}>
        {Array.from({ length: count }, (_, i) => {
          const on = i === frame;
          const dot = compact && !on;
          return (
            <button
              key={i}
              type="button"
              tabIndex={measure ? -1 : undefined}
              onClick={() => onFrame(i)}
              aria-pressed={on}
              aria-haspopup={on ? 'menu' : undefined}
              aria-expanded={on ? phaseMenuOpen : undefined}
              aria-label={on ? t('training.phases.frameMenu', 'Phase {{n}}: phase menu', { n: i + 1 }) : t('training.phases.frame', 'Phase {{n}}', { n: i + 1 })}
              className={`flex h-[34px] flex-shrink-0 items-center justify-center rounded-full text-[15px] font-bold tabular-nums ${BTN_FOCUS} ${
                dot
                  ? 'w-[11px]'
                  : on
                    ? `min-w-[30px] flex-col px-1 pt-[3px] leading-none ${compact ? 'mx-px' : ''} ${amber} ${phaseMenuOpen ? 'shadow-[inset_0_1px_0_rgb(255_255_255/0.5),0_0_0_2px_#0f172a,0_0_0_4px_rgb(255_178_36/0.55)]' : ''}`
                    : 'min-w-7 px-1 text-ink-3 hover:text-ink'
              }`}
              data-testid={id(`diagram-frame-${i + 1}`)}
              data-active={on ? 'true' : undefined}
            >
              {dot ? (
                <span className="block h-1.5 w-1.5 rounded-full bg-ink-3" aria-hidden="true" />
              ) : on ? (
                <>
                  {i + 1}
                  {/* The cue that the active number opens its menu: a small chevron inside the pill (no extra width). */}
                  <svg width={11} height={8} viewBox="0 1.5 10 6" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" className="-mt-px" aria-hidden="true">
                    <path d="m2 3.5 3 3 3-3" />
                  </svg>
                </>
              ) : (
                i + 1
              )}
            </button>
          );
        })}
      </div>
      {count < TRAINING_LIMITS.DIAGRAM_FRAMES_MAX && (
        <button
          type="button"
          tabIndex={measure ? -1 : undefined}
          onClick={onAdd}
          aria-label={addLabel}
          title={addLabel}
          className={`relative ml-[2px] flex h-[32px] w-[32px] flex-shrink-0 items-center justify-center rounded-full bg-white/[0.09] text-ink-2 hover:text-ink ${HIT_40} ${BTN_FOCUS}`}
          data-testid={id('diagram-frame-add')}
        >
          <HiPlus className="h-[18px] w-[18px]" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/** An invisible 40 px tap area around a 32 px button (the strip's play and "+"). */
const HIT_40 = "after:absolute after:-inset-1 after:content-['']";

/** The phase popover's width (px; owner-approved r15 mockup: 300, less on a narrow phone). */
const PHASE_POPOVER_W = 300;

/**
 * The active phase's menu (owner-approved r9, 2026-12-13; r15 frame): under the bar, 16 px from the left, "VAIHE n / N".
 * Monista vaihe (a copy WITH its arrows right after it; "+" makes one without arrows - in concept mode
 * one that starts where the arrows end, so Monista says nobody moves), Aiemmaksi /
 * Myöhemmäksi in one row, and the red Poista vaihe. With one phase: only Monista and a line on what two
 * phases give. The back button, Escape and a tap outside close it.
 */
function PhasePopover({
  t,
  frame,
  count,
  onClose,
  onDuplicate,
  onMove,
  onDelete,
  concept = false,
}: {
  t: T;
  frame: number;
  count: number;
  /** Concept mode: the line under Monista says how it differs from "+" (which carries the moves out). */
  concept?: boolean;
  onClose: () => void;
  onDuplicate: () => void;
  onMove: (dir: -1 | 1) => void;
  onDelete: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useModalHardwareBack(true, () => {
    onClose();
    return false;
  });
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus();
  }, []);
  const atCap = count >= TRAINING_LIMITS.DIAGRAM_FRAMES_MAX;
  const one = count <= 1;
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation?.();
    onClose();
  };
  const row = MENU_ROW;
  const half = 'flex h-11 min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[12px] bg-white/[0.08] px-2 text-[14px] font-semibold text-ink hover:bg-white/[0.12] focus:outline-none focus-visible:ring-2 focus-visible:ring-action disabled:opacity-35';
  return (
    <>
      <button type="button" aria-label={t('common.close', 'Close')} tabIndex={-1} className="fixed inset-0 z-[84] cursor-default bg-[rgb(2_6_23/0.25)]" onClick={onClose} data-testid="diagram-phase-menu-backdrop" />
      <div
        ref={ref}
        role="menu"
        aria-label={t('training.phases.frameOf', 'Phase {{n}} / {{total}}', { n: frame + 1, total: count })}
        onKeyDown={onKeyDown}
        // The editor's menu frame (owner r15): MENU_EDGE_PX from the screen's left, MENU_GAP_PX under the bar.
        className={`absolute top-full z-[85] ${MENU_FRAME}`}
        style={{ left: MENU_EDGE_PX, marginTop: MENU_GAP_PX, width: `min(${PHASE_POPOVER_W}px, calc(100% - ${2 * MENU_EDGE_PX}px))` }}
        data-testid="diagram-phase-menu"
      >
        <p className={MENU_TITLE} data-testid="diagram-phase-menu-title">
          {t('training.phases.frameOf', 'Phase {{n}} / {{total}}', { n: frame + 1, total: count })}
        </p>
        <button type="button" role="menuitem" disabled={atCap} onClick={onDuplicate} className={row} data-testid="diagram-frame-duplicate">
          <span className={MENU_ICON} aria-hidden="true">
            <HiOutlineSquare2Stack className="h-[22px] w-[22px]" />
          </span>
          <span className="flex flex-1 flex-col">
            <span>{t('training.phases.duplicate', 'Duplicate phase')}</span>
            <span className="text-[12.5px] font-medium leading-snug text-ink-3">
              {atCap
                ? t('training.phases.duplicateCap', 'At most {{max}} phases', { max: TRAINING_LIMITS.DIAGRAM_FRAMES_MAX })
                : concept
                  ? t('training.phases.duplicateSubConcept', 'the same picture with its arrows, the players and the ball where they are')
                  : t('training.phases.duplicateSub', 'a copy with its arrows, after this one')}
            </span>
          </span>
        </button>
        {one ? (
          <p className="px-2 pb-2 pt-1 text-[13px] leading-[1.4] text-ink-3" data-testid="diagram-phase-menu-one">
            {t('training.phases.oneNote', 'With two phases, ▶ plays the movement. Then you can also move and delete phases.')}
          </p>
        ) : (
          <>
            <div className="flex gap-1.5 px-0 pb-1 pt-1">
              <button type="button" role="menuitem" disabled={frame === 0} onClick={() => onMove(-1)} className={half} data-testid="diagram-frame-earlier">
                <HiOutlineArrowLeft className="h-[18px] w-[18px] flex-shrink-0" aria-hidden="true" />
                {t('training.phases.earlier', 'Earlier')}
              </button>
              <button type="button" role="menuitem" disabled={frame >= count - 1} onClick={() => onMove(1)} className={half} data-testid="diagram-frame-later">
                {t('training.phases.later', 'Later')}
                <HiOutlineArrowRight className="h-[18px] w-[18px] flex-shrink-0" aria-hidden="true" />
              </button>
            </div>
            <span className="mx-2 my-1 block h-px bg-white/10" aria-hidden="true" />
            <button type="button" role="menuitem" onClick={onDelete} className={`${row} text-loss`} data-testid="diagram-frame-delete">
              <span className={`${MENU_ICON} text-loss!`} aria-hidden="true">
                <HiOutlineTrash className="h-[22px] w-[22px]" />
              </span>
              <span className="flex-1">{t('training.phases.removeShort', 'Delete phase')}</span>
            </button>
          </>
        )}
      </div>
    </>
  );
}

/**
 * An area's name under its pictogram (owner r17: five buttons in a row). A name of more than one
 * word, or a long compound with a seam (softHyphenate: "Kahdek-/sannes"), breaks there onto two
 * short lines when it must, never inside a word; a single short word is cut with an ellipsis.
 */
function AreaLabel({ text, className = '' }: { text: string; className?: string }) {
  const shown = softHyphenate(text);
  const wraps = shown !== text || /\s/.test(text.trim());
  return (
    <span className={`max-w-full ${wraps ? `text-center leading-[1.1] ${LABEL_NO_BREAK}` : 'truncate'} ${className}`} data-testid="diagram-area-label">
      {shown}
    </span>
  );
}

/** The futsal court's floor in the area icons: the board's own futsal colour (fieldConfigs). */
const FUTSAL_FLOOR = FUTSAL_FIELD_CONFIG.style.fieldColor;

/**
 * A small picture of an area for the area chip and its menu (the pitch's
 * lines in miniature, in the board's proportions).
 */
export function AreaPictogram({ area, court = 'soccer', className }: { area: DrillDiagramArea; court?: GameType; className?: string }) {
  // r28 O11 (owner): a futsal drawing's icons are on the court's floor (the board's futsal blue), not grass.
  const grass = court === 'futsal' ? FUTSAL_FLOOR : '#2f7d3b';
  const line = { fill: 'none', stroke: '#fff', strokeWidth: 1.2, strokeOpacity: 0.9 } as const;
  const edge = { stroke: '#fff', strokeWidth: 1.2, strokeOpacity: 0.9 } as const;
  // Futsal (owner r26): the court's rounded penalty areas, no goal boxes; the grid is the same.
  if (court === 'futsal' && area === 'full') {
    return (
      <svg viewBox="0 0 32 32" className={className} aria-hidden="true" data-pictogram="full" data-court="futsal">
        <rect x={9.2} y={2} width={13.6} height={28} rx={1.5} fill={grass} {...edge} />
        <path d="M9.2 16 H22.8" {...line} />
        <circle cx={16} cy={16} r={2.6} {...line} />
        <path d="M11.8 2 A4.2 4.2 0 0 0 20.2 2 M11.8 30 A4.2 4.2 0 0 1 20.2 30" {...line} />
      </svg>
    );
  }
  if (court === 'futsal' && area === 'half') {
    return (
      <svg viewBox="0 0 32 32" className={className} aria-hidden="true" data-pictogram="half" data-court="futsal">
        <rect x={2} y={6} width={28} height={21.6} rx={1.5} fill={grass} {...edge} />
        <path d="M9.5 6 A6.5 6.5 0 0 0 22.5 6" {...line} />
        <path d="M12 27.6 A4 4 0 0 1 20 27.6" {...line} />
      </svg>
    );
  }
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
          {/* The whole pitch's outline (faint), its quarter filled: the goal end's left half (option A). */}
          <rect x={9.2} y={2} width={13.6} height={28} rx={1.5} fill="none" {...edge} strokeOpacity={0.45} />
          <path d="M9.2 16 H22.8" {...line} strokeOpacity={0.45} />
          <path d="M16 16 V30" {...line} strokeOpacity={0.45} strokeDasharray="1.6 1.4" />
          <path d="M10.7 2 H16 V16 H9.2 V3.5 A1.5 1.5 0 0 1 10.7 2 Z" fill="#4ea85a" {...edge} />
          <path d="M12.5 2 V6 H16" {...line} />
          <path d="M16 13.4 A2.6 2.6 0 0 0 13.4 16" {...line} />
        </svg>
      );
    case 'eighth':
      return (
        <svg viewBox="0 0 32 32" className={className} aria-hidden="true" data-pictogram="eighth">
          {/* The whole pitch's outline (faint), the eighth filled: the quarter's half next to the halfway line (owner r17). */}
          <rect x={9.2} y={2} width={13.6} height={28} rx={1.5} fill="none" {...edge} strokeOpacity={0.45} />
          <path d="M9.2 16 H22.8" {...line} strokeOpacity={0.45} />
          <path d="M16 2 V30" {...line} strokeOpacity={0.45} strokeDasharray="1.6 1.4" />
          <path d="M9.2 9 H16 V16 H9.2 Z" fill="#4ea85a" {...edge} />
          <path d="M16 13.4 A2.6 2.6 0 0 0 13.4 16" {...line} />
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

/** The menus' frame (owner r15): one look for every menu of the editor. */
const MENU_FRAME =
  'flex flex-col overflow-y-auto rounded-[18px] bg-[#111a2e] p-2 shadow-[inset_0_1px_0_rgb(255_255_255/0.08),0_0_0_1px_rgb(255_255_255/0.06),0_18px_40px_-12px_rgb(2_6_23/0.85)]';
/** A menu's caps title (12 px, ink-3), its text 16 px from the menu's edge. */
const MENU_TITLE = 'px-2 pb-1 pt-2 text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3';
/** A menu row: at least 44 px, its icon in a 28 px column, the text 16 px from the menu's edge. */
const MENU_ROW =
  'flex min-h-11 w-full items-center gap-3 rounded-[12px] px-2 py-1.5 text-left text-[15px] font-semibold text-ink hover:bg-white/[0.06] focus:bg-white/[0.08] focus:outline-none disabled:opacity-35';
/** A menu row's icon column. */
const MENU_ICON = 'flex w-7 flex-shrink-0 justify-center text-ink-2';
/** Menus keep this far from the screen's sides and from the button they open from (owner r15, px). */
const MENU_EDGE_PX = 16;
const MENU_GAP_PX = 8;

/**
 * Where a menu goes (owner r15): MENU_EDGE_PX from the screen's side it is aligned to, as wide as
 * asked but never closer than MENU_EDGE_PX to either side, and MENU_GAP_PX above (up) or below its
 * button - never over it. Its height is what is left to the screen's edge (it scrolls beyond that).
 */
export function menuPlace(
  trigger: { top: number; bottom: number },
  screen: { w: number; h: number },
  opts: { align: 'start' | 'end'; up: boolean; width: number },
): React.CSSProperties {
  const width = Math.max(0, Math.min(opts.width, screen.w - 2 * MENU_EDGE_PX));
  const side = opts.align === 'end' ? { right: MENU_EDGE_PX } : { left: MENU_EDGE_PX };
  const room = opts.up ? trigger.top - MENU_GAP_PX - MENU_EDGE_PX : screen.h - trigger.bottom - MENU_GAP_PX - MENU_EDGE_PX;
  const maxHeight = Math.max(120, Math.min(room, 640));
  return opts.up
    ? { ...side, width, bottom: Math.round(screen.h - trigger.top + MENU_GAP_PX), maxHeight }
    : { ...side, width, top: Math.round(trigger.bottom + MENU_GAP_PX), maxHeight };
}

/**
 * A menu of the editor (#22; frame r15): the area choices and the "..." actions, "Koko ja viivat",
 * the selection's "…". On the body (over the full screen's layer, never cut by a scrolling panel),
 * placed by menuPlace. Touch-friendly rows (44 px); the keyboard moves with the arrow keys, Home /
 * End; Escape closes it and puts focus back on its button (without reaching the drill editor or the
 * full screen underneath); Tab or a tap outside closes it; the phone's back closes only it.
 */
function BarMenu({
  label,
  onClose,
  triggerRef,
  align,
  up = false,
  width = 300,
  testId,
  children,
}: {
  label: string;
  onClose: () => void;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  align: 'start' | 'end';
  /** Opens upwards (from a panel at the bottom). */
  up?: boolean;
  /** The width asked for (px); at most the screen less MENU_EDGE_PX on each side. */
  width?: number;
  testId: string;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  useModalHardwareBack(true, () => {
    onClose();
    return false;
  });
  // Placed from its button before it is painted (the button is in the DOM, the menu on the body).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = triggerRef.current?.getBoundingClientRect();
    const place = menuPlace(r ?? { top: 0, bottom: 0 }, { w: window.innerWidth, h: window.innerHeight }, { align, up, width });
    for (const k of ['left', 'right', 'top', 'bottom', 'width', 'maxHeight'] as const) {
      const v = place[k];
      el.style[k] = typeof v === 'number' ? `${v}px` : '';
    }
    el.style.visibility = '';
  }, [triggerRef, align, up, width]);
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
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="font-ui text-ink antialiased">
      <button type="button" aria-label={t('common.close', 'Close')} tabIndex={-1} className="fixed inset-0 z-[84] cursor-default" onClick={onClose} data-testid={`${testId}-backdrop`} />
      <div
        ref={ref}
        role="menu"
        aria-label={label}
        onKeyDown={onKeyDown}
        className={`fixed z-[85] gap-0.5 ${MENU_FRAME}`}
        style={{ visibility: 'hidden' }}
        data-testid={testId}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

/**
 * The pen's colour (white / yellow / red) and width (thin / thick): in the open
 * sheet while the pen is on, and for a selected stroke. One row: three 44 px
 * swatches and two chips fit a 360 px phone.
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
        {PEN_PICKER_COLORS.map((c) => {
          const on = (value.color === 'yellow' ? 'white' : value.color) === c;
          return (
            <button
              key={c}
              type="button"
              aria-pressed={on}
              aria-label={colorLabel(t, c)}
              onClick={() => onPick({ color: c })}
              className={`flex h-11 w-11 items-center justify-center rounded-full border-2 ${on ? 'border-white' : 'border-white/15'} ${BTN_FOCUS}`}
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

/** What a selected item is called (the selection editor's name, the tip "Pelaaja 9 · vedä siirtääksesi"). */
function itemName(t: T, diagram: DrillDiagram, ref: DiagramItemRef, concept?: boolean): string {
  switch (ref.list) {
    case 'players': {
      const p = diagram.players[ref.index];
      const teamTool: DiagramTool = p.side === 'A' ? 'playerA' : p.side === 'B' ? 'playerB' : 'playerN';
      return p.label ? t('training.diagram.selPlayer', 'Player {{n}}', { n: p.label }) : toolLabel(t, p.gk ? (p.side === 'B' ? 'gkB' : 'gkA') : teamTool, undefined, concept);
    }
    case 'objects':
      return toolLabel(t, diagram.objects[ref.index].type, courtOf(diagram));
    case 'arrows':
      return toolLabel(t, diagram.arrows[ref.index].kind, undefined, concept);
    case 'zones': {
      const z = diagram.zones[ref.index];
      return toolLabel(t, z.kind === 'line' ? 'zone_line' : z.kind === 'circle' ? 'zone_circle' : 'zone_rect');
    }
    case 'texts':
      return toolLabel(t, 'text');
    case 'drawings':
      return toolLabel(t, 'pen');
  }
}

/** How long a refused turn's note stays (ms). */
const TRANSFORM_NOTICE_MS = 3500;

/** "Peilaa": two halves facing across a dashed middle line. */
function MirrorIcon() {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0" aria-hidden="true">
      <path d="M12 3v18" strokeDasharray="2 2.2" />
      <path d="M9 6 3 18h6Z" />
      <path d="M15 6l6 12h-6Z" />
    </svg>
  );
}

/** The panels' round buttons (44 px): − / +, copy, "…", delete, the lock, close. */
const SEL_ROUND = `flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full disabled:opacity-35 ${BTN_FOCUS}`;
/** A team swatch (44 px, the disc inside): the team in use has the amber ring. */
const swatchClass = (on: boolean) =>
  `flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full ${BTN_FOCUS} ${on ? 'bg-action/[0.14] shadow-[0_0_0_2px_var(--color-action)]' : ''}`;
/** A selection panel row (r15): 44 px controls, 16 px from the screen's sides. */
const SEL_ROW = 'flex min-h-11 min-w-0 items-center gap-2 px-4';
/** "90°" / "Peilaa" on the action row: an icon and a short word. */
const TRANSFORM_CHIP = `${chipStyle} min-h-11! h-11 flex-shrink-0 gap-1.5! pl-3! pr-3.5! font-semibold! text-ink!`;

/**
 * A segmented choice across the whole row (r15): the zone's Vaalea | Tumma, the arrow's kind. The
 * chosen part is raised; every part is a 44 px target.
 */
function Segmented<K extends string>({
  label,
  options,
  value,
  onPick,
  testId,
}: {
  label: string;
  options: readonly { key: K; label: string; testId: string }[];
  value: K;
  onPick: (key: K) => void;
  testId?: string;
}) {
  return (
    <div role="group" aria-label={label} className="flex h-11 min-w-0 flex-1 rounded-full bg-black/30 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]" data-testid={testId}>
      {options.map((o) => {
        const on = o.key === value;
        return (
          <button
            key={o.key}
            type="button"
            aria-pressed={on}
            onClick={() => onPick(o.key)}
            className={`h-11 min-w-0 flex-1 truncate rounded-full border-[3px] border-transparent bg-clip-padding px-2 text-[14px] font-semibold ${BTN_FOCUS} ${
              on ? 'bg-[linear-gradient(180deg,#2a3854,#1e293b)] text-ink shadow-[inset_0_1px_0_rgb(255_255_255/0.12),0_2px_6px_-2px_rgb(2_6_23/0.75)]' : 'text-ink-3'
            }`}
            data-testid={o.testId}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The one title row of every bottom panel (owner r16, 2026-12-14; r15's model without the hint line):
 * the picture and the name on the left - or, for several, the amber "{n} valittu" chip - and two
 * controls on the right (tools: "?" and the chevron; a selection: the lock and ×). The row is
 * SHEET_TITLE_PX (32 px) tall; the controls keep their 44 x 44 px targets, reaching 6 px above and
 * below it. How-to help lives behind "?" (the guide); passing notes show as the editor's toast.
 */
function PanelHeader({
  glyph,
  name,
  count,
  right,
  testId,
  nameTestId,
  countTestId,
  textHidden = false,
}: {
  glyph?: React.ReactNode;
  name?: string;
  count?: string;
  right: React.ReactNode;
  testId?: string;
  nameTestId?: string;
  countTestId?: string;
  /** The name is said elsewhere (the tools: the board's live hint). */
  textHidden?: boolean;
}) {
  return (
    <div className="flex items-center gap-2 pr-1" style={{ height: SHEET_TITLE_PX, paddingLeft: PANEL_SIDE_PX }} data-testid={testId}>
      {glyph && (
        <span className="-ml-0.5 flex h-8 w-7 flex-shrink-0 items-center justify-center" aria-hidden="true">
          {glyph}
        </span>
      )}
      <div className="flex min-w-0 flex-1 items-center gap-2" aria-hidden={textHidden || undefined} data-testid={nameTestId}>
        {count && (
          <span
            className="flex h-[26px] flex-shrink-0 items-center rounded-full bg-action px-[11px] text-[14px] font-bold tabular-nums text-on-action shadow-[0_2px_6px_-2px_rgb(2_6_23/0.75)]"
            data-testid={countTestId}
          >
            {count}
          </span>
        )}
        {name && <span className="truncate text-[16px] font-bold leading-5 tracking-[-0.005em] text-ink">{name}</span>}
      </div>
      {/* 44 px targets on a 32 px row: they reach 6 px over its top and bottom. */}
      <div className="-my-1.5 flex h-11 flex-shrink-0 items-center">{right}</div>
    </div>
  );
}

/**
 * A passing note over the board, just above the bottom panel (owner r16: the panels have no hint line):
 * a refused turn, "the board is full". Read out when it appears.
 */
function EditorToast({ text, tone, bottom }: { text: string; tone: 'loss' | 'action'; bottom: number }) {
  return (
    <div
      role="status"
      className={`pointer-events-none absolute left-1/2 z-[7] max-w-[calc(100%-32px)] -translate-x-1/2 rounded-full px-4 py-2 text-center text-[14px] font-semibold leading-5 shadow-[0_6px_18px_-6px_rgb(2_6_23/0.9)] ${
        tone === 'loss' ? 'text-loss' : 'text-action'
      }`}
      style={{ bottom, background: 'rgba(11,18,34,0.94)', border: '1px solid rgba(255,255,255,0.12)' }}
      data-testid="diagram-toast"
    >
      {text}
    </div>
  );
}

/**
 * The selection panel (owner-approved r15, 2026-12-14). The title row as every panel's (PanelHeader):
 * the item's picture and name - "{n} valittu" for several - with the lock (Lukitse) and × on the
 * right; × is the only way to close, and it also ends "select several". Then the item's own rows
 * (its team and number, its kind, its shading, its text, its colours, Riviin / Jonoon / Tasavälein),
 * and last, always one action row: the turns (90°, Peilaa) on the left - or, when nothing can be
 * turned, the size − / % / + (a tap on the percentage puts it back to 100 %) - and Kopioi, "…" (Tuo
 * eteen, Vie taakse) and Poista on the right. With a turn AND a size, the size is a row of its own.
 * A locked selection has only the title and Kopioi / … / Poista. The board slides up so the
 * selection is never under the panel (selectionLift).
 */
function SelectionPanel({
  t,
  state,
  dispatch,
  turned,
  onClose,
  onMore,
  moreOpen,
  moreRef,
  onNotice,
}: {
  t: T;
  state: ReturnType<typeof initialEditorState>;
  dispatch: React.Dispatch<Parameters<typeof diagramEditorReducer>[1]>;
  /** The display is turned (a half pitch): the screen's left-right is the board's up-down. */
  turned: boolean;
  /** × : the selection closes (and "select several" ends). */
  onClose: () => void;
  /** "…" on the action row: Tuo eteen / Vie taakse. */
  onMore: () => void;
  moreOpen: boolean;
  moreRef: React.RefObject<HTMLButtonElement | null>;
  /** A passing note (a refused turn) for the editor's toast; null clears it. */
  onNotice: (text: string | null) => void;
}) {
  const { diagram, selected, multi } = state;
  /** Concept mode: only what a concept stores (no numbers, sizes, locks, colours or a neutral side). */
  const conceptMode = !!state.concept;
  // Turn / mirror as one piece (owner r6d): offered for a group, an arrow, an area or a pen stroke - a
  // single player or cone would not change. One player turns too when it takes its arrows / ball
  // along (selectionCompanions).
  const transformable =
    unlockedRefs(diagram, selected).length > 0 &&
    (selected.length > 1 ||
      selected.some((r) => r.list === 'arrows' || r.list === 'zones' || r.list === 'drawings') ||
      selectionCompanions(diagram, selected).whole.length > 0);
  // Riviin / Jonoon as the screen shows them (owner r11): on a turned display the board's rows run
  // down the screen, so "in a row" (side by side on the screen) is the board's column, and back.
  const align = (how: 'row' | 'column') =>
    dispatch({ type: 'align', how: turned ? (how === 'row' ? 'column' : 'row') : how });
  const transform = (how: 'rotate' | 'mirror') => {
    // "Mirror" flips the screen's left and right: on a turned display that is the board's up and down.
    const boardHow: SelectionTransform = how === 'rotate' ? 'rotate' : turned ? 'mirrorY' : 'mirrorX';
    const result = transformSelection(diagram, selected, boardHow);
    if (result.ok) {
      onNotice(null);
      dispatch({ type: 'transform', how: boardHow });
    } else if (result.reason === 'tooBig') {
      // A short note when a turn is refused (it would not fit on the pitch): the editor's toast.
      onNotice(t('training.diagram.turnTooBig', 'Turned, it would not fit on the field.'));
    }
  };
  const only = selected.length === 1 ? selected[0] : null;
  const players = selected.filter((r) => r.list === 'players');
  const pointItems = selected.filter((r) => r.list === 'players' || r.list === 'objects' || r.list === 'texts');
  // Lukitse (owner r14): what is locked is not turned or resized; the toggle locks or frees them all.
  const free = unlockedRefs(diagram, selected);
  const allLocked = selected.length > 0 && free.length === 0;
  // A single goal, a text (owner r15: the same "90°" chip; the separate turn icon is gone).
  const rotatable = free.some((r) => isRotatable(diagram, r));
  const canTurn = transformable || rotatable;
  const player = only?.list === 'players' ? diagram.players[only.index] : null;
  /** Concept mode: the player has its highlight ring in the step shown. */
  const highlighted = !!player && !!state.doc.stepNotes?.[state.frame]?.highlights?.includes(player.id);
  const object = only?.list === 'objects' ? diagram.objects[only.index] : null;
  const arrow = only?.list === 'arrows' ? diagram.arrows[only.index] : null;
  const zone = only?.list === 'zones' ? diagram.zones[only.index] : null;
  const text = only?.list === 'texts' ? diagram.texts[only.index] : null;
  const drawing = only?.list === 'drawings' ? (diagram.drawings ?? [])[only.index] : null;
  const colouredObjects = selected.filter((r) => r.list === 'objects' && COLOURED_OBJECTS.includes(diagram.objects[r.index].type as DrillObjectType));
  // Players, things and (owner r11) texts have their own size (the first one's is shown; − / + step each from its own).
  const sizable = conceptMode ? [] : free.filter((r) => r.list === 'players' || r.list === 'objects' || r.list === 'texts');
  const sizes = sizable.map((r) =>
    ownScale(r.list === 'players' ? diagram.players[r.index] : r.list === 'objects' ? diagram.objects[r.index] : diagram.texts[r.index]),
  );
  const shownSize = sizes[0] ?? 1;
  const steps = ITEM_SCALE_STEPS as readonly number[];
  const sizeMin = steps[0];
  const sizeMax = steps[steps.length - 1];
  const nextNumber = Math.min(TRAINING_LIMITS.DIAGRAM_ORDER_MAX, Math.max(0, ...diagram.arrows.map((a) => a.n ?? 0)) + 1);
  const label = (key: string, fallback: string, opts?: Record<string, unknown>) => t(`training.diagram.${key}`, fallback, opts ?? {});
  const FIELD = `${inlineFieldStyle} min-h-11! min-w-0`;
  const countText = label('selectedCount', '{{n}} selected', { n: selected.length });
  const percent = label('itemSizeValue', '{{n}}%', { n: Math.round(shownSize * 100) });
  const title = only ? itemName(t, diagram, only, conceptMode) : countText;

  // ---- the title row ----
  let glyph: React.ReactNode = null;
  if (player) {
    glyph = (
      <svg width={24} height={24} viewBox="-14 -14 28 28" aria-hidden="true">
        <PlayerShape r={11} fill={teamHex(diagram, player.side)} gk={!!player.gk} neutral={player.side === 'N'} />
      </svg>
    );
  } else if (object) glyph = <HeadObjectGlyph type={object.type} color={object.color} id="diagram-selection-glyph" />;
  else if (arrow) glyph = <TileIcon tool={arrow.kind} />;
  else if (zone) glyph = <TileIcon tool={zone.kind === 'line' ? 'zone_line' : zone.kind === 'circle' ? 'zone_circle' : 'zone_rect'} />;
  else if (text) glyph = <TileIcon tool="text" />;
  else if (drawing) glyph = <TileIcon tool="pen" />;
  const lockLabel = label('lock', 'Lock');
  const header = (
    <PanelHeader
      glyph={glyph}
      // "Select several" keeps its "{n} valittu" chip, one item too (owner r16).
      name={only && !multi ? title : undefined}
      count={only && !multi ? undefined : countText}
      testId="diagram-selection-head"
      nameTestId="diagram-selection-name"
      countTestId="diagram-multi-count"
      textHidden
      right={
        <>
          {!conceptMode && (
            <button
              type="button"
              aria-pressed={allLocked}
              aria-label={lockLabel}
              title={lockLabel}
              onClick={() => dispatch({ type: 'lock', on: !allLocked })}
              className={`${SEL_ROUND} ${allLocked ? 'bg-action text-on-action' : 'text-ink-3 hover:text-ink'}`}
              data-testid="diagram-lock"
            >
              {allLocked ? <HiOutlineLockClosed className="h-5 w-5" aria-hidden="true" /> : <HiOutlineLockOpen className="h-5 w-5" aria-hidden="true" />}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={label('deselect', 'Close the selection')}
            title={label('deselect', 'Close the selection')}
            className={`${SEL_ROUND} text-ink-3 hover:text-ink`}
            data-testid="diagram-done"
          >
            <HiXMark className="h-[22px] w-[22px]" aria-hidden="true" />
          </button>
        </>
      }
    />
  );

  // ---- the item's own rows ----
  const rows: React.ReactNode[] = [];
  if (!allLocked) {
    if (player) {
      const teamOf = (side: 'A' | 'B' | 'N'): DiagramTool => (side === 'A' ? 'playerA' : side === 'B' ? 'playerB' : 'playerN');
      rows.push(
        // With large text the No. field wraps under the swatches instead of running off the screen.
        <div key="player" className={`${SEL_ROW} flex-wrap gap-y-2`}>
          <div role="group" aria-label={label('team', 'Team')} className="flex items-center gap-1" data-testid="diagram-player-team">
            {(conceptMode ? (['A', 'B'] as const) : (['A', 'B', 'N'] as const)).map((side) => (
              <button
                key={side}
                type="button"
                aria-pressed={player.side === side}
                aria-label={toolLabel(t, teamOf(side), undefined, conceptMode)}
                title={toolLabel(t, teamOf(side), undefined, conceptMode)}
                onClick={() => dispatch({ type: 'setPlayer', patch: { side } })}
                className={swatchClass(player.side === side)}
                data-testid={`diagram-player-side-${side}`}
              >
                <svg width={30} height={30} viewBox="-14 -14 28 28" aria-hidden="true">
                  <PlayerShape r={11} fill={teamHex(diagram, side)} neutral={side === 'N'} />
                </svg>
              </button>
            ))}
            <button
              type="button"
              aria-pressed={!!player.gk}
              aria-label={label('goalkeeper', 'Goalkeeper')}
              title={label('goalkeeper', 'Goalkeeper')}
              onClick={() => dispatch({ type: 'setPlayer', patch: { gk: !player.gk } })}
              className={swatchClass(!!player.gk)}
              data-testid="diagram-player-gk"
            >
              <svg width={30} height={30} viewBox="-14 -14 28 28" aria-hidden="true">
                <PlayerShape r={11} fill={teamHex(diagram, player.side === 'B' ? 'B' : 'A')} gk />
              </svg>
            </button>
          </div>
          {conceptMode && (
            <button
              type="button"
              aria-pressed={highlighted}
              onClick={() => dispatch({ type: 'highlight', id: player.id })}
              className={`ml-auto flex min-h-11 flex-shrink-0 items-center gap-2 rounded-full px-3 text-[14px] font-semibold ${BTN_FOCUS} ${
                highlighted ? 'bg-white/[0.08] text-action ring-2 ring-inset ring-action' : 'bg-black/30 text-ink-2'
              }`}
              data-testid="diagram-player-highlight"
            >
              <TileIcon tool="highlight" />
              {t('playbook.steps.tool.highlight', 'Highlight')}
            </button>
          )}
          {!conceptMode && (
            <label className="ml-auto flex h-11 w-[72px] flex-shrink-0 items-center gap-1.5 rounded-[12px] bg-black/30 px-2.5 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.14)] focus-within:ring-2 focus-within:ring-action">
              <span className="text-[11px] font-semibold text-ink-3">{label('playerLabelPlaceholder', 'No.')}</span>
              <input
                type="text"
                value={player.label ?? ''}
                maxLength={TRAINING_LIMITS.DIAGRAM_LABEL_MAX}
                onChange={(e) => dispatch({ type: 'setPlayer', patch: { label: e.target.value } })}
                aria-label={label('playerLabel', 'Number or letter')}
                className="h-10 w-full min-w-0 bg-transparent text-[17px] font-bold tabular-nums text-ink focus:outline-none"
                data-testid="diagram-player-label-input"
              />
            </label>
          )}
        </div>,
      );
    } else if (object?.type === 'coach') {
      rows.push(
        <div key="coach" className={SEL_ROW}>
          <input
            type="text"
            value={object.label ?? ''}
            maxLength={TRAINING_LIMITS.DIAGRAM_TAG_MAX}
            onChange={(e) => dispatch({ type: 'setObject', patch: { label: e.target.value } })}
            placeholder={label('coachTagPlaceholder', 'Coach name')}
            aria-label={label('coachTag', 'Name tag')}
            className={`${FIELD} flex-1`}
            data-testid="diagram-coach-tag-input"
          />
        </div>,
      );
    } else if (object?.type === 'goal' && courtOf(diagram) !== 'futsal') {
      // The goal's size (owner r17): juniors play with portable goals. A goal saved before r17 has no
      // size and draws full-size, so "Täysikokoinen" shows chosen for it. Futsal has one goal, the
      // 3 x 2 m futsal goal (owner r18): no choice there.
      const current = object.goalSize ?? 'full';
      rows.push(
        <div key="goal-size" role="group" aria-label={label('goalSize', 'Goal size')} className="flex gap-1.5 px-4" data-testid="diagram-goal-size">
          {GOAL_SIZES.map((size) => {
            const on = current === size;
            const name = label(`goalSizeName.${size}`, GOAL_SIZE_FALLBACK[size][0]);
            const dims = label(`goalSizeDims.${size}`, GOAL_SIZE_FALLBACK[size][1]);
            return (
              <button
                key={size}
                type="button"
                aria-pressed={on}
                aria-label={`${name} ${dims}`}
                onClick={() => dispatch({ type: 'setObject', patch: { goalSize: size } })}
                className={`flex min-h-[52px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-[12px] px-1 ${BTN_FOCUS} ${
                  on ? 'bg-white/[0.08] text-action ring-2 ring-inset ring-action' : 'bg-black/30 text-ink-2'
                }`}
                data-testid={`diagram-goal-size-${size}`}
              >
                <span className={`max-w-full text-center text-[13.5px] font-semibold leading-tight ${LABEL_NO_BREAK}`}>{softHyphenate(name)}</span>
                <span className={`max-w-full truncate text-[11.5px] font-medium tabular-nums leading-tight ${on ? 'text-action/80' : 'text-ink-3'}`}>{dims}</span>
              </button>
            );
          })}
        </div>,
      );
    } else if (arrow) {
      rows.push(
        conceptMode ? (
          // A concept's six arrows: three a row (the tool row's order), each name whole at 360 px.
          <div key="kind" role="group" aria-label={label('arrowKind', 'Arrow')} className="grid grid-cols-3 gap-1.5 px-4" data-testid="diagram-arrow-kinds">
            {CONCEPT_ARROW_ORDER.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={arrow.kind === k}
                onClick={() => dispatch({ type: 'setArrow', patch: { kind: k } })}
                className={`min-h-11 min-w-0 rounded-[12px] px-1 text-center text-[14px] font-semibold leading-tight ${BTN_FOCUS} ${
                  arrow.kind === k ? 'bg-white/[0.08] text-action ring-2 ring-inset ring-action' : 'bg-black/30 text-ink-2'
                }`}
                data-testid={`diagram-arrow-kind-${k}`}
              >
                {toolLabel(t, k, undefined, true)}
              </button>
            ))}
          </div>
        ) : (
          <div key="kind" className={SEL_ROW}>
            <Segmented
              label={label('arrowKind', 'Arrow')}
              value={arrow.kind}
              onPick={(k) => dispatch({ type: 'setArrow', patch: { kind: k } })}
              options={(['pass', 'run', 'drib'] as const).map((k) => ({ key: k, label: toolLabel(t, k), testId: `diagram-arrow-kind-${k}` }))}
            />
          </div>
        ),
      );
      const bent = arrow.bend !== undefined || (arrow.via?.length ?? 0) > 0;
      rows.push(
        <div key="order" className={SEL_ROW}>
          <span id="diagram-arrow-order" className="flex-shrink-0 text-[14px] font-semibold text-ink-2">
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
                className={`${SEL_ROUND} bg-white/[0.08] text-ink`}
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
                className={`${SEL_ROUND} bg-white/[0.08] text-ink`}
              >
                <HiPlus className="h-5 w-5" aria-hidden="true" />
              </button>
              <button type="button" onClick={() => dispatch({ type: 'setArrow', patch: { n: null } })} className={chipClass(false)} data-testid="diagram-arrow-number-off">
                {label('orderOff', 'No number')}
              </button>
            </div>
          )}
          {bent && (
            <button type="button" onClick={() => dispatch({ type: 'setArrow', patch: { bend: 0 } })} className={`${chipClass(false)} ml-auto`} data-testid="diagram-arrow-straighten">
              {label('straighten', 'Straighten')}
            </button>
          )}
        </div>,
      );
    } else if (zone && conceptMode) {
      // A concept's area is a plain box or ellipse (no shading or colour): where it shows, and its word.
      if (zone.kind !== 'line') {
        rows.push(
          <div key="zone-step" className={SEL_ROW}>
            <Segmented
              label={t('playbook.steps.zoneShows', 'Area shows')}
              value={zone.step ? 'step' : 'all'}
              onPick={(v) => dispatch({ type: 'setZone', patch: { step: v === 'step' } })}
              options={[
                { key: 'step' as const, label: t('playbook.steps.zoneThisStep', 'In this step'), testId: 'diagram-zone-step-this' },
                { key: 'all' as const, label: t('playbook.steps.zoneAllSteps', 'In every step'), testId: 'diagram-zone-step-all' },
              ]}
              testId="diagram-zone-step"
            />
          </div>,
          <div key="zone-label" className={SEL_ROW}>
            <input
              type="text"
              defaultValue={zone.label ?? ''}
              key={`zone-label-${only?.index}-${state.frame}`}
              maxLength={ZONE_LABEL_MAX}
              onChange={(e) => dispatch({ type: 'setZone', patch: { label: e.target.value } })}
              placeholder={t('playbook.steps.zoneLabelPlaceholder', 'Text for the area, e.g. Free space')}
              aria-label={t('playbook.steps.zoneLabel', 'Area text')}
              className={`${FIELD} flex-1`}
              data-testid="diagram-zone-label-input"
            />
          </div>,
        );
      }
    } else if (zone) {
      if (zone.kind !== 'line') {
        rows.push(
          <div key="shade" className={SEL_ROW}>
            <Segmented
              label={label('shade', 'Shading')}
              value={zone.shade === 'dark' ? 'dark' : 'light'}
              onPick={(shade) => dispatch({ type: 'setZone', patch: { shade: shade === 'light' ? null : 'dark' } })}
              options={[
                { key: 'light' as const, label: label('shadeLight', 'Light'), testId: 'diagram-zone-shade-light' },
                { key: 'dark' as const, label: label('shadeDark', 'Dark'), testId: 'diagram-zone-shade-dark' },
              ]}
            />
          </div>,
        );
      }
      rows.push(
        <div key="zone-color" className={SEL_ROW}>
          <ColorSwatches t={t} value={zone.color} onPick={(color) => dispatch({ type: 'setZone', patch: { color } })} label={label('colour', 'Colour')} testId="diagram-zone-color" />
        </div>,
      );
    } else if (text) {
      rows.push(
        <div key="text" className={SEL_ROW}>
          <input
            type="text"
            defaultValue={text.text}
            key={`text-${only?.index}`}
            maxLength={TRAINING_LIMITS.DIAGRAM_TEXT_MAX}
            onChange={(e) => dispatch({ type: 'setText', text: e.target.value })}
            aria-label={label('textLabel', 'Text on the field')}
            className={`${FIELD} flex-1`}
            data-testid="diagram-text-input"
            autoFocus
          />
        </div>,
      );
    } else if (drawing) {
      rows.push(
        <div key="pen" className="px-4">
          <PenPanel t={t} value={drawing} onPick={(patch) => dispatch({ type: 'setDrawing', patch })} testId="diagram-drawing-style" bare />
        </div>,
      );
    } else if (selected.length > 1 && pointItems.length > 1) {
      rows.push(
        // One sideways row (it scrolls on a narrow phone), its first chip 16 px from the edge.
        <div key="align" role="group" aria-label={label('align', 'Line up')} className="no-scrollbar flex min-h-11 items-center gap-2 overflow-x-auto px-4" data-testid="diagram-align">
          <button type="button" onClick={() => align('row')} className={`${chipClass(false)} flex-shrink-0`} data-testid="diagram-align-row">
            {label('alignRow', 'In a row')}
          </button>
          <button type="button" onClick={() => align('column')} className={`${chipClass(false)} flex-shrink-0`} data-testid="diagram-align-column">
            {label('alignColumn', 'In a column')}
          </button>
          <button type="button" onClick={() => dispatch({ type: 'align', how: 'spread' })} className={`${chipClass(false)} flex-shrink-0`} data-testid="diagram-align-spread">
            {label('alignSpread', 'Even gaps')}
          </button>
          {players.length > 1 && !conceptMode && (
            <button type="button" onClick={() => dispatch({ type: 'numberPlayers' })} className={`${chipClass(false)} flex-shrink-0`} data-testid="diagram-number-players">
              {label('numberPlayers', 'Number 1, 2, 3')}
            </button>
          )}
        </div>,
      );
    }
    if (colouredObjects.length > 0) {
      rows.push(
        <div key="object-color" className={SEL_ROW}>
          <ColorSwatches
            t={t}
            value={colouredObjects.length === 1 ? diagram.objects[colouredObjects[0].index].color : undefined}
            onPick={(color) => dispatch({ type: 'setObject', patch: { color } })}
            label={label('colour', 'Colour')}
            testId="diagram-object-color"
          />
        </div>,
      );
    }
  }

  const sizeStepper = sizable.length > 0 && (
    <div role="group" aria-labelledby="diagram-item-size-label" className="flex flex-shrink-0 items-center gap-1" data-testid="diagram-item-size">
      <span id="diagram-item-size-label" className="sr-only">
        {label('itemSize', 'Size')}
      </span>
      <button
        type="button"
        onClick={() => dispatch({ type: 'scaleItems', dir: -1 })}
        disabled={sizes.every((v) => v <= sizeMin)}
        aria-label={label('itemSizeLess', 'Smaller')}
        className={`${SEL_ROUND} bg-white/[0.08] text-ink`}
        data-testid="diagram-item-size-less"
      >
        <HiMinus className="h-5 w-5" aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={() => dispatch({ type: 'resetScale' })}
        disabled={sizes.every((v) => v === 1)}
        aria-label={label('itemSizeResetTo', 'Size {{n}}: back to 100%', { n: percent })}
        title={label('itemSizeReset', 'Reset')}
        className={`flex h-11 min-w-[56px] flex-shrink-0 items-center justify-center rounded-[10px] px-0.5 text-[14px] font-bold tabular-nums text-ink disabled:opacity-100 ${BTN_FOCUS}`}
        data-testid="diagram-item-size-reset"
      >
        <span aria-live="polite" data-testid="diagram-item-size-value">
          {percent}
        </span>
      </button>
      <button
        type="button"
        onClick={() => dispatch({ type: 'scaleItems', dir: 1 })}
        disabled={sizes.every((v) => v >= sizeMax)}
        aria-label={label('itemSizeMore', 'Bigger')}
        className={`${SEL_ROUND} bg-white/[0.08] text-ink`}
        data-testid="diagram-item-size-more"
      >
        <HiPlus className="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  );
  // With a turn AND a size the size is a row of its own (owner r15); otherwise it is the action row's left.
  if (sizeStepper && canTurn && !allLocked) {
    rows.push(
      <div key="size" className={SEL_ROW}>
        {sizeStepper}
      </div>,
    );
  }
  const turn90 = label('turn90', 'Turn 90°');
  const turns = canTurn && !allLocked && (
    <div className="flex min-w-0 items-center gap-2" role="group" aria-label={label('transformGroup', 'Turn and mirror')} data-testid="diagram-transform">
      <button
        type="button"
        // A group, an arrow, an area, a stroke turn as one piece; a single goal or text on its own spot.
        onClick={() => (transformable ? transform('rotate') : dispatch({ type: 'rotate', deg: 90 }))}
        aria-label={turn90}
        title={turn90}
        className={TRANSFORM_CHIP}
        data-testid="diagram-turn90"
      >
        <HiOutlineArrowPath className="h-[18px] w-[18px] flex-shrink-0" aria-hidden="true" />
        <span aria-hidden="true">{label('turn90Short', '90°')}</span>
      </button>
      {transformable && (
        <button type="button" onClick={() => transform('mirror')} className={TRANSFORM_CHIP} data-testid="diagram-mirror">
          <MirrorIcon />
          {label('mirror', 'Mirror')}
        </button>
      )}
    </div>
  );
  const moreLabel = label('itemMore', 'More for the selection');
  const actionRow = (
    // Final review S8: with large text "90°" and "Peilaa" no longer fit beside the round buttons (Peilaa
    // covered the copy and ⋯ buttons): the row wraps, the round buttons then go under them on the right.
    <div key="actions" className={`${SEL_ROW} flex-wrap justify-between gap-y-2`} data-testid="diagram-selection-actions">
      <div className="flex min-w-0 items-center gap-2">{turns || (!allLocked && sizeStepper)}</div>
      <div className="ml-auto flex flex-shrink-0 items-center gap-1.5">
        {/* A concept has one ball: no copy of it. */}
        {!(conceptMode && selected.some((r) => r.list === 'objects' && diagram.objects[r.index]?.type === 'ball')) && (
          <button
            type="button"
            onClick={() => dispatch({ type: 'duplicate' })}
            aria-label={label('duplicate', 'Duplicate')}
            title={label('duplicate', 'Duplicate')}
            className={`${SEL_ROUND} bg-white/[0.08] text-ink`}
            data-testid="diagram-duplicate"
          >
            <HiOutlineDocumentDuplicate className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          ref={moreRef}
          aria-haspopup="menu"
          aria-expanded={moreOpen}
          aria-label={moreLabel}
          title={moreLabel}
          onClick={onMore}
          className={`${SEL_ROUND} text-ink ${moreOpen ? ACTION_RING : 'bg-white/[0.08]'}`}
          data-testid="diagram-item-more"
        >
          <HiEllipsisHorizontal className="h-[22px] w-[22px]" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => dispatch({ type: 'deleteSelected' })}
          aria-label={label('deleteItem', 'Delete')}
          title={label('deleteItem', 'Delete')}
          className={`${SEL_ROUND} bg-loss/[0.15] text-[#ff8a8a]`}
          data-testid="diagram-delete"
        >
          <HiOutlineTrash className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );

  return (
    <div role="group" aria-labelledby="diagram-selection-title" className="flex flex-col" data-testid="diagram-selection">
      <h3 id="diagram-selection-title" className="sr-only" data-testid="diagram-selection-title">
        {title}
      </h3>
      <span className="sr-only" data-testid="diagram-selection-count">
        {countText}
      </span>
      {header}
      <div className="mt-1 flex flex-col gap-2">
        {rows}
        {actionRow}
      </div>
    </div>
  );
}
