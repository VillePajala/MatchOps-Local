'use client'; // Need this for client-side interactions like canvas

import React, { useRef, useEffect, useMemo, useState, useCallback, useImperativeHandle, forwardRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Player } from '@/types'; // Import Player from types
import { Point, Opponent, TacticalDisc } from '@/types'; // Import Point and Opponent from page
import type { GameType } from '@/types/game';
import type { FieldConfig } from '@/types/fieldConfig';
import { getFieldConfig } from '@/config/fieldConfigs';
import {
  drawFieldBackground,
  drawFieldMarkings,
} from '@/utils/fieldDrawing';
import tinycolor from 'tinycolor2';
import logger from '@/utils/logger';
import { isSidelinePosition, getPositionLabel, POSITION_THRESHOLDS } from '@/utils/positionLabels';
import type { PlanLayer, PlanLayerTurn } from '@/utils/playtimePlanner/planLayer';
import { layoutPlanBoxes, PLAN_BOX, type PlanBox, type PlanBoxMeasure } from '@/utils/playtimePlanner/planBoxLayout';
import PlanChainExpanded from '@/components/PlanChainExpanded';
import type { SubSlot } from '@/utils/formations';
import { freeBenchSpot } from '@/utils/fieldSubstitution';
import {
  BENCH_DISC_RADIUS,
  BENCH_LANE_PX,
  BENCH_UNIT_PX,
  benchOrder,
  benchSlotLabels,
  fitBenchName,
  heldPlaces,
  isOnBench,
  layoutBench,
  markingDepth,
  matchPitch,
  type BenchTurn,
  type PitchRect,
} from '@/utils/benchLane';

// Define props for SoccerField
interface SoccerFieldProps {
  players: Player[];
  opponents: Opponent[];
  drawings: Point[][];
  showPlayerNames: boolean;
  /** Game type determines field visualization (soccer field vs futsal court) */
  gameType?: GameType;
  onPlayerDrop: (playerId: string, relX: number, relY: number) => void; // Use relative coords
  onPlayerMove: (playerId: string, relX: number, relY: number) => void; // Use relative coords
  /** movedPlayerIds scopes the position-driven goalie rule to the disc(s)
   *  the coach actually moved (see useFieldCoordination). */
  onPlayerMoveEnd: (movedPlayerIds?: string[]) => void;
  onDrawingStart: (point: Point) => void; // Point already uses relative
  onDrawingAddPoint: (point: Point) => void; // Point already uses relative
  onDrawingEnd: () => void;
  onPlayerRemove: (playerId: string) => void;
  onPlayersSwap?: (playerAId: string, playerBId: string) => void;
  /** A tap selected a player waiting on the bench lane (the first half of a
   *  manual substitution) - the caller may show its one-time hint (C9). */
  onBenchPlayerSelect?: () => void;
  // Opponent handlers
  onOpponentMove: (opponentId: string, relX: number, relY: number) => void; // Use relative coords
  onOpponentMoveEnd: (opponentId: string) => void;
  onOpponentRemove: (opponentId: string) => void;
  // Touch drag props
  draggingPlayerFromBarInfo: Player | null; 
  onPlayerDropViaTouch: (relX: number, relY: number) => void; // Use relative coords
  onPlayerDragCancelViaTouch: () => void;
  // ADD prop for timer display
  timeElapsedInSeconds: number;
  isTacticsBoardView: boolean;
  tacticalDiscs: TacticalDisc[];
  onTacticalDiscMove: (discId: string, relX: number, relY: number) => void;
  onTacticalDiscMoveEnd: () => void;
  onTacticalDiscRemove: (discId: string) => void;
  onToggleTacticalDiscType: (discId: string) => void;
  tacticalBallPosition: Point | null;
  onTacticalBallMove: (position: Point) => void;
  onTacticalBallMoveEnd: () => void;
  isDrawingEnabled: boolean;
  formationSnapPoints?: Point[];
  /** Sub slots: where a player sent to the bench is stored, and the position a waiting one is for */
  subSlots?: SubSlot[];
  /**
   * The plan switched on: every planned change of a position in one box under
   * its disc, in the position tag's place (planLayer). The bench then shows
   * the minute each player comes on. Undefined = the normal field: positions.
   */
  planLayer?: PlanLayer;
  /**
   * Incoming player id -> the position their next planned change is at. A
   * waiting sub's tag reads this before its slot's label, so it follows the
   * plan when the coach swaps players (the plan follows the players).
   */
  waitingPositions?: ReadonlyMap<string, string>;
  /** Incoming player id -> their next planned change, in the order they come on: the order of the bench. */
  benchTurns?: ReadonlyMap<string, BenchTurn>;
  /** The bench lane beside the pitch came or went (the field tools stay off it). */
  onBenchLaneChange?: (visible: boolean) => void;
}

/**
 * Ref handle for SoccerField - exposes canvas for export
 */
export interface SoccerFieldHandle {
  /** Get the canvas element for export */
  getCanvas: () => HTMLCanvasElement | null;
  /** Render field at specified resolution for high-quality export */
  renderForExport: (scale?: number) => HTMLCanvasElement | null;
}

// Constants
const PLAYER_RADIUS = 20;
// Player/opponent tokens on the live field (and the formation/sub-slot snap
// circles that mirror them) read better a touch larger. The tactical-board
// discs and the tactical hit-test deliberately keep PLAYER_RADIUS so the
// tactics view stays at its current size.
const FIELD_PLAYER_RADIUS = 24;
const BALL_IMAGE_OVERSCAN = 2.1; // Slightly oversized to eliminate edge artifacts when clipping
const DOUBLE_TAP_TIME_THRESHOLD = 300; // ms
const DOUBLE_TAP_POS_THRESHOLD = 15; // pixels
const TAP_TO_DRAG_THRESHOLD = 10; // pixels
const TAP_TO_DRAG_THRESHOLD_SQ = TAP_TO_DRAG_THRESHOLD * TAP_TO_DRAG_THRESHOLD;
const FORMATION_SNAP_THRESHOLD_PX = 36; // pixels
const FORMATION_SNAP_THRESHOLD_SQ = FORMATION_SNAP_THRESHOLD_PX * FORMATION_SNAP_THRESHOLD_PX;
/** Free space kept between a disc and the canvas edge. */
const DISC_EDGE_GAP = 4;
/** A disc's centre stays at least its radius plus this above the pitch's lower edge (the keeper). */
const DISC_BOTTOM_GAP = 3;
/** Where a player dragged or placed ON the pitch may be stored: past the right one is the bench. */
const PITCH_MIN_X = POSITION_THRESHOLDS.SIDELINE_LEFT;
const PITCH_MAX_X = 0.95;
/** A player held over the bench lane, before the drop gives them a free place. */
const BENCH_X = 0.96;

/**
 * Where a disc on the pitch is DRAWN horizontally, and where a tap finds it -
 * the hit-tests use this same function, so a tap lands exactly where the disc
 * is painted.
 *
 * The stored relX is untouched. This only keeps the whole disc inside the
 * pitch's box: anything closer to an edge than one radius plus a small gap is
 * drawn just inside it; everything else exactly at relX * width.
 * Exported for tests.
 */
export function discCenterX(relX: number, width: number, radius: number): number {
  const x = relX * width;
  const min = radius + DISC_EDGE_GAP;
  const max = width - radius - DISC_EDGE_GAP;
  if (!Number.isFinite(x) || max <= min) return x;
  return Math.min(Math.max(x, min), max);
}

/** Where a disc is drawn, in the canvas units the scene was built for. */
interface DiscPlacement {
  x: number;
  y: number;
  r: number;
  /** In the bench lane. */
  bench: boolean;
}

interface FieldSceneInput {
  /** The field area in CSS pixels. */
  W: number;
  H: number;
  /** The pitch in it (matchPitch; the whole area on the tactics board). */
  pitch: PitchRect;
  players: readonly Player[];
  /** The bench lane's places from the top down; null = no lane. */
  places: readonly string[] | null;
  /** Offer the "To bench" place. */
  withPlace: boolean;
  /** The formation's own places, which "To bench" on the pitch must leave free. */
  formationPoints?: readonly Point[];
  /** The player being dragged: "To bench" must not flee from their disc. */
  draggedId?: string | null;
  scroll: number;
  /** The disc being dragged is drawn under the finger. */
  drag?: { id: string; x: number; y: number } | null;
  /** Output pixels per CSS pixel: 1 on screen, 2 for the image export. */
  scale?: number;
  /** The image cannot scroll: a lane that is too long is drawn smaller. */
  shrinkLane?: boolean;
}

/**
 * The field laid out for one frame (or one hit test). The live draw, the image
 * export and every tap, drag and snap are built from the same inputs here, so
 * what is pressed is what is painted.
 */
interface FieldScene {
  pitch: PitchRect;
  /** The bench lane, right of the pitch, over the whole height. */
  lane: { x: number; w: number; h: number } | null;
  /** Output pixels per CSS pixel in the lane. */
  laneScale: number;
  scroll: number;
  scrollMax: number;
  /** The "To bench" place, when it is offered. */
  place: { x: number; y: number; r: number } | null;
  /** A stored point; with a radius, kept so that the whole disc shows. */
  at: (relX: number, relY: number, radius?: number) => { x: number; y: number };
  disc: (p: Player) => DiscPlacement | null;
}

function buildFieldScene({
  W, H, pitch, players, places, withPlace, formationPoints = [], draggedId = null, scroll: wanted, drag = null, scale = 1, shrinkLane = false,
}: FieldSceneInput): FieldScene {
  const px = (v: number) => v * scale;
  const at = (relX: number, relY: number, radius?: number) => ({
    x: px(pitch.x + (radius ? discCenterX(relX, pitch.w, radius) : relX * pitch.w)),
    y: px(pitch.y + (radius ? Math.min(relY * pitch.h, pitch.h - radius - DISC_BOTTOM_GAP) : relY * pitch.h)),
  });
  let stack = places && layoutBench(places.length, H, pitch, withPlace);
  let k = 1;
  if (places && stack && shrinkLane && stack.scrollMax > 0) {
    k = H / (H + stack.scrollMax);
    stack = layoutBench(places.length, H / k, { ...pitch, y: 0, h: H / k }, withPlace);
  }
  const scrollMax = stack?.scrollMax ?? 0;
  const scroll = Math.max(0, Math.min(wanted, scrollMax));
  const laneX = pitch.x + pitch.w;
  const inLane = (top: number) => ({
    x: px(laneX + BENCH_LANE_PX / 2),
    y: px((top - scroll + BENCH_DISC_RADIUS) * k),
    r: px(BENCH_DISC_RADIUS * k),
  });
  const disc = (p: Player): DiscPlacement | null => {
    if (!Number.isFinite(p.relX) || !Number.isFinite(p.relY)) return null;
    const r = FIELD_PLAYER_RADIUS;
    if (drag?.id === p.id) {
      const x = Math.min(Math.max(drag.x, r), W - r);
      return { x: px(x), y: px(Math.min(drag.y, H - r - DISC_BOTTOM_GAP)), r: px(r), bench: false };
    }
    const i = places && isOnBench(p) ? places.indexOf(p.id) : -1;
    if (stack && i >= 0) return { ...inLane(stack.tops[i]), bench: true };
    return { ...at(p.relX as number, p.relY as number, r), r: px(r), bench: false };
  };
  let place: FieldScene['place'] = null;
  if (withPlace) {
    const taken = [
      ...players.flatMap((p) => (p.id === draggedId ? [] : disc(p) ?? [])),
      ...formationPoints
        .filter((p) => !isSidelinePosition(p.relX))
        .map((p) => ({ ...at(p.relX, p.relY, FIELD_PLAYER_RADIUS), r: px(FIELD_PLAYER_RADIUS) })),
    ];
    place = stack ? inLane(stack.placeTop!) : placeOnPitch(taken, at, pitch, px);
  }
  return {
    pitch: { x: px(pitch.x), y: px(pitch.y), w: px(pitch.w), h: px(pitch.h) },
    lane: stack && { x: px(laneX), w: px(BENCH_LANE_PX), h: px(H) },
    laneScale: scale * k,
    scroll,
    scrollMax,
    place,
    at,
    disc,
  };
}

/**
 * The "To bench" place while nobody is on the bench, so there is no lane: just
 * inside the right touchline, from the halfway line down, clear of the discs
 * and of the formation's places, also the empty ones: a tap there is for them.
 */
function placeOnPitch(
  taken: ReadonlyArray<{ x: number; y: number; r: number }>,
  at: FieldScene['at'],
  pitch: PitchRect,
  px: (v: number) => number,
): { x: number; y: number; r: number } {
  const r = BENCH_DISC_RADIUS;
  const x = px(pitch.x + pitch.w - r - DISC_EDGE_GAP);
  const start = at(1, 0.5).y + px(r + DISC_EDGE_GAP);
  const lowest = at(1, 1).y - px(r + DISC_EDGE_GAP);
  const highest = at(1, 0).y + px(80); // below the field tools
  const free = (y: number) => taken.every((d) => Math.hypot(d.x - x, d.y - y) >= d.r + px(r + DISC_EDGE_GAP));
  for (let y = start; y <= lowest; y += px(4)) if (free(y)) return { x, y, r: px(r) };
  for (let y = start; y >= highest; y -= px(4)) if (free(y)) return { x, y, r: px(r) };
  return { x, y: start, r: px(r) };
}

/** The place a field player can be sent to: a dashed ring on a faint navy well. */
function paintBenchPlace(
  ctx: CanvasRenderingContext2D,
  place: { x: number; y: number; r: number },
  label: string,
  scale: number,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(place.x, place.y, place.r - 1 * scale, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.38)';
  ctx.fill();
  ctx.setLineDash([4 * scale, 3.5 * scale]);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.lineWidth = 1.5 * scale;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
  paintBenchName(ctx, label, place.x, place.y, scale, '#ffffff');
}

/** A name in the bench lane (fitBenchName), its lines centred on (x, y). */
function paintBenchName(
  ctx: CanvasRenderingContext2D,
  name: string,
  x: number,
  y: number,
  scale: number,
  fill: string,
  /** Drawn round the letters, for the ones that reach past the disc. */
  outline?: string,
): void {
  if (!name) return;
  ctx.save();
  const setFont = (size: number) => {
    ctx.font = `700 ${size * scale}px ${discFontFamily()}`;
    setCanvasLetterSpacing(ctx, size > 11 ? `${0.02 * size * scale}px` : '0px');
  };
  const { lines, sizePx } = fitBenchName(name, (text, size) => {
    setFont(size);
    return ctx.measureText(text).width / scale;
  });
  setFont(sizePx);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = fill;
  lines.forEach((line, i) => {
    const lineY = y + ((i - (lines.length - 1) / 2) * 12 + 0.5) * scale;
    if (outline) {
      ctx.strokeStyle = outline;
      ctx.lineWidth = 3 * scale;
      ctx.lineJoin = 'round';
      ctx.strokeText(line, x, lineY);
    }
    ctx.fillText(line, x, lineY);
  });
  ctx.restore();
}

/** What the plate on a bench disc's lower edge says: the minute, or the position. */
interface BenchPlate {
  text: string;
  sizePx: number;
  late: boolean;
}

function paintBenchPlate(ctx: CanvasRenderingContext2D, plate: BenchPlate, x: number, y: number, scale: number): void {
  ctx.save();
  ctx.font = `700 ${plate.sizePx * scale}px ${chipFontFamily()}`;
  setCanvasLetterSpacing(ctx, '0px');
  const w = Math.max(28 * scale, ctx.measureText(plate.text).width + 12 * scale);
  const h = 18 * scale;
  roundedRectPath(ctx, x - w / 2, y - h / 2, w, h, h / 2);
  ctx.fillStyle = plate.late ? DISC_ACTION : DISC_NAVY;
  ctx.fill();
  if (!plate.late) {
    ctx.lineWidth = 1 * scale;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.stroke();
  }
  ctx.fillStyle = plate.late ? DISC_NAVY : '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(plate.text, x, y + 0.5 * scale);
  ctx.restore();
}

interface BenchPaint {
  showNames: boolean;
  /** Null = nothing to say. */
  plateOf: (p: Player) => BenchPlate | null;
  /** In the last minute before their change. */
  isDue: (p: Player) => boolean;
  chosenId: string | null;
  placeLabel: string;
}

/** What darkens the grass (or the futsal floor) of the bench lane; its texture shows through. */
const BENCH_LANE_SHADE: Record<GameType, string> = {
  soccer: 'rgba(6, 30, 18, 0.52)',
  futsal: 'rgba(6, 18, 38, 0.52)',
};
/** The touchline is drawn a little inside the pitch: the shade starts right beside it. */
const BENCH_LANE_SHADE_OUTSET = 3;

/** The bench lane's darker ground, from the touchline to the screen's edge, top to bottom. */
function paintBenchLaneGround(ctx: CanvasRenderingContext2D, scene: FieldScene, gameType: GameType): void {
  const { lane } = scene;
  if (!lane) return;
  const outset = BENCH_LANE_SHADE_OUTSET * (lane.w / BENCH_LANE_PX);
  ctx.fillStyle = BENCH_LANE_SHADE[gameType];
  ctx.fillRect(lane.x - outset, 0, lane.w + outset, lane.h);
}

/** The bench lane: the waiting players' discs and, while a field player is chosen, the place for them. */
function paintBench(
  ctx: CanvasRenderingContext2D,
  scene: FieldScene,
  players: readonly Player[],
  { showNames, plateOf, isDue, chosenId, placeLabel }: BenchPaint,
): void {
  const { lane, laneScale: scale, place } = scene;
  if (!lane) {
    if (place) paintBenchPlace(ctx, place, placeLabel, scale);
    return;
  }
  for (const player of players) {
    const spot = scene.disc(player);
    // Scrolled out of the lane.
    if (!spot?.bench || spot.y + spot.r * 2 < 0 || spot.y - spot.r * 2 > lane.h) continue;
    const { x, y, r } = spot;
    const chosen = player.id === chosenId;
    const nameColor = paintPlayerDisc(ctx, x, y, r, scale, {
      isGoalie: player.isGoalie,
      color: player.color,
      bench: true,
      chosen,
      due: isDue(player),
    });
    if (!showNames) continue;
    const plate = plateOf(player);
    paintBenchName(
      ctx,
      player.nickname || player.name || '',
      x,
      plate ? y - 3 * scale : y,
      scale,
      nameColor,
      chosen ? DISC_NAVY : undefined,
    );
    if (plate) paintBenchPlate(ctx, plate, x, y - r + (BENCH_UNIT_PX - 9) * scale, scale);
  }
  if (place) paintBenchPlace(ctx, place, placeLabel, scale);
  // A disc that is clearly cut at the edge already says there is more, and an
  // arrow would cover its name. An unseen "To bench" always gets the arrow.
  const cut = (seen: (spot: { y: number; r: number }) => number) =>
    !(place && seen(place) < place.r) &&
    players.some((p) => {
      const spot = scene.disc(p);
      return !!spot?.bench && seen(spot) >= 14 * scale && seen(spot) <= spot.r * 2 - 8 * scale;
    });
  if (scene.scroll > 0 && !cut((spot) => spot.y + spot.r)) paintLaneArrow(ctx, lane.x + lane.w / 2, 8 * scale, -1, scale);
  if (scene.scroll < scene.scrollMax && !cut((spot) => lane.h - spot.y + spot.r)) {
    paintLaneArrow(ctx, lane.x + lane.w / 2, lane.h - 8 * scale, 1, scale);
  }
}

/** "There is more this way": the lane scrolls. */
function paintLaneArrow(ctx: CanvasRenderingContext2D, x: number, y: number, dir: 1 | -1, scale: number): void {
  ctx.save();
  roundedRectPath(ctx, x - 14 * scale, y - 7 * scale, 28 * scale, 14 * scale, 7 * scale);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x - 5 * scale, y - 2 * dir * scale);
  ctx.lineTo(x, y + 2.5 * dir * scale);
  ctx.lineTo(x + 5 * scale, y - 2 * dir * scale);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2 * scale;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();
}

/** The position tags: a waiting player's own next position, else the slot they are stored in. */
function benchPositionPlate(
  player: Player,
  waitingPositions: ReadonlyMap<string, string> | undefined,
  slotLabels: ReadonlyMap<string, string>,
  translate: (key: string) => string,
): BenchPlate | null {
  const label = waitingPositions?.get(player.id) ?? slotLabels.get(player.id);
  return label ? { text: translate(`positions.${label}`), sizePx: 11, late: false } : null;
}

/** The match field's markings: penalty areas in a real pitch's proportions, whatever its shape. */
function matchFieldConfig(gameType: GameType, pitch: PitchRect): FieldConfig {
  const config = getFieldConfig(gameType);
  if (config.gameType !== 'soccer') return config;
  const k = markingDepth(pitch);
  return {
    ...config,
    penaltyArea: { ...config.penaltyArea, height: config.penaltyArea.height * k },
    goalArea: { ...config.goalArea, height: config.goalArea.height * k },
    penaltySpotDistance: config.penaltySpotDistance * k,
  };
}

/** A position chip waiting to be painted after every disc. */
interface PendingChip {
  label: string;
  x: number;
  y: number;
}

/**
 * The position chip a disc on the pitch carries, or null: at a formation point
 * the place it stands in (12px, overlapping the disc's lower edge); the keeper
 * carries none. Shared by the live field and the image export.
 */
function positionChipFor(
  player: Player,
  spot: DiscPlacement,
  scale: number,
  formationSnapPoints: readonly Point[] | undefined,
  translate: (key: string) => string,
): PendingChip | null {
  if (typeof player.relX !== 'number' || typeof player.relY !== 'number') return null;
  if (isSidelinePosition(player.relX) || player.relY >= 0.9) return null;
  const relX = player.relX;
  const relY = player.relY;
  const isAtSnapPoint = formationSnapPoints?.some(point =>
    Math.abs(relX - point.relX) < SUB_SLOT_OCCUPATION_THRESHOLD &&
    Math.abs(relY - point.relY) < SUB_SLOT_OCCUPATION_THRESHOLD
  );
  if (!isAtSnapPoint) return null;
  return {
    label: translate(`positions.${getPositionLabel(relX, relY).label}`),
    x: spot.x,
    y: spot.y + spot.r + 1 * scale,
  };
}

/** Rounded rectangle path, by hand - ctx.roundRect is not everywhere yet. */
function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

// ---------------------------------------------------------------------------
// Disc and label styling (match view redesign, "full-screen pitch").
//
// Pure paint: these helpers draw at a centre and radius they are handed and
// never touch hit-testing, snapping or coordinate maths. Both render paths
// (the live field and the image export) call the same helpers, so the export
// can never drift from the screen.
// ---------------------------------------------------------------------------

/** The navy of the app's chrome; names on light discs and label chips. */
const DISC_NAVY = '#0f172a';
/** Amber: selection only. */
const DISC_ACTION = '#ffb224';
/**
 * The colour every disc used to default to. A player with no colour of their
 * own - or this legacy default stored on them - gets the new default look; a
 * colour the coach chose is still honoured.
 */
const LEGACY_DEFAULT_DISC_COLOR = '#7e22ce';

export function hasCustomDiscColor(color?: string): boolean {
  return !!color && color.trim().toLowerCase() !== LEGACY_DEFAULT_DISC_COLOR;
}

/**
 * Canvas cannot read a CSS variable, and next/font gives its families hashed
 * names, so the family is looked up from the variable on <body> once it is
 * there. Until then the fallback is used and nothing is cached.
 */
const canvasFontCache = new Map<string, string>();
function canvasFontFamily(cssVar: string, fallback: string): string {
  const hit = canvasFontCache.get(cssVar);
  if (hit) return hit;
  let family = '';
  if (typeof document !== 'undefined' && document.body && typeof getComputedStyle === 'function') {
    try {
      family = getComputedStyle(document.body).getPropertyValue(cssVar).trim();
    } catch {
      family = '';
    }
  }
  if (!family) return fallback;
  const resolved = `${family}, ${fallback}`;
  canvasFontCache.set(cssVar, resolved);
  return resolved;
}
/** Barlow Condensed: names on discs (the home screen's display face). */
const discFontFamily = (): string =>
  canvasFontFamily('--font-barlow-condensed', "'Barlow Condensed', 'Arial Narrow', sans-serif");
/** Inter: position chips and small labels. */
const chipFontFamily = (): string =>
  canvasFontFamily('--font-inter', 'Inter, system-ui, sans-serif');

/** Letter spacing where the canvas supports it (Chromium); a no-op elsewhere. */
function setCanvasLetterSpacing(ctx: CanvasRenderingContext2D, value: string): void {
  const spaced = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
  if (typeof spaced.letterSpacing === 'string') spaced.letterSpacing = value;
}

interface PlayerDiscStyle {
  isGoalie?: boolean;
  color?: string;
  /** On the bench: a custom colour is a touch quieter than on the pitch. */
  bench?: boolean;
  /** On the bench, coming on within the minute: an amber ring. */
  due?: boolean;
  /** On the bench and chosen: navy in a white ring. */
  chosen?: boolean;
}

/** Where the default white disc's gradient ends: a clean light grey. */
const DISC_WHITE_END = '#e6e9ee';

/**
 * One player disc: white with a navy name by default, navy with a white ring
 * for the keeper, or the coach's own colour with a white name. Returns the
 * colour the name should be painted in.
 */
function paintPlayerDisc(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  scale: number,
  { isGoalie, color, bench, due, chosen }: PlayerDiscStyle,
): string {
  const custom = !isGoalie && !chosen && hasCustomDiscColor(color);

  // Lift off the grass: a soft shadow under the disc only.
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 8 * scale;
  ctx.shadowOffsetY = 3 * scale;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  if (isGoalie || chosen) {
    const g = ctx.createLinearGradient(x, y - r, x, y + r);
    g.addColorStop(0, '#2a3854');
    g.addColorStop(1, DISC_NAVY);
    ctx.fillStyle = g;
  } else if (custom) {
    let base = tinycolor(color);
    if (bench) base = base.desaturate(SIDELINE_DESATURATION_PERCENT);
    ctx.fillStyle = base.toString();
  } else {
    const g = ctx.createLinearGradient(x, y - r, x, y + r);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(1, DISC_WHITE_END);
    ctx.fillStyle = g;
  }
  ctx.fill();
  ctx.restore();

  if (chosen || due) {
    const width = (chosen ? 3 : 2.5) * scale;
    ctx.beginPath();
    ctx.arc(x, y, r + width / 2, 0, Math.PI * 2);
    ctx.strokeStyle = chosen ? '#ffffff' : DISC_ACTION;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  if (chosen) return '#ffffff';

  ctx.beginPath();
  if (isGoalie) {
    // The keeper is the inverse of the field discs: navy inside a white ring.
    ctx.arc(x, y, r - 1 * scale, 0, Math.PI * 2);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2 * scale;
  } else if (custom) {
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
    ctx.lineWidth = 1.5 * scale;
  } else {
    // A hairline edge so a white disc still has an outline on a light stripe.
    ctx.arc(x, y, r - 0.5 * scale, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.18)';
    ctx.lineWidth = 1 * scale;
  }
  ctx.stroke();

  return isGoalie || custom ? '#ffffff' : DISC_NAVY;
}

/**
 * The name on a disc, with a little letter spacing (+0.02em). Short names (5
 * letters or fewer) a size up; anything that would spill far past the disc
 * shrinks (down to 11px) instead.
 */
function paintDiscName(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  r: number,
  scale: number,
  fill: string,
): void {
  const baseSize = 15;
  if (!text) return;
  ctx.save();
  const family = discFontFamily();
  let size = Array.from(text).length <= 5 ? baseSize + 1 : baseSize;
  const setFont = () => {
    ctx.font = `700 ${size * scale}px ${family}`;
    setCanvasLetterSpacing(ctx, `${0.02 * size * scale}px`);
  };
  setFont();
  const maxWidth = r * 2 - 6 * scale;
  while (size > 11 && ctx.measureText(text).width > maxWidth) {
    size -= 1;
    setFont();
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y + 0.5 * scale);
  ctx.restore();
}

/**
 * A position label as a full navy pill, readable on any grass stripe. Painted
 * after every disc, overlapping the lower edge of its own, so no neighbouring
 * disc can cover it. (x, y) is its centre.
 */
function paintPositionChip(
  ctx: CanvasRenderingContext2D,
  label: string,
  x: number,
  y: number,
  scale: number,
): void {
  const fontSize = 12;
  ctx.save();
  ctx.font = `700 ${fontSize * scale}px ${chipFontFamily()}`;
  setCanvasLetterSpacing(ctx, `${0.06 * fontSize * scale}px`);
  const w = Math.max(28 * scale, ctx.measureText(label).width + 13 * scale);
  const h = (fontSize + 6) * scale;
  roundedRectPath(ctx, x - w / 2, y - h / 2, w, h, h / 2);
  ctx.fillStyle = DISC_NAVY;
  ctx.fill();
  // A faint edge, so the pill still separates from a navy keeper disc.
  ctx.lineWidth = 1 * scale;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x, y + 0.5 * scale);
  ctx.restore();
}

/**
 * A tactics-board disc: home white (like the field discs), keeper navy in a
 * white ring, opponent red.
 */
function paintTacticalDisc(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  scale: number,
  type: TacticalDisc['type'],
): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
  ctx.shadowBlur = 5 * scale;
  ctx.shadowOffsetX = 1 * scale;
  ctx.shadowOffsetY = 2 * scale;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  if (type === 'home') {
    const g = ctx.createLinearGradient(x, y - r, x, y + r);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(1, DISC_WHITE_END);
    ctx.fillStyle = g;
  } else if (type === 'opponent') {
    ctx.fillStyle = '#DC2626'; // Red
  } else if (type === 'goalie') {
    const g = ctx.createLinearGradient(x, y - r, x, y + r);
    g.addColorStop(0, '#2a3854');
    g.addColorStop(1, DISC_NAVY);
    ctx.fillStyle = g;
  }
  ctx.fill();
  ctx.restore();

  ctx.beginPath();
  if (type === 'home') {
    ctx.arc(x, y, r - 0.5 * scale, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.25)';
    ctx.lineWidth = 1 * scale;
  } else if (type === 'goalie') {
    ctx.arc(x, y, r - 1 * scale, 0, Math.PI * 2);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2 * scale;
  } else {
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
    ctx.lineWidth = 1.5 * scale;
  }
  ctx.stroke();
}

/** Text widths for the box layout, measured on the canvas that paints them. */
function planBoxMeasure(ctx: CanvasRenderingContext2D): PlanBoxMeasure {
  const width = (font: string) => (text: string) => {
    ctx.font = font;
    return ctx.measureText(text).width;
  };
  return {
    minute: width(planMinuteFont()),
    more: width(planMoreFont()),
    name: (text, sizePx) => width(planNameFont(sizePx))(text),
  };
}
const planMinuteFont = (): string => `700 12px ${chipFontFamily()}`;
const planMoreFont = (): string => `700 11px ${chipFontFamily()}`;
const planNameFont = (sizePx: number): string => `700 ${sizePx}px ${discFontFamily()}`;

/**
 * One position's changes: a navy box, a line each - the minute right-aligned
 * in its column, then the name, "+n" at the end when lines are left out. The
 * box with a change in the next group has an amber outline; a late change's
 * line is amber.
 */
function paintPlanBox(ctx: CanvasRenderingContext2D, box: PlanBox, turns: readonly PlanLayerTurn[]): void {
  const { linePx, padXPx, padYPx, gapPx, radiusPx } = PLAN_BOX;
  const shown = turns.slice(0, box.lines.length);
  const outline = () => roundedRectPath(ctx, box.x, box.y, box.w, box.h, radiusPx);
  ctx.save();
  outline();
  ctx.fillStyle = DISC_NAVY;
  ctx.fill();

  ctx.save();
  outline();
  ctx.clip();
  shown.forEach((turn, i) => {
    if (turn.status !== 'late') return;
    // The first and last line's fill runs to the box's edge.
    const top = i === 0 ? box.y : box.y + padYPx + i * linePx;
    const bottom = i === shown.length - 1 ? box.y + box.h : box.y + padYPx + (i + 1) * linePx;
    ctx.fillStyle = DISC_ACTION;
    ctx.fillRect(box.x, top, box.w, bottom - top);
  });
  ctx.restore();

  // Read from every change, so one behind "+n" still marks its box.
  const hasNext = turns.some((t) => t.status === 'next');
  const hasLate = turns.some((t) => t.status === 'late');
  outline();
  ctx.lineWidth = hasNext ? 2 : 1;
  ctx.strokeStyle = hasNext || hasLate ? DISC_ACTION : 'rgba(255, 255, 255, 0.14)';
  ctx.stroke();

  const nameX = box.x + padXPx + box.minuteWidth + gapPx;
  ctx.textBaseline = 'middle';
  box.lines.forEach((line, i) => {
    const y = box.y + padYPx + linePx * (i + 0.5) + 0.5;
    ctx.fillStyle = shown[i]?.status === 'late' ? DISC_NAVY : '#ffffff';
    ctx.textAlign = 'right';
    ctx.font = planMinuteFont();
    ctx.fillText(line.minute, nameX - gapPx, y);
    ctx.textAlign = 'left';
    ctx.font = planNameFont(box.nameSizePx);
    ctx.fillText(line.name, nameX, y);
    if (box.hiddenCount > 0 && i === box.lines.length - 1) {
      ctx.globalAlpha = 0.72;
      ctx.textAlign = 'right';
      ctx.font = planMoreFont();
      ctx.fillText(`+${box.hiddenCount}`, box.x + box.w - padXPx, y);
      ctx.globalAlpha = 1;
    }
  });
  ctx.restore();
}

/**
 * The plan's changes, painted after every disc so nothing covers them.
 * Returns the boxes: the caller lays a real button over each.
 */
function drawPlanLayer(
  ctx: CanvasRenderingContext2D,
  layer: PlanLayer,
  players: readonly Player[],
  scene: FieldScene,
): PlanBox[] {
  const { pitch } = scene;
  // The boxes are laid out on the pitch alone; the bench lies outside it.
  const discs = new Map(
    players.flatMap((p) => {
      const spot = scene.disc(p);
      if (!spot || spot.bench) return [];
      return [[p.id, { x: spot.x - pitch.x, y: spot.y - pitch.y, r: spot.r, onRail: false }] as const];
    }),
  );
  ctx.save();
  ctx.translate(pitch.x, pitch.y);
  setCanvasLetterSpacing(ctx, '0px');
  const boxes = layoutPlanBoxes(
    layer.positions.map((pos, index) => {
      const empty = scene.at(pos.relX, pos.relY, FIELD_PLAYER_RADIUS);
      return {
        index,
        // Nobody there: the box hangs on the empty spot.
        disc: (pos.occupantId ? discs.get(pos.occupantId) : undefined) ?? {
          x: empty.x - pitch.x,
          y: empty.y - pitch.y,
          r: FIELD_PLAYER_RADIUS,
          onRail: false,
        },
        lines: pos.turns.map((turn) => ({ minute: `${turn.minute}'`, name: turn.name })),
      };
    }),
    [...discs.values()],
    { width: pitch.w, height: pitch.h },
    planBoxMeasure(ctx),
  );
  boxes.forEach((box) => paintPlanBox(ctx, box, layer.positions[box.index].turns));
  ctx.restore();
  return boxes.map((box) => ({ ...box, x: box.x + pitch.x, y: box.y + pitch.y }));
}

/** Where a box is pressed. */
interface PlanBoxHit {
  /** Index into the layer's positions. */
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Height of the tap target, from `y` down. */
  tapH: number;
}

/** A player moved about on the pitch stays off the bench, however near the touchline. */
const onPitch = ({ relX, relY }: Point): Point => ({ relX: Math.min(Math.max(relX, PITCH_MIN_X), PITCH_MAX_X), relY });

/** Whether a point is on a disc; in the bench lane the whole width counts, down to the plate's edge. */
const isOnDisc = ({ x, y, r, bench }: DiscPlacement, px: number, py: number): boolean =>
  bench
    ? Math.abs(px - x) <= BENCH_LANE_PX / 2 && py >= y - r && py < y - r + BENCH_UNIT_PX
    : (px - x) ** 2 + (py - y) ** 2 <= r * r;

/** Where a bench disc (or the "To bench" place, id null) is, for its button. */
interface BenchHit {
  id: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** What a drop near the formation points should do. Exported for tests. */
export type SnapAction =
  | { type: 'swap'; occupantId: string }
  | { type: 'snap'; point: Point }
  | { type: 'none' };

/**
 * Pure decision core of maybeSnapPlayerToFormation (review #739: the
 * swap-on-drop branch needed direct test coverage). Nearest snap point within
 * threshold: free -> snap; held by exactly ONE other disc -> swap with it
 * (the keeper-spot handover case); ambiguous/beyond threshold -> none.
 */
export function resolveSnapAction(
  snapPoints: Point[] | undefined,
  players: Player[],
  playerId: string,
  currentRelPos: Point | null,
  rectWidth: number,
  rectHeight: number,
  /**
   * Where a snap point is DRAWN, in pixels (the keeper's is lifted off the goal
   * line on a short pitch). Default: the stored position.
   */
  toScreen?: (point: Point) => { x: number; y: number },
): SnapAction {
  if (!snapPoints || snapPoints.length === 0 || !currentRelPos) return { type: 'none' };
  if (!Number.isFinite(rectWidth) || !Number.isFinite(rectHeight) || rectWidth <= 0 || rectHeight <= 0) {
    return { type: 'none' };
  }

  let bestPoint: Point | null = null;
  let bestDistSq = Infinity;
  const dropX = currentRelPos.relX * rectWidth;
  const dropY = currentRelPos.relY * rectHeight;
  for (const point of snapPoints) {
    const at = toScreen ? toScreen(point) : { x: point.relX * rectWidth, y: point.relY * rectHeight };
    const dxPx = dropX - at.x;
    const dyPx = dropY - at.y;
    const distSq = dxPx * dxPx + dyPx * dyPx;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestPoint = point;
    }
  }
  if (!bestPoint || bestDistSq > FORMATION_SNAP_THRESHOLD_SQ) return { type: 'none' };
  const snapTarget = bestPoint;

  const occupants = players.filter(p => {
    if (p.id === playerId) return false;
    if (typeof p.relX !== 'number' || typeof p.relY !== 'number' || !Number.isFinite(p.relX) || !Number.isFinite(p.relY)) return false;
    const dxPx = (p.relX - snapTarget.relX) * rectWidth;
    const dyPx = (p.relY - snapTarget.relY) * rectHeight;
    return dxPx * dxPx + dyPx * dyPx <= FIELD_PLAYER_RADIUS * FIELD_PLAYER_RADIUS;
  });

  if (occupants.length === 1) return { type: 'swap', occupantId: occupants[0].id };
  if (occupants.length > 1) return { type: 'none' };
  return { type: 'snap', point: snapTarget };
}
export const SUB_SLOT_OCCUPATION_THRESHOLD = 0.04; // relative coordinate tolerance for slot occupation check

// Visual styling constants for formation positions and sub slots
const FIELD_POSITION_ALPHA_EMPTY = 0.35;
const FIELD_POSITION_ALPHA_OCCUPIED = 0.15;
// Sideline players: a custom colour is desaturated, the default white disc softened.
const SIDELINE_DESATURATION_PERCENT = 60;

/**
 * Check if a position is occupied by any player
 * @exported for testing
 */
export function isPositionOccupied(
  players: Player[],
  targetX: number,
  targetY: number,
  threshold: number = SUB_SLOT_OCCUPATION_THRESHOLD
): boolean {
  return players.some(p =>
    p.relX !== undefined && p.relY !== undefined &&
    Math.abs(p.relX - targetX) < threshold &&
    Math.abs(p.relY - targetY) < threshold
  );
}

/**
 * LRU (Least Recently Used) cache for background canvases.
 * Prevents memory leak from unbounded cache growth during window resizing.
 * Max size of 10 entries should cover typical use (normal + tactics for 5 resolutions).
 */
const MAX_CACHE_SIZE = 10;
// Each entry keeps its context so a hit can check isContextLost(): Chrome can
// drop a GPU-backed canvas's pixels (contextlost) while the page stays cached.
interface CachedBackground {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  /** Set by the offscreen canvas's own contextlost/contextrestored events. */
  lost: boolean;
}
const backgroundCache: Map<string, CachedBackground> = new Map();

// Generation counter folded into every cache key. Android can silently discard
// the backing store of an offscreen canvas while the page is hidden - the map
// then holds a same-size but BLANK bitmap, and blitting it paints nothing (the
// owner-reported "flat green field, no lines"). Bumping the generation on every
// hide/show transition makes all pre-background entries unreachable, so the
// first draw after resume must re-render the background from scratch. Race-free
// versus an in-flight draw (unlike clear(), which an old-key write could undo).
let backgroundCacheGeneration = 0;
export const invalidateFieldBackgroundCache = (): void => {
  backgroundCacheGeneration += 1;
  backgroundCache.clear();
};

/**
 * Gets an item from the LRU cache, moving it to "most recently used" position.
 */
const getFromCache = (key: string): HTMLCanvasElement | undefined => {
  const value = backgroundCache.get(key);
  if (!value) return undefined;

  // A lost context means a blank bitmap: drop it and re-render (cache miss)
  // instead of blitting nothing. `lost` also covers a loss that was already
  // RESTORED (isContextLost() is false again, but the bitmap is reset).
  // isContextLost is missing in older engines.
  if (value.lost || (typeof value.ctx.isContextLost === 'function' && value.ctx.isContextLost())) {
    backgroundCache.delete(key);
    return undefined;
  }

  // Move to end (most recently used) by deleting and re-adding
  backgroundCache.delete(key);
  backgroundCache.set(key, value);
  return value.canvas;
};

/**
 * Adds an item to the LRU cache, evicting oldest entry if at max size.
 */
const addToCache = (key: string, value: CachedBackground): void => {
  // If key exists, delete it first (will be re-added at end)
  if (backgroundCache.has(key)) {
    backgroundCache.delete(key);
  }

  // Evict oldest entry if at max size
  if (backgroundCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = backgroundCache.keys().next().value;
    if (oldestKey !== undefined) {
      backgroundCache.delete(oldestKey);
    }
  }

  backgroundCache.set(key, value);
};

// Removed: createNoisePattern helper - now imported from @/utils/fieldDrawing

// Removed: formatTime helper - unused function (time display not implemented in SoccerField component)

// Helper function to create and cache the field background
// @exported for testing
export const createFieldBackgroundCached = (
  context: CanvasRenderingContext2D,
  W: number,
  H: number,
  isTacticsView: boolean,
  gameType: GameType = 'soccer',
  dpr: number = 1,
  /** Where the pitch is on it: the grass runs on past the lines. */
  pitch: PitchRect = { x: 0, y: 0, w: W, h: H }
): HTMLCanvasElement => {
  // dpr is part of the key: the cache holds a device-resolution bitmap, so a
  // DPR change (e.g. moving to an external display) must miss and re-render.
  const cacheKey = `g${backgroundCacheGeneration}-${W}x${H}@${dpr}-${isTacticsView ? 'tactics' : 'normal'}-${gameType}-${pitch.x},${pitch.y},${pitch.w}x${pitch.h}`;

  // Check if we have a cached version (uses LRU cache)
  const cached = getFromCache(cacheKey);
  if (cached) {
    return cached;
  }

  // Get field configuration for the game type
  const fieldConfig = isTacticsView ? getFieldConfig(gameType) : matchFieldConfig(gameType, pitch);

  // Create offscreen canvas for background at PHYSICAL resolution so the field
  // lines stay crisp - a CSS-pixel (1x) cache blitted onto the DPR-scaled main
  // canvas gets upscaled and looks smudgy on 2x/3x phone screens.
  const offscreenCanvas = document.createElement('canvas');
  offscreenCanvas.width = W * dpr;
  offscreenCanvas.height = H * dpr;
  const offscreenCtx = offscreenCanvas.getContext('2d');
  if (!offscreenCtx) throw new Error('Could not get offscreen context');
  // Draw in CSS-pixel coordinates; the scale maps them to physical pixels.
  offscreenCtx.scale(dpr, dpr);

  // Draw field background (surface color, texture, lighting)
  drawFieldBackground(offscreenCtx, W, H, fieldConfig);

  // Draw field markings (lines, areas, spots)
  offscreenCtx.translate(pitch.x, pitch.y);
  drawFieldMarkings(offscreenCtx, pitch.w, pitch.h, fieldConfig);

  // Cache the result using LRU cache (prevents memory leak from unbounded growth)
  const entry: CachedBackground = { canvas: offscreenCanvas, ctx: offscreenCtx, lost: false };
  // The offscreen canvas can lose (and get back) its context on its own while
  // the visible canvas stays healthy - either way its pixels are gone.
  const markLost = () => {
    entry.lost = true;
  };
  offscreenCanvas.addEventListener('contextlost', markLost);
  offscreenCanvas.addEventListener('contextrestored', markLost);
  addToCache(cacheKey, entry);
  return offscreenCanvas;
};

const SoccerFieldInner = forwardRef<SoccerFieldHandle, SoccerFieldProps>(({
  players,
  opponents,
  drawings,
  showPlayerNames,
  gameType = 'soccer',
  onPlayerDrop,
  onPlayerMove,
  onPlayerMoveEnd,
  onDrawingStart,
  onDrawingAddPoint,
  onDrawingEnd,
  onPlayerRemove,
  onPlayersSwap,
  onBenchPlayerSelect,
  onOpponentMove,
  onOpponentMoveEnd,
  onOpponentRemove,
  draggingPlayerFromBarInfo,
  onPlayerDropViaTouch,
  onPlayerDragCancelViaTouch,
  // Removed: timeElapsedInSeconds - unused prop (time display not implemented in SoccerField component)
  isTacticsBoardView,
  tacticalDiscs,
  onTacticalDiscMove,
  onTacticalDiscMoveEnd,
  onTacticalDiscRemove,
  onToggleTacticalDiscType,
  tacticalBallPosition,
  onTacticalBallMove,
  onTacticalBallMoveEnd,
  isDrawingEnabled,
  formationSnapPoints,
  subSlots,
  planLayer,
  waitingPositions,
  benchTurns,
  onBenchLaneChange,
}, ref) => {
  const { t } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // The plan's boxes (as last drawn) and the position whose list is open.
  const [chainHits, setChainHits] = useState<PlanBoxHit[]>([]);
  const [openChainIndex, setOpenChainIndex] = useState<number | null>(null);
  // Only a real change re-renders: draw() runs every frame-worthy update.
  const syncChainHits = useCallback((next: PlanBoxHit[]) => {
    setChainHits((prev) =>
      prev.length === next.length &&
      prev.every((h, i) => {
        const n = next[i];
        return h.index === n.index && h.x === n.x && h.y === n.y && h.w === n.w && h.h === n.h && h.tapH === n.tapH;
      })
        ? prev
        : next,
    );
  }, []);
  const [isDraggingPlayer, setIsDraggingPlayer] = useState<boolean>(false);
  const [draggingPlayerId, setDraggingPlayerId] = useState<string | null>(null);
  const [isDraggingOpponent, setIsDraggingOpponent] = useState<boolean>(false);
  const [draggingOpponentId, setDraggingOpponentId] = useState<string | null>(null);
  const [isDraggingTacticalDisc, setIsDraggingTacticalDisc] = useState<boolean>(false);
  const [draggingTacticalDiscId, setDraggingTacticalDiscId] = useState<string | null>(null);
  const [isDraggingBall, setIsDraggingBall] = useState<boolean>(false);
  const [isDrawing, setIsDrawing] = useState<boolean>(false);
  const [activeTouchId, setActiveTouchId] = useState<number | null>(null);
  const [lastTapInfo, setLastTapInfo] = useState<{ time: number; x: number; y: number; targetId: string | null; targetType: 'player' | 'opponent' | 'tactical' | 'ball' | 'emptyPosition' | null } | null>(null);
  const [selectedPlayerForSwapId, setSelectedPlayerForSwapId] = useState<string | null>(null);
  const [ballImage, setBallImage] = useState<HTMLImageElement | null>(null);
  /** A player is selected or on the move: the pitch and the bench are all targets. */
  const placingPlayerId = draggingPlayerId ?? selectedPlayerForSwapId ?? draggingPlayerFromBarInfo?.id ?? null;
  const isPlacingPlayer = placingPlayerId !== null;

  // --- The bench lane ---
  // It is there when someone is on the bench. While a player is being moved it
  // stays as it was: it neither comes nor goes, and nobody in it changes place.
  const benchNow = useMemo(() => benchOrder(players, benchTurns), [players, benchTurns]);
  const [heldBench, setHeldBench] = useState(benchNow);
  if (!isPlacingPlayer && heldBench.join('\n') !== benchNow.join('\n')) setHeldBench(benchNow);
  const benchPlaces = useMemo(
    () =>
      isPlacingPlayer
        // A field player held over the lane is not on the bench yet: making
        // room for them would move the disc they are about to be dropped on.
        ? heldPlaces(heldBench, benchNow.filter((id) => id !== draggingPlayerId || heldBench.includes(id)))
        : benchNow,
    [isPlacingPlayer, heldBench, benchNow, draggingPlayerId],
  );
  const hasLane = !isTacticsBoardView && (isPlacingPlayer ? heldBench : benchNow).length > 0;
  /** A player who is not on the bench is being moved: there is a place for them on it. */
  const withBenchPlace = !isTacticsBoardView && isPlacingPlayer && !heldBench.includes(placingPlayerId);
  const slotLabels = useMemo(() => benchSlotLabels(players, subSlots), [players, subSlots]);
  const [laneScroll, setLaneScroll] = useState(0);
  const laneScrollDragRef = useRef<{ x: number; y: number; from: number; active: boolean } | null>(null);
  useEffect(() => onBenchLaneChange?.(hasLane), [hasLane, onBenchLaneChange]);
  /** The bench discs as last drawn, for the buttons laid over them. */
  const [benchHits, setBenchHits] = useState<BenchHit[]>([]);
  const syncBenchHits = useCallback((next: BenchHit[]) => {
    setBenchHits((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  }, []);

  const touchStartTargetRef = useRef<{
    clientX: number;
    clientY: number;
    targetId: string | null;
    targetType: 'player' | 'opponent' | 'tactical' | 'ball' | 'emptyPosition' | null;
    emptyPositionCoords?: { relX: number; relY: number };
  } | null>(null);
  const touchExceededTapThresholdRef = useRef<boolean>(false);
  const suppressTapActionRef = useRef<boolean>(false);
  const lastPlayerDragRelPosRef = useRef<Point | null>(null);
  // Where the dragged disc STARTED - needed so a drop onto an occupied snap
  // point can SWAP (the occupant goes to the origin, not to the drop point).
  const playerDragOriginRef = useRef<Point | null>(null);
  // Latest players list for identity-free handlers (adding `players` to the
  // touch handlers' deps would re-register native listeners every drag frame).
  const playersListRef = useRef(players);
  useEffect(() => {
    playersListRef.current = players;
  }, [players]);
  const touchDraggingPlayerIdRef = useRef<string | null>(null);
  /** Where on the canvas the finger holds the dragged disc; null until it has moved. */
  const dragPointRef = useRef<{ x: number; y: number } | null>(null);

  /** The pitch on a canvas of this size: see matchPitch. */
  const pitchOn = useCallback(
    (W: number, H: number): PitchRect => (isTacticsBoardView ? { x: 0, y: 0, w: W, h: H } : matchPitch(W, H, hasLane)),
    [isTacticsBoardView, hasLane],
  );

  /** The field as it is on the screen now - for drawing it and for finding what is under a finger. */
  const sceneOn = useCallback(
    (W: number, H: number): FieldScene =>
      buildFieldScene({
        W,
        H,
        pitch: pitchOn(W, H),
        players,
        places: hasLane ? benchPlaces : null,
        withPlace: withBenchPlace,
        formationPoints: formationSnapPoints,
        draggedId: draggingPlayerId,
        scroll: laneScroll,
        drag: draggingPlayerId && dragPointRef.current ? { id: draggingPlayerId, ...dragPointRef.current } : null,
      }),
    [pitchOn, players, hasLane, benchPlaces, withBenchPlace, formationSnapPoints, laneScroll, draggingPlayerId],
  );

  /** The scene, and where in it a point of the window is; null without a laid-out canvas. */
  const locate = useCallback((clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    return { scene: sceneOn(rect.width, rect.height), x: clientX - rect.left, y: clientY - rect.top };
  }, [sceneOn]);

  useEffect(() => {
    const img = new Image();
    img.src = '/ball.png';
    img.onload = () => setBallImage(img);
  }, []);

  useEffect(() => {
    if (isTacticsBoardView) {
      setSelectedPlayerForSwapId(null);
    }
  }, [isTacticsBoardView]);

  useEffect(() => {
    if (!selectedPlayerForSwapId) return;
    if (players.some(p => p.id === selectedPlayerForSwapId)) return;
    setSelectedPlayerForSwapId(null);
  }, [players, selectedPlayerForSwapId]);

  // Debug: Log when formationSnapPoints changes
  useEffect(() => {
    logger.debug('[SoccerField] formationSnapPoints updated:', {
      count: formationSnapPoints?.length ?? 0,
      points: formationSnapPoints
    });
  }, [formationSnapPoints]);

  /**
   * Snap a dropped disc onto the nearest free formation point - or, when that
   * point is held by exactly one other disc, SWAP with it (owner field-glitch
   * report: dropping on the keeper spot used to silently refuse because the
   * old goalie "occupied" it - no snap, no orange handover). Returns true when
   * the drop was fully handled as a swap (the caller must NOT fire its own
   * move-end - the swap emits one for BOTH discs).
   */
  /**
   * Drop handler over resolveSnapAction (the pure, tested core): snap onto a
   * free point, or SWAP with a single occupant (owner field-glitch report -
   * the keeper spot used to silently refuse while the old goalie held it).
   * Returns true when handled as a swap (caller must not fire its own
   * move-end; the swap emits one for BOTH discs).
   */
  const maybeSnapPlayerToFormation = useCallback((playerId: string, currentRelPos: Point | null): boolean => {
    if (isTacticsBoardView) return false;
    const at = locate(0, 0);
    if (!at) return false;
    const { pitch } = at.scene;
    const action = resolveSnapAction(
      // The sub slots among them are off the pitch: settlePlayer has dealt with the bench.
      formationSnapPoints?.filter((point) => !isSidelinePosition(point.relX)),
      players, playerId, currentRelPos, pitch.w, pitch.h,
      (point) => {
        const spot = at.scene.at(point.relX, point.relY, FIELD_PLAYER_RADIUS);
        return { x: spot.x - pitch.x, y: spot.y - pitch.y };
      },
    );
    if (action.type === 'none') return false;

    if (action.type === 'swap') {
      const origin = playerDragOriginRef.current;
      const occupant = players.find(p => p.id === action.occupantId);
      if (origin && occupant && typeof occupant.relX === 'number' && typeof occupant.relY === 'number') {
        logger.debug('[Snap] Occupied snap point - swapping', { playerId, occupantId: occupant.id });
        onPlayerMove(occupant.id, origin.relX, origin.relY);
        onPlayerMove(playerId, occupant.relX, occupant.relY);
        onPlayerMoveEnd([playerId, occupant.id]);
        lastPlayerDragRelPosRef.current = null;
        playerDragOriginRef.current = null;
        return true;
      }
      return false;
    }

    logger.debug('[Snap] Snapping player to formation position', { playerId, from: currentRelPos, to: action.point });
    onPlayerMove(playerId, action.point.relX, action.point.relY);
    lastPlayerDragRelPosRef.current = action.point;
    return false;
  }, [formationSnapPoints, isTacticsBoardView, locate, onPlayerMove, onPlayerMoveEnd, players]);

  /**
   * What of the bench is at a point: a waiting player, or anywhere else a
   * player can be sent to the bench: the lane and the "To bench" place. Null =
   * the pitch, up to the very edge while there is no lane.
   */
  const benchTargetAt = useCallback(
    ({ scene, x, y }: { scene: FieldScene; x: number; y: number }, movingId: string | null): { occupant: Player | null } | null => {
      const { lane, place } = scene;
      if (lane && x >= lane.x) {
        const occupant = players.find((p) => p.id !== movingId && scene.disc(p)?.bench && isOnDisc(scene.disc(p)!, x, y));
        return { occupant: occupant ?? null };
      }
      return place && Math.hypot(x - place.x, y - place.y) <= place.r ? { occupant: null } : null;
    },
    [players],
  );

  /** A free place on the bench, as it is stored. */
  const benchSpotFor = useCallback(
    (playerId: string): Point => freeBenchSpot(players.filter((p) => p.id !== playerId), subSlots),
    [players, subSlots],
  );

  /** A disc of ours follows the finger. */
  const dragPlayerTo = useCallback((playerId: string, clientX: number, clientY: number, relPos: Point) => {
    const at = locate(clientX, clientY);
    if (!at) return;
    dragPointRef.current = { x: at.x, y: at.y };
    const { lane } = at.scene;
    const pos = lane && at.x >= lane.x ? { relX: BENCH_X, relY: relPos.relY } : onPitch(relPos);
    lastPlayerDragRelPosRef.current = pos;
    onPlayerMove(playerId, pos.relX, pos.relY);
  }, [locate, onPlayerMove]);

  /**
   * The end of a drag: onto the bench, onto a bench player (they change
   * places), or on the pitch, where the formation points pull. True when the
   * move is fully handled (see maybeSnapPlayerToFormation).
   */
  const settlePlayer = useCallback((playerId: string): boolean => {
    const point = dragPointRef.current;
    dragPointRef.current = null;
    const origin = playerDragOriginRef.current;
    const cameFromBench = origin !== null && isSidelinePosition(origin.relX);
    // Pressed but never moved: a bench player stays where they are.
    if (!point && cameFromBench) return false;
    const at = point && locate(0, 0);
    const target = at && benchTargetAt({ scene: at.scene, ...point }, playerId);
    if (!target) return maybeSnapPlayerToFormation(playerId, lastPlayerDragRelPosRef.current);
    if (cameFromBench) {
      onPlayerMove(playerId, origin.relX, origin.relY);
      return false;
    }
    const { occupant } = target;
    if (occupant && origin) {
      onPlayerMove(occupant.id, origin.relX, origin.relY);
      onPlayerMove(playerId, occupant.relX as number, occupant.relY as number);
      onPlayerMoveEnd([playerId, occupant.id]);
      return true;
    }
    const spot = benchSpotFor(playerId);
    onPlayerMove(playerId, spot.relX, spot.relY);
    return false;
  }, [locate, benchTargetAt, benchSpotFor, maybeSnapPlayerToFormation, onPlayerMove, onPlayerMoveEnd]);

  /**
   * Renders the field at high resolution for export.
   *
   * @remarks
   * In tactical view mode, only tactical elements (discs, ball, drawings) are rendered.
   * Regular player/opponent discs are excluded to match the on-screen tactical display.
   * The ball is rendered with circular clipping to mask the white background of the PNG.
   * The plan's changes are left out: the image is of the line-up, also while they are on.
   *
   * @param exportScale - Resolution multiplier (default: 2 for retina quality)
   * @returns High-resolution canvas element, or null if canvas unavailable
   */
  const renderForExport = useCallback((exportScale: number = 2): HTMLCanvasElement | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;

    const rect = canvas.getBoundingClientRect();
    const W = rect.width * exportScale;
    const H = rect.height * exportScale;

    if (W <= 0 || H <= 0) return null;

    // Laid out as on the screen, scaled.
    const scale = exportScale;
    const scene = buildFieldScene({
      W: rect.width,
      H: rect.height,
      pitch: pitchOn(rect.width, rect.height),
      players,
      places: hasLane ? benchPlaces : null,
      withPlace: false,
      scroll: 0,
      scale,
      shrinkLane: true,
    });
    const { pitch } = scene;

    // Create temporary high-res canvas
    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = W;
    exportCanvas.height = H;
    const ctx = exportCanvas.getContext('2d');
    if (!ctx) return null;

    // Get field configuration for the current game type
    const fieldConfig = isTacticsBoardView ? getFieldConfig(gameType) : matchFieldConfig(gameType, pitch);

    // Render background at full export resolution (no cache)
    const bgCanvas = document.createElement('canvas');
    bgCanvas.width = W;
    bgCanvas.height = H;
    const bgCtx = bgCanvas.getContext('2d');
    if (!bgCtx) return null;

    // Draw field background using config-based utilities
    drawFieldBackground(bgCtx, W, H, fieldConfig);

    // Draw field markings using config-based utilities (handles both soccer and futsal)
    bgCtx.translate(pitch.x, pitch.y);
    drawFieldMarkings(bgCtx, pitch.w, pitch.h, fieldConfig, exportScale);

    // Draw background to export canvas
    ctx.drawImage(bgCanvas, 0, 0);
    paintBenchLaneGround(ctx, scene, gameType);

    // Scale factor for elements
    const opponentRadius = FIELD_PLAYER_RADIUS * 0.9 * scale;

    // Draw drawings
    ctx.strokeStyle = '#FB923C';
    ctx.lineWidth = 3 * scale;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    drawings.forEach(path => {
      if (path.length < 2) return;
      ctx.beginPath();
      path.forEach((point, i) => {
        const { x, y } = scene.at(point.relX, point.relY);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    });

    // Draw opponents (if not tactics board view) with polished enamel effect
    if (!isTacticsBoardView) {
      opponents.forEach(opponent => {
        if (typeof opponent.relX !== 'number' || typeof opponent.relY !== 'number') return;
        const { x: absX, y: absY } = scene.at(opponent.relX, opponent.relY);

        const baseColor = tinycolor('#DC2626'); // Opponent Red

        // 1. Base Disc Color
        ctx.beginPath();
        ctx.arc(absX, absY, opponentRadius, 0, Math.PI * 2);
        ctx.fillStyle = baseColor.toString();
        ctx.fill();

        // 2. Create clipping mask for gradient effects
        ctx.save();
        ctx.beginPath();
        ctx.arc(absX, absY, opponentRadius, 0, Math.PI * 2);
        ctx.clip();

        // 3. Top-left Highlight (Sheen)
        const highlightGradient = ctx.createRadialGradient(
          absX - opponentRadius * 0.3, absY - opponentRadius * 0.3, 0,
          absX - opponentRadius * 0.3, absY - opponentRadius * 0.3, opponentRadius * 1.2
        );
        highlightGradient.addColorStop(0, 'rgba(255, 255, 255, 0.2)');
        highlightGradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = highlightGradient;
        ctx.fillRect(absX - opponentRadius, absY - opponentRadius, opponentRadius * 2, opponentRadius * 2);

        // 4. Bottom-right Inner Shadow for depth
        const shadowGradient = ctx.createRadialGradient(
          absX + opponentRadius * 0.4, absY + opponentRadius * 0.4, 0,
          absX + opponentRadius * 0.4, absY + opponentRadius * 0.4, opponentRadius * 1.5
        );
        shadowGradient.addColorStop(0, 'rgba(0, 0, 0, 0.2)');
        shadowGradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = shadowGradient;
        ctx.fillRect(absX - opponentRadius, absY - opponentRadius, opponentRadius * 2, opponentRadius * 2);

        // 5. Restore and add white border
        ctx.restore();
        ctx.beginPath();
        ctx.arc(absX, absY, opponentRadius, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
        ctx.lineWidth = 1.5 * scale;
        ctx.stroke();
      });
    }

    // Draw players (only in non-tactical view) - same paint as the live field.
    if (!isTacticsBoardView) {
      const chips: PendingChip[] = [];
      players.forEach(player => {
        const spot = scene.disc(player);
        if (!spot || spot.bench) return;
        const nameColor = paintPlayerDisc(ctx, spot.x, spot.y, spot.r, scale, {
          isGoalie: player.isGoalie,
          color: player.color,
        });
        const chip = positionChipFor(player, spot, scale, formationSnapPoints, t);
        if (chip) chips.push(chip);
        if (showPlayerNames) {
          paintDiscName(ctx, player.nickname || player.name || '', spot.x, spot.y, spot.r, scale, nameColor);
        }
      });
      chips.forEach((chip) => paintPositionChip(ctx, chip.label, chip.x, chip.y, scale));
      paintBench(ctx, scene, players, {
        showNames: showPlayerNames,
        plateOf: (p) => benchPositionPlate(p, waitingPositions, slotLabels, t),
        isDue: () => false,
        chosenId: null,
        placeLabel: '',
      });
    }

    // Draw ball (only in tactics board view) with circular clipping to remove white background
    if (isTacticsBoardView && tacticalBallPosition && ballImage) {
      const ballRadius = PLAYER_RADIUS * 0.6 * scale;
      const { x: bx, y: by } = scene.at(tacticalBallPosition.relX, tacticalBallPosition.relY);

      // Save context for clipping
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
      ctx.shadowBlur = 5 * scale;
      ctx.shadowOffsetX = 2 * scale;
      ctx.shadowOffsetY = 3 * scale;

      // Create circular clipping path to mask out white background
      ctx.beginPath();
      ctx.arc(bx, by, ballRadius, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();

      // Draw image slightly larger to cut off edge artifacts
      const imageSize = ballRadius * BALL_IMAGE_OVERSCAN;
      ctx.drawImage(ballImage, bx - imageSize / 2, by - imageSize / 2, imageSize, imageSize);

      // Restore from clipping mask
      ctx.restore();

      // Draw border on top to hide any artifacts
      ctx.beginPath();
      ctx.arc(bx, by, ballRadius, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.5)';
      ctx.lineWidth = 1 * scale;
      ctx.stroke();
    }

    // Draw tactical discs (matches on-screen display with shadow effect)
    if (isTacticsBoardView) {
      const tacticalDiscRadius = PLAYER_RADIUS * 0.9 * scale;
      tacticalDiscs.forEach(disc => {
        if (typeof disc.relX !== 'number' || typeof disc.relY !== 'number') return;
        const { x: absX, y: absY } = scene.at(disc.relX, disc.relY);

        paintTacticalDisc(ctx, absX, absY, tacticalDiscRadius, scale, disc.type);
      });
    }

    return exportCanvas;
  }, [players, opponents, drawings, tacticalDiscs, tacticalBallPosition, ballImage, isTacticsBoardView, showPlayerNames, gameType, formationSnapPoints, waitingPositions, slotLabels, pitchOn, hasLane, benchPlaces, t]);

  // Expose canvas via ref for export functionality
  useImperativeHandle(ref, () => ({
    getCanvas: () => canvasRef.current,
    renderForExport,
  }), [renderForExport]);

  // --- Drawing Logic ---
  // Latest draw() reachable from stable listeners/timers (identity-free), so a
  // pending resume repaint can never be cancelled by a deps-driven cleanup.
  const drawRef = useRef<() => void>(() => {});
  // Bounded retry when a draw lands during transient zero-size layout (the
  // documented 100dvh glitch after returning from background): bailing with no
  // retry left the field permanently blank when layout settled back to the SAME
  // size (ResizeObserver then never fires). ~20 frames covers the settle.
  const zeroSizeRetriesRef = useRef(0);
  const MAX_ZERO_SIZE_RETRIES = 20;
  // Resume path requests an unconditional backing-store reallocation: Android
  // can return the MAIN canvas blank from hibernation with its size unchanged,
  // and only re-assigning width/height reliably re-creates the store.
  const forceCanvasReallocRef = useRef(false);

  const draw = useCallback(() => { 
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;

    // --- High-DPI Scaling --- 
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect(); 
    const cssWidth = rect.width;
    const cssHeight = rect.height;

    // Set the canvas buffer size to match the physical pixels. The resume path
    // forces the assignment even at unchanged size - see forceCanvasReallocRef.
    if (forceCanvasReallocRef.current || canvas.width !== cssWidth * dpr || canvas.height !== cssHeight * dpr) {
      canvas.width = cssWidth * dpr;
      canvas.height = cssHeight * dpr;
      forceCanvasReallocRef.current = false;
    }

    // Reset transform to default state before applying new scaling
    context.resetTransform();
    // Scale the context to draw in CSS pixels
    context.scale(dpr, dpr);
    // --- End High-DPI Scaling ---

    // Now use cssWidth and cssHeight for drawing calculations (W/H equivalent)
    const W = cssWidth;
    const H = cssHeight;

    // *** SAFETY CHECK: Ensure calculated CSS dimensions are valid ***
    if (W <= 0 || H <= 0 || !Number.isFinite(W) || !Number.isFinite(H)) {
      if (typeof jest === 'undefined') {
        logger.warn("Canvas dimensions are invalid, retrying draw:", { W, H });
      }
      // Transient layout (e.g. dvh settling after resume): retry a bounded
      // number of frames instead of giving up - if the final size equals the
      // pre-background size, no resize event will ever re-trigger us.
      if (zeroSizeRetriesRef.current < MAX_ZERO_SIZE_RETRIES && typeof requestAnimationFrame === 'function') {
        zeroSizeRetriesRef.current += 1;
        requestAnimationFrame(() => drawRef.current());
      }
      return;
    }
    zeroSizeRetriesRef.current = 0;
    const scene = sceneOn(W, H);

    // --- Draw Cached Background ---
    // Use prerendered background for performance
    // Background failure degrades gracefully (review of the flat-field bug):
    // a throw here used to abort the WHOLE draw via the ResizeObserver's
    // catch - discs, lines, everything. Now the frame renders without the
    // background instead.
    let backgroundCanvas: HTMLCanvasElement | null = null;
    try {
      backgroundCanvas = createFieldBackgroundCached(context, W, H, isTacticsBoardView, gameType, dpr, scene.pitch);
    } catch (error) {
      logger.error('[SoccerField] Background render failed - drawing without it:', error);
    }
    if (backgroundCanvas) {
      // The cache is a physical-resolution bitmap - blit it into the CSS-pixel
      // box (drawImage honours the current dpr scale) so it maps 1:1 to device
      // pixels and the lines render crisp.
      context.drawImage(backgroundCanvas, 0, 0, W, H);
    }
    paintBenchLaneGround(context, scene, gameType);

    // --- Draw Tactical Mode Overlays ---
    if (isTacticsBoardView) {
      context.strokeStyle = 'rgba(255, 255, 255, 0.5)';
      context.lineWidth = 2;
      context.strokeRect(0, 0, W, H);

      // Draw Tactical Grid Overlay
      context.strokeStyle = 'rgba(255, 255, 255, 0.1)';
      context.lineWidth = 1;
      const gridSpacing = 40;

      // Draw vertical lines
      for (let x = gridSpacing; x < W; x += gridSpacing) {
        context.beginPath();
        context.moveTo(x, 0);
        context.lineTo(x, H);
        context.stroke();
      }

      // Draw horizontal lines
      for (let y = gridSpacing; y < H; y += gridSpacing) {
        context.beginPath();
        context.moveTo(0, y);
        context.lineTo(W, y);
        context.stroke();
      }
    }

    // --- Draw User Drawings --- (lineWidth only change needed)
    context.strokeStyle = '#FB923C';
    context.lineWidth = 3; // No DPR scaling
    context.lineCap = 'round';
    context.lineJoin = 'round';
    drawings.forEach(path => {
      if (path.length < 2) return;
      
      const { x: startX, y: startY } = scene.at(path[0].relX, path[0].relY);
      if (!Number.isFinite(startX) || !Number.isFinite(startY)) {
        logger.warn("Skipping drawing path due to non-finite start point", path[0]);
        return; 
      }

      context.beginPath();
      context.moveTo(startX, startY);
      
      for (let i = 1; i < path.length; i++) {
        const { x: pointX, y: pointY } = scene.at(path[i].relX, path[i].relY);
        if (!Number.isFinite(pointX) || !Number.isFinite(pointY)) {
          logger.warn("Skipping drawing segment due to non-finite point", path[i]);
          context.stroke(); 
          context.beginPath();
          context.moveTo(pointX, pointY);
          continue;
        }
        context.lineTo(pointX, pointY);
      }
      context.stroke();
    });

    // --- Draw Opponents --- (No manual scaling needed)
    context.lineWidth = 1.5;
    const opponentRadius = FIELD_PLAYER_RADIUS * 0.9;
    if (!isTacticsBoardView) {
    opponents.forEach(opponent => {
      if (typeof opponent.relX !== 'number' || typeof opponent.relY !== 'number') {
        logger.warn("Skipping opponent due to invalid relX/relY", opponent);
        return;
      }
      const { x: absX, y: absY } = scene.at(opponent.relX, opponent.relY);
      if (!Number.isFinite(absX) || !Number.isFinite(absY)) {
        logger.warn("Skipping opponent due to non-finite calculated position", { opponent, absX, absY });
        return;
      }

      const baseColor = tinycolor('#DC2626'); // Opponent Red

      // 1. Base Disc Color
      context.beginPath();
      context.arc(absX, absY, opponentRadius, 0, Math.PI * 2);
      context.fillStyle = baseColor.toString();
      context.fill();

      // 2. Create a clipping mask
      context.save();
      context.beginPath();
      context.arc(absX, absY, opponentRadius, 0, Math.PI * 2);
      context.clip();

      // 3. Top-left Highlight (Sheen)
      const highlightGradient = context.createRadialGradient(
        absX - opponentRadius * 0.3, absY - opponentRadius * 0.3, 0,
        absX - opponentRadius * 0.3, absY - opponentRadius * 0.3, opponentRadius * 1.2
      );
      highlightGradient.addColorStop(0, 'rgba(255, 255, 255, 0.2)');
      highlightGradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
      context.fillStyle = highlightGradient;
      context.fillRect(absX - opponentRadius, absY - opponentRadius, opponentRadius * 2, opponentRadius * 2);

      // 4. Bottom-right Inner Shadow for depth
      const shadowGradient = context.createRadialGradient(
        absX + opponentRadius * 0.4, absY + opponentRadius * 0.4, 0,
        absX + opponentRadius * 0.4, absY + opponentRadius * 0.4, opponentRadius * 1.5
      );
      shadowGradient.addColorStop(0, 'rgba(0, 0, 0, 0.2)');
      shadowGradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
      context.fillStyle = shadowGradient;
      context.fillRect(absX - opponentRadius, absY - opponentRadius, opponentRadius * 2, opponentRadius * 2);
      
      // 5. Restore and add border
      context.restore();
      context.beginPath();
      context.arc(absX, absY, opponentRadius, 0, Math.PI * 2);
      context.strokeStyle = 'rgba(255, 255, 255, 0.7)';
      context.lineWidth = 1.5;
      context.stroke();
    });
    }

    // --- Draw Tactical Discs ---
    if (isTacticsBoardView) {
      const tacticalDiscRadius = PLAYER_RADIUS * 0.9;
      tacticalDiscs.forEach(disc => {
        const { x: absX, y: absY } = scene.at(disc.relX, disc.relY);
        if (!Number.isFinite(absX) || !Number.isFinite(absY)) {
          logger.warn("Skipping tactical disc due to non-finite calculated position", { disc, absX, absY });
          return;
        }

        paintTacticalDisc(context, absX, absY, tacticalDiscRadius, 1, disc.type);
      });
    }

    // --- Draw Tactical Ball ---
    if (isTacticsBoardView && tacticalBallPosition && ballImage) {
      const ballRadius = PLAYER_RADIUS * 0.6; // Increased size
      const { x: absX, y: absY } = scene.at(tacticalBallPosition.relX, tacticalBallPosition.relY);
      
      context.save();
      context.shadowColor = 'rgba(0, 0, 0, 0.4)';
      context.shadowBlur = 5;
      context.shadowOffsetX = 2;
      context.shadowOffsetY = 3;

      // Create a circular clipping path
      context.beginPath();
      context.arc(absX, absY, ballRadius, 0, Math.PI * 2);
      context.closePath();
      context.clip();

      // Slightly enlarge the image to cut off any edge artifacts
      const imageSize = ballRadius * BALL_IMAGE_OVERSCAN;
      context.drawImage(ballImage, absX - imageSize / 2, absY - imageSize / 2, imageSize, imageSize);
      
      // Restore from clipping mask before drawing the border
      context.restore();

      // Draw a clean border on top to hide any artifacts
      context.beginPath();
      context.arc(absX, absY, ballRadius, 0, Math.PI * 2);
      context.strokeStyle = 'rgba(0, 0, 0, 0.5)';
      context.lineWidth = 1;
      context.stroke();
    }

    // --- Draw Field Formation Positions (solid circles where players snap) ---
    if (formationSnapPoints && formationSnapPoints.length > 0 && !isTacticsBoardView) {
      const positionRadius = FIELD_PLAYER_RADIUS;

      formationSnapPoints.forEach(point => {
        // Skip GK position (at bottom) and sideline positions
        if (point.relY > 0.9 || isSidelinePosition(point.relX)) return;

        const { x: absX, y: absY } = scene.at(point.relX, point.relY, positionRadius);

        // Check if position is occupied by a player
        const isOccupied = isPositionOccupied(players, point.relX, point.relY);

        context.globalAlpha = isOccupied ? FIELD_POSITION_ALPHA_OCCUPIED : FIELD_POSITION_ALPHA_EMPTY;

        // Solid circle outline (not dashed)
        context.beginPath();
        context.arc(absX, absY, positionRadius, 0, Math.PI * 2);
        context.strokeStyle = 'rgba(255, 255, 255, 0.7)';
        context.lineWidth = 1.5;
        context.stroke();

        context.globalAlpha = 1.0;
      });
    }

    // --- Draw Players ---
    if (!isTacticsBoardView) {
      // Every chip is painted after every disc, so the next disc down cannot hide it.
      const chips: PendingChip[] = [];
      const paintOnPitch = (player: Player) => {
        const spot = scene.disc(player);
        if (!spot || spot.bench) return;
        const nameColor = paintPlayerDisc(context, spot.x, spot.y, spot.r, 1, {
          isGoalie: player.isGoalie,
          color: player.color,
        });

        // Selection ring for swap mode: amber means "selected".
        if (selectedPlayerForSwapId === player.id) {
          context.save();
          context.beginPath();
          context.arc(spot.x, spot.y, spot.r + 4, 0, Math.PI * 2);
          context.shadowColor = 'rgba(255, 178, 36, 0.6)';
          context.shadowBlur = 8;
          context.strokeStyle = DISC_ACTION;
          context.lineWidth = 3;
          context.stroke();
          context.restore();
        }

        if (showPlayerNames) {
          // The changes stand in the tags' place while the plan is on.
          const chip = planLayer ? null : positionChipFor(player, spot, 1, formationSnapPoints, t);
          if (chip) chips.push(chip);
          paintDiscName(context, player.nickname || player.name, spot.x, spot.y, spot.r, 1, nameColor);
        }
      };
      players.filter((p) => p.id !== draggingPlayerId).forEach(paintOnPitch);
      chips.forEach((chip) => paintPositionChip(context, chip.label, chip.x, chip.y, 1));
      paintBench(context, scene, players, {
        showNames: showPlayerNames,
        plateOf: (p) => {
          if (!planLayer) return benchPositionPlate(p, waitingPositions, slotLabels, t);
          const turn = benchTurns?.get(p.id);
          return turn ? { text: `${turn.minute}'`, sizePx: 12, late: turn.status === 'late' } : null;
        },
        isDue: (p) => planLayer !== undefined && benchTurns?.get(p.id)?.status === 'next',
        chosenId: selectedPlayerForSwapId,
        placeLabel: t('fieldTools.toBench', 'To bench'),
      });
      // The disc under the finger, over everything it passes.
      players.filter((p) => p.id === draggingPlayerId).forEach(paintOnPitch);
    }

    // --- The plan's changes, over every disc ---
    // The boxes feed the DOM buttons that open a position's list.
    syncChainHits(!isTacticsBoardView && planLayer ? drawPlanLayer(context, planLayer, players, scene) : []);
    const { place } = scene;
    syncBenchHits([
      ...players.flatMap((p) => {
        const spot = scene.disc(p);
        return spot?.bench
          ? [{ id: p.id, x: spot.x - BENCH_LANE_PX / 2, y: spot.y - spot.r, w: BENCH_LANE_PX, h: BENCH_UNIT_PX }]
          : [];
      }).sort((a, b) => a.y - b.y),
      ...(place ? [{ id: null, x: place.x - place.r, y: place.y - place.r, w: place.r * 2, h: place.r * 2 }] : []),
    ]);

    // --- End of draw ---
  }, [players, opponents, drawings, showPlayerNames, isTacticsBoardView, tacticalDiscs, tacticalBallPosition, ballImage, gameType, selectedPlayerForSwapId, draggingPlayerId, sceneOn, t, formationSnapPoints, planLayer, waitingPositions, benchTurns, slotLabels, syncChainHits, syncBenchHits]);

  // Add the new ResizeObserver effect
  useEffect(() => {
    const canvas = canvasRef.current;
    const parent = canvas?.parentElement; // Observe the parent which dictates size
    if (!parent || typeof ResizeObserver === 'undefined') {
        // Fallback for test environment or browsers without ResizeObserver
        if (typeof jest === 'undefined') {
          logger.warn('ResizeObserver not supported or parent not found');
        }
        // Consider adding back the window resize listener as a fallback?
        draw(); // Initial draw attempt
        return;
    }

    const resizeObserver = new ResizeObserver(entries => {
        // We are only observing one element, so entries[0] is fine
        if (entries[0]) {
            // Call draw whenever the observed element size changes. Guarded:
            // an exception here (e.g. drawImage from an invalidated source
            // canvas) would otherwise be swallowed by the observer and leave a
            // silently empty frame.
            try {
              draw();
            } catch (error) {
              logger.error('[SoccerField] Draw failed in ResizeObserver callback:', error);
            }
        }
    });

    // Start observing the parent element
    resizeObserver.observe(parent);

    // Cleanup function to disconnect the observer when the component unmounts
    return () => {
        resizeObserver.unobserve(parent);
        resizeObserver.disconnect();
    };
  }, [draw]); // Dependency on `draw` ensures the observer always uses the latest version

  // Keep drawRef pointing at the latest draw (listeners below are identity-free).
  useEffect(() => {
    drawRef.current = draw;
  }, [draw]);

  // Names and chips use the app's web fonts; a canvas paints with whatever is
  // loaded at draw time, so repaint once the fonts have arrived.
  useEffect(() => {
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    if (!fonts) return;
    let cancelled = false;
    const repaint = () => {
      if (!cancelled) drawRef.current();
    };
    fonts.ready?.then(repaint).catch(() => {});
    fonts.addEventListener?.('loadingdone', repaint);
    return () => {
      cancelled = true;
      fonts.removeEventListener?.('loadingdone', repaint);
    };
  }, []);

  // A hide/show while this component was UNMOUNTED (start screen, modals)
  // never reaches the listeners below - the module cache can then hold
  // same-key bitmaps whose backing store Android discarded, and the first
  // draw blits a blank background under perfectly healthy discs (owner
  // screenshot, guided-tour first entry). One background re-render per
  // match mount is trivial; trusting a pre-mount bitmap is not.
  useEffect(() => {
    invalidateFieldBackgroundCache();
  }, []);

  // Force redraw when the app returns from background (Android TWA / iOS Safari
  // bfcache). The ResizeObserver won't fire if the canvas size hasn't changed,
  // but both the cached background bitmap AND the main canvas backing store can
  // come back blank after a background period (owner-reported: flat green field
  // with no lines). Resilience over the old one-shot rAF:
  //  - the cache GENERATION is bumped (all pre-background bitmaps unreachable),
  //  - the main canvas backing store is force-reallocated on the next draw,
  //  - the repaint runs after a double rAF (layout settled) AND again after a
  //    delay, surviving a late WebView restore that overwrites the first paint,
  //  - pageshow (bfcache), window focus, and the app's own 'app-resume' event
  //    are handled too - some Android restore paths never fire visibilitychange.
  // Empty deps: everything routes through refs, so a pending repaint can never
  // be cancelled by a deps-driven effect cleanup mid-resume.
  useEffect(() => {
    let rafId1: number | null = null;
    let rafId2: number | null = null;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    const paint = () => {
      try {
        drawRef.current();
      } catch (error) {
        logger.error('[SoccerField] Failed to redraw canvas after resume:', error);
      }
    };

    const scheduleResumeRedraw = () => {
      invalidateFieldBackgroundCache();
      forceCanvasReallocRef.current = true;
      if (rafId1 !== null) cancelAnimationFrame(rafId1);
      if (rafId2 !== null) cancelAnimationFrame(rafId2);
      if (timeoutId !== null) clearTimeout(timeoutId);
      rafId1 = requestAnimationFrame(() => {
        rafId2 = requestAnimationFrame(paint);
      });
      // Second pass: a late WebView restore can replace the first paint with a
      // blank hibernation snapshot; repainting shortly after makes it stick.
      timeoutId = setTimeout(() => {
        forceCanvasReallocRef.current = true;
        paint();
      }, 300);
    };

    // Focus alone (desktop alt-tab, devtools clicks) must NOT invalidate the
    // cache and reallocate the canvas - only a focus following a real
    // background period, where the backing stores may have been discarded.
    let wasHidden = false;

    const handleVisibilityChange = () => {
      if (document.hidden) {
        wasHidden = true;
        // Entering background: retire the current bitmaps immediately so any
        // draw racing the freeze can't repopulate the map with doomed entries.
        invalidateFieldBackgroundCache();
      } else {
        wasHidden = false;
        scheduleResumeRedraw();
      }
    };
    const handlePageShow = (e: PageTransitionEvent) => {
      if (e.persisted) {
        wasHidden = false;
        scheduleResumeRedraw();
      }
    };
    const handleFocus = () => {
      // Recovery net for restore paths where visibilitychange never fired
      // visible again (some Android multi-window/screen-off sequences).
      if (!document.hidden && wasHidden) {
        wasHidden = false;
        scheduleResumeRedraw();
      }
    };
    const handleAppResume = () => {
      wasHidden = false;
      scheduleResumeRedraw();
    };

    // Chrome on Android can drop the GPU-backed canvas pixels without any
    // visibility event (or after the resume passes above already ran). The
    // browser restores the context by itself (contextlost is deliberately NOT
    // preventDefault-ed); repaint everything once it does. On loss, retire the
    // cached bitmaps so no draw in between blits a blank one.
    const canvas = canvasRef.current;
    const handleContextLost = () => {
      invalidateFieldBackgroundCache();
    };
    const handleContextRestored = () => {
      scheduleResumeRedraw();
    };

    canvas?.addEventListener('contextlost', handleContextLost);
    canvas?.addEventListener('contextrestored', handleContextRestored);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('app-resume', handleAppResume);
    return () => {
      canvas?.removeEventListener('contextlost', handleContextLost);
      canvas?.removeEventListener('contextrestored', handleContextRestored);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('app-resume', handleAppResume);
      if (rafId1 !== null) cancelAnimationFrame(rafId1);
      if (rafId2 !== null) cancelAnimationFrame(rafId2);
      if (timeoutId !== null) clearTimeout(timeoutId);
    };
  }, []);

  // --- Event Handlers --- 

  // --- Event Position Helper ---
  // The position of an event on the PITCH (0-1), wherever that is on the canvas.
  const getRelativeEventPosition = useCallback((
    e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement> | TouchEvent,
    specificTouchId?: number | null
  ): Point | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    let clientX: number, clientY: number;

    if ('touches' in e) { // Handle both React and native TouchEvents
        let touch: Touch | React.Touch | undefined;
        // Access changedTouches directly - it exists on both types
        const touches = e.changedTouches;
        if (specificTouchId !== undefined && specificTouchId !== null) {
            // Find the specific touch by identifier
            touch = Array.from(touches).find(t => t.identifier === specificTouchId);
        } else if (touches.length > 0) {
             // Fallback to the first changed touch if no specific ID
             touch = touches[0];
        }

        if (!touch) return null;
        clientX = touch.clientX;
        clientY = touch.clientY;
    } else { // It's a MouseEvent
      clientX = e.clientX;
      clientY = e.clientY;
    }

    // Check for invalid dimensions before calculating relative position
    if (rect.width <= 0 || rect.height <= 0) {
        logger.warn("Canvas has invalid dimensions, cannot calculate relative position.");
        return null;
    }

    const pitch = pitchOn(rect.width, rect.height);
    const relX = (clientX - rect.left - pitch.x) / pitch.w;
    const relY = (clientY - rect.top - pitch.y) / pitch.h;

    // Clamp values between 0 and 1 (optional, but good practice)
    const clampedX = Math.max(0, Math.min(1, relX));
    const clampedY = Math.max(0, Math.min(1, relY));

    return { relX: clampedX, relY: clampedY };
  }, [pitchOn]);

  /** Whether a point of the window is on a player's disc, where it is DRAWN (field or bench). */
  const isPointInPlayer = useCallback((clientX: number, clientY: number, player: Player): boolean => {
    const at = locate(clientX, clientY);
    const spot = at?.scene.disc(player);
    return !!at && !!spot && isOnDisc(spot, at.x, at.y);
  }, [locate]);

  /** Whether a point of the window is within `radius` of a stored point on the pitch. */
  const isPointNear = useCallback((clientX: number, clientY: number, { relX, relY }: Point, radius: number): boolean => {
    const at = locate(clientX, clientY);
    if (!at) return false;
    const spot = at.scene.at(relX, relY);
    return (at.x - spot.x) ** 2 + (at.y - spot.y) ** 2 <= radius * radius;
  }, [locate]);

  const isPointInOpponent = useCallback(
    (clientX: number, clientY: number, opponent: Opponent) =>
      // Opponent discs are slightly smaller.
      isPointNear(clientX, clientY, opponent, FIELD_PLAYER_RADIUS * 0.9),
    [isPointNear],
  );

  const isPointInTacticalDisc = useCallback(
    (clientX: number, clientY: number, disc: TacticalDisc) => isPointNear(clientX, clientY, disc, PLAYER_RADIUS),
    [isPointNear],
  );

  const isPointInBall = useCallback(
    // A larger radius than the ball is drawn with.
    (clientX: number, clientY: number) =>
      tacticalBallPosition !== null && isPointNear(clientX, clientY, tacticalBallPosition, PLAYER_RADIUS),
    [isPointNear, tacticalBallPosition],
  );

  /**
   * Where a player picked from the bar lands for a tap: on the bench, a free
   * place there as it is stored; anywhere else exactly where the tap was.
   */
  const placementTarget = useCallback((clientX: number, clientY: number, fallback: Point): Point => {
    const at = locate(clientX, clientY);
    if (!at) return fallback;
    const placed = players.find((p) => p.id === placingPlayerId);
    if (benchTargetAt(at, placingPlayerId)) {
      return placed && isOnBench(placed)
        ? { relX: placed.relX as number, relY: placed.relY as number }
        : benchSpotFor(placingPlayerId ?? '');
    }
    // On a player on the pitch: exactly that player's spot, so the placement
    // replaces them (they go to the bench, C10) instead of landing on top.
    const occupant = players.find(
      (p) =>
        p.id !== draggingPlayerFromBarInfo?.id &&
        typeof p.relX === 'number' &&
        typeof p.relY === 'number' &&
        !isSidelinePosition(p.relX) &&
        isPointInPlayer(clientX, clientY, p),
    );
    return occupant ? { relX: occupant.relX as number, relY: occupant.relY as number } : onPitch(fallback);
  }, [locate, benchTargetAt, benchSpotFor, placingPlayerId, players, draggingPlayerFromBarInfo, isPointInPlayer]);

  // Helper to find an empty place (formation snap point, or the bench) at the given coordinates
  const findEmptyPositionAtPoint = useCallback((eventClientX: number, eventClientY: number): { relX: number; relY: number } | null => {
    const at = locate(eventClientX, eventClientY);
    if (!at) return null;
    for (const point of formationSnapPoints ?? []) {
      if (isSidelinePosition(point.relX)) continue; // a sub slot: the bench, below
      const spot = at.scene.at(point.relX, point.relY, FIELD_PLAYER_RADIUS);
      const isHit = (at.x - spot.x) ** 2 + (at.y - spot.y) ** 2 <= FIELD_PLAYER_RADIUS * FIELD_PLAYER_RADIUS;
      if (isHit && !isPositionOccupied(players, point.relX, point.relY)) return { relX: point.relX, relY: point.relY };
    }
    // A field player goes to the bench by its place, or anywhere in the lane.
    if (!withBenchPlace || !placingPlayerId) return null;
    const { lane, place } = at.scene;
    const isOnPlace = place !== null && Math.hypot(at.x - place.x, at.y - place.y) <= place.r;
    return isOnPlace || (lane && at.x >= lane.x) ? benchSpotFor(placingPlayerId) : null;
  }, [formationSnapPoints, locate, players, withBenchPlace, placingPlayerId, benchSpotFor]);

  // --- Mouse/Touch Handlers (Logic largely the same, but use CSS size for abs calcs) ---
    const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (e.button !== 0) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const relPos = getRelativeEventPosition(e);
      if (!relPos) return;

    if (isTacticsBoardView) {
      if (e.detail === 2) {
        for (const disc of tacticalDiscs) {
          if (isPointInTacticalDisc(e.clientX, e.clientY, disc)) {
            if (disc.type === 'home') {
              onToggleTacticalDiscType(disc.id);
            } else {
              onTacticalDiscRemove(disc.id);
            }
            return;
          }
        }
      }
      if (isPointInBall(e.clientX, e.clientY)) {
        setIsDraggingBall(true);
        if (canvasRef.current) canvasRef.current.style.cursor = 'grabbing';
        return;
      }
      for (const disc of tacticalDiscs) {
        if (isPointInTacticalDisc(e.clientX, e.clientY, disc)) {
          setIsDraggingTacticalDisc(true);
          setDraggingTacticalDiscId(disc.id);
          if (canvasRef.current) canvasRef.current.style.cursor = 'grabbing';
          return;
        }
      }
    } else {
    // *** Check if placing a tapped player ***
    if (draggingPlayerFromBarInfo) {
      logger.log("Field MouseDown: Placing player from bar tap:", draggingPlayerFromBarInfo.id);
      const target = placementTarget(e.clientX, e.clientY, relPos);
      onPlayerDrop(draggingPlayerFromBarInfo.id, target.relX, target.relY);
      // IMPORTANT: Clear the selection state after placing
      // This needs to happen in the parent (page.tsx), 
      // so we might need a new callback prop like `onPlayerPlaceFromBar()` 
      // OR rely on handleDropOnField in page.tsx to clear it.
        // For now, let's assume handleDropOnField in page.tsx clears draggingPlayerFromBarInfo.
      // For now, let's assume handleDropOnField in page.tsx clears draggingPlayerFromBarInfo.
      return; // Don't proceed with other actions
    }

    // Double-click check
    if (e.detail === 2) {
      for (const player of players) {
        // Pass event clientX/Y and the player object
        if (isPointInPlayer(e.clientX, e.clientY, player)) {
          onPlayerRemove(player.id);
          return;
        }
      }
      for (const opponent of opponents) {
        // Pass event clientX/Y and the opponent object
        if (isPointInOpponent(e.clientX, e.clientY, opponent)) {
          onOpponentRemove(opponent.id);
          return;
        }
      }
    }

      // Drag check
      for (const player of players) {
        // Pass event clientX/Y and the player object
        if (isPointInPlayer(e.clientX, e.clientY, player)) {
          setSelectedPlayerForSwapId(null);
          lastPlayerDragRelPosRef.current = { relX: player.relX ?? relPos.relX, relY: player.relY ?? relPos.relY };
          playerDragOriginRef.current = lastPlayerDragRelPosRef.current;
          setIsDraggingPlayer(true);
          setDraggingPlayerId(player.id);
          if (canvasRef.current) canvasRef.current.style.cursor = 'grabbing';
          return;
        }
      }
    for (const opponent of opponents) {
        // Pass event clientX/Y and the opponent object
        if (isPointInOpponent(e.clientX, e.clientY, opponent)) {
            setIsDraggingOpponent(true);
            setDraggingOpponentId(opponent.id);
            if (canvasRef.current) canvasRef.current.style.cursor = 'grabbing';
            return;
          }
        }
    }

    // Start drawing (only if drawing mode is enabled AND in tactics mode)
    // Guard against stale isDrawingEnabled from storage when tactics mode is off
    if (isDrawingEnabled && isTacticsBoardView) {
      setIsDrawing(true);
      onDrawingStart(relPos); // Pass relative pos
      if (canvasRef.current) canvasRef.current.style.cursor = 'crosshair';
    }
  };

    const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const relPos = getRelativeEventPosition(e);
      if (!relPos) return;

      if (isDraggingTacticalDisc && draggingTacticalDiscId) {
        onTacticalDiscMove(draggingTacticalDiscId, relPos.relX, relPos.relY);
      } else if (isDraggingPlayer && draggingPlayerId) {
        dragPlayerTo(draggingPlayerId, e.clientX, e.clientY, relPos);
      } else if (isDraggingOpponent && draggingOpponentId) {
        onOpponentMove(draggingOpponentId, relPos.relX, relPos.relY); // Pass relative
      } else if (isDrawing) {
        onDrawingAddPoint(relPos); // Pass relative
    } else {
      // Hover check
      let hovering = false;
      if (isTacticsBoardView) {
        for (const disc of tacticalDiscs) {
          if (isPointInTacticalDisc(e.clientX, e.clientY, disc)) { hovering = true; break; }
        }
      } else {
      for (const player of players) {
        // Pass event clientX/Y and the player object
        if (isPointInPlayer(e.clientX, e.clientY, player)) { hovering = true; break; }
      }
      if (!hovering) {
          for (const opponent of opponents) {
              // Pass event clientX/Y and the opponent object
              if (isPointInOpponent(e.clientX, e.clientY, opponent)) { hovering = true; break; }
            }
          }
      }
      if (canvasRef.current) {
        canvasRef.current.style.cursor = hovering ? 'grab' : 'default';
      }
    }
  };

    const handleMouseUp = () => {
      if (isDraggingBall) {
        onTacticalBallMoveEnd();
        setIsDraggingBall(false);
      } else if (isDraggingTacticalDisc) {
        onTacticalDiscMoveEnd();
        setIsDraggingTacticalDisc(false);
        setDraggingTacticalDiscId(null);
      } else if (isDraggingPlayer) {
        let handledAsSwap = false;
        if (draggingPlayerId) {
          handledAsSwap = settlePlayer(draggingPlayerId);
        }
        if (!handledAsSwap) onPlayerMoveEnd(draggingPlayerId ? [draggingPlayerId] : undefined);
        playerDragOriginRef.current = null;
        setIsDraggingPlayer(false);
        setDraggingPlayerId(null);
        lastPlayerDragRelPosRef.current = null;
      } else if (isDraggingOpponent && draggingOpponentId) {
          onOpponentMoveEnd(draggingOpponentId);
          setIsDraggingOpponent(false);
          setDraggingOpponentId(null);
      } else if (isDrawing) {
        onDrawingEnd();
        setIsDrawing(false);
      }
      if (canvasRef.current) canvasRef.current.style.cursor = 'default';
    };

  const handleMouseLeave = () => {
    handleMouseUp(); // Treat leave same as mouse up
  };

  // If drawing mode is disabled while an active drawing is in progress, end it gracefully
  useEffect(() => {
    if (!isDrawingEnabled && isDrawing) {
      onDrawingEnd();
      setIsDrawing(false);
      if (canvasRef.current) canvasRef.current.style.cursor = 'default';
    }
  }, [isDrawingEnabled, isDrawing, onDrawingEnd]);

  // --- Touch Handlers ---
  const handleTouchStart = useCallback((e: TouchEvent) => {
      if (e.touches.length > 1) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const touch = e.touches[0];
      const touchId = touch.identifier;
      setActiveTouchId(touchId);
      const relPos = getRelativeEventPosition(e, touchId);
      if (!relPos) { setActiveTouchId(null); return; }

    touchExceededTapThresholdRef.current = false;
    suppressTapActionRef.current = false;
    touchStartTargetRef.current = null;
    touchDraggingPlayerIdRef.current = null;
    dragPointRef.current = null;
    const at = locate(touch.clientX, touch.clientY);
    const inScrollingLane = !!at?.scene.lane && at.scene.scrollMax > 0 && at.x >= at.scene.lane.x;
    laneScrollDragRef.current = inScrollingLane
      ? { x: touch.clientX, y: touch.clientY, from: at.scene.scroll, active: false }
      : null;

      // *** Check if placing a tapped player ***
      // (In a lane that scrolls it waits for the finger to lift: this may be a scroll.)
      if (draggingPlayerFromBarInfo && !inScrollingLane) {
          logger.log("Field TouchStart: Placing player from bar tap:", draggingPlayerFromBarInfo.id);
          // Don't preventDefault here for placing, allow potential scroll if placement fails
          const target = placementTarget(touch.clientX, touch.clientY, relPos);
          onPlayerDropViaTouch(target.relX, target.relY);
          touchExceededTapThresholdRef.current = true;
          touchStartTargetRef.current = null;
          setActiveTouchId(null); 
          return; 
      }

    const now = Date.now();
    let tappedTargetId: string | null = null;
    let tappedTargetType: 'player' | 'opponent' | 'tactical' | 'ball' | 'emptyPosition' | null = null;
    let emptyPositionCoords: { relX: number; relY: number } | undefined;

    // Check for ball first, as it might be on top of other elements.
    // Only in tactics view (matching the mouse path): the ball is only drawn
    // there, but its position is always defined — an ungated hit-test creates
    // an invisible touch dead zone in normal view at the ball's position
    // (default: center field, the kickoff spot).
    if (isTacticsBoardView && isPointInBall(touch.clientX, touch.clientY)) {
      tappedTargetType = 'ball';
    } else if (isTacticsBoardView) {
      // Tactical disc interactions
      for (const disc of tacticalDiscs) {
        if (isPointInTacticalDisc(touch.clientX, touch.clientY, disc)) {
          tappedTargetId = disc.id;
          tappedTargetType = 'tactical';
          break;
        }
      }
      } else {
        // Normal view player/opponent interactions
        for (const player of players) {
          if (isPointInPlayer(touch.clientX, touch.clientY, player)) {
            tappedTargetId = player.id;
            tappedTargetType = 'player';
            break;
          }
        }
      if (!tappedTargetId) {
        for (const opponent of opponents) {
          if (isPointInOpponent(touch.clientX, touch.clientY, opponent)) {
            tappedTargetId = opponent.id;
            tappedTargetType = 'opponent';
            break;
          }
        }
      }
      // Check for empty position tap (formation snap points or sub slots)
      // UX design: Only enabled when a player is selected. User flow:
      // 1. Tap a player to select them (highlighted with selection ring)
      // 2. Tap an empty position to move the selected player there
      // This prevents accidental moves and makes the interaction intentional.
      if (!tappedTargetId && selectedPlayerForSwapId) {
        const emptyPos = findEmptyPositionAtPoint(touch.clientX, touch.clientY);
        if (emptyPos) {
          tappedTargetType = 'emptyPosition';
          emptyPositionCoords = emptyPos;
        }
      }
      }

      touchStartTargetRef.current = {
        clientX: touch.clientX,
        clientY: touch.clientY,
        targetId: tappedTargetId,
        targetType: tappedTargetType,
        emptyPositionCoords,
      };

      if (!isTacticsBoardView && !inScrollingLane && tappedTargetType !== 'player' && tappedTargetType !== 'emptyPosition') {
        setSelectedPlayerForSwapId(null);
      }

      // Double Tap Logic
      const absEventX = touch.clientX - rect.left;
      const absEventY = touch.clientY - rect.top;
      if (lastTapInfo && (tappedTargetId && lastTapInfo.targetId === tappedTargetId || tappedTargetType === 'ball' && lastTapInfo.targetType === 'ball')) {
      const timeDiff = now - lastTapInfo.time;
      const distDiff = Math.sqrt(Math.pow(absEventX - lastTapInfo.x, 2) + Math.pow(absEventY - lastTapInfo.y, 2));
      if (timeDiff < DOUBLE_TAP_TIME_THRESHOLD && distDiff < DOUBLE_TAP_POS_THRESHOLD) {
          if (tappedTargetType === 'player' && tappedTargetId) {
            onPlayerRemove(tappedTargetId);
            setSelectedPlayerForSwapId(prev => (prev === tappedTargetId ? null : prev));
          } else if (tappedTargetType === 'opponent' && tappedTargetId) {
            onOpponentRemove(tappedTargetId);
          } else if (tappedTargetType === 'tactical' && tappedTargetId) {
            const disc = tacticalDiscs.find(d => d.id === tappedTargetId);
            if (disc) {
            if (disc.type === 'home') {
              onToggleTacticalDiscType(disc.id);
            } else {
              onTacticalDiscRemove(disc.id);
            }
          }
          }
          setLastTapInfo(null);
          setActiveTouchId(null);
          suppressTapActionRef.current = true;
          touchStartTargetRef.current = null;
          touchExceededTapThresholdRef.current = true;
          e.preventDefault();
          return;
        }
      }
      setLastTapInfo({ time: now, x: absEventX, y: absEventY, targetId: tappedTargetId, targetType: tappedTargetType });

      // Start Dragging or Drawing
      if (tappedTargetType === 'ball') {
        setIsDraggingBall(true);
        touchExceededTapThresholdRef.current = true;
        e.preventDefault();
      } else if (tappedTargetType === 'player' && tappedTargetId) {
        // Player drag is started on touch-move once the finger moves past a threshold.
        e.preventDefault();
      } else if (tappedTargetType === 'opponent' && tappedTargetId) {
        setIsDraggingOpponent(true);
        setDraggingOpponentId(tappedTargetId);
        touchExceededTapThresholdRef.current = true;
        e.preventDefault();
      } else if (tappedTargetType === 'tactical' && tappedTargetId) {
        setIsDraggingTacticalDisc(true);
        setDraggingTacticalDiscId(tappedTargetId);
        touchExceededTapThresholdRef.current = true;
        e.preventDefault();
      } else if (!draggingPlayerFromBarInfo && isDrawingEnabled && isTacticsBoardView) {
        // Only allow drawing in tactics mode (guard against stale isDrawingEnabled)
        // If a previous stroke didn't finalize (missed touchend), finalize it now
        if (isDrawing) {
        onDrawingEnd();
        setIsDrawing(false);
      }
        setIsDrawing(true);
        onDrawingStart(relPos);
        touchExceededTapThresholdRef.current = true;
        e.preventDefault();
      }
    }, [
      getRelativeEventPosition,
      isPointInBall, isTacticsBoardView, tacticalDiscs, onToggleTacticalDiscType, onTacticalDiscRemove, isPointInTacticalDisc,
      players, onPlayerRemove, isPointInPlayer, opponents, onOpponentRemove, isPointInOpponent,
    draggingPlayerFromBarInfo, onPlayerDropViaTouch, placementTarget,
    lastTapInfo, onDrawingStart, isDrawingEnabled, isDrawing, onDrawingEnd,
    findEmptyPositionAtPoint, selectedPlayerForSwapId, locate
  ]);

  /** Scrolls the bench lane, within what there is to scroll. */
  const scrollLaneTo = useCallback((to: number) => {
    const max = locate(0, 0)?.scene.scrollMax ?? 0;
    setLaneScroll(Math.max(0, Math.min(to, max)));
  }, [locate]);

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const at = locate(e.clientX, e.clientY);
    if (at?.scene.lane && at.x >= at.scene.lane.x) scrollLaneTo(at.scene.scroll + e.deltaY);
  };

  /** A tap on one of our discs: chooses it, lets go of it, or completes a swap with the chosen one. */
  const tapPlayer = useCallback((playerId: string) => {
    if (!selectedPlayerForSwapId) {
      setSelectedPlayerForSwapId(playerId);
      const tapped = players.find(p => p.id === playerId);
      if (tapped && isOnBench(tapped)) onBenchPlayerSelect?.();
      return;
    }
    if (selectedPlayerForSwapId !== playerId) onPlayersSwap?.(selectedPlayerForSwapId, playerId);
    setSelectedPlayerForSwapId(null);
  }, [selectedPlayerForSwapId, players, onBenchPlayerSelect, onPlayersSwap]);

  /** The chosen player takes an empty place. */
  const moveChosenTo = useCallback(({ relX, relY }: Point) => {
    if (!selectedPlayerForSwapId) return;
    onPlayerMove(selectedPlayerForSwapId, relX, relY);
    onPlayerMoveEnd([selectedPlayerForSwapId]); // Trigger goalie detection and history save
    setSelectedPlayerForSwapId(null);
  }, [selectedPlayerForSwapId, onPlayerMove, onPlayerMoveEnd]);

  const handleTouchMove = useCallback((e: TouchEvent) => {
      if (activeTouchId === null) return;

      const currentTouch = Array.from(e.changedTouches).find(t => t.identifier === activeTouchId);
      if (!currentTouch) return;

      // Up or down in a lane that scrolls: the lane moves, not the disc under the finger.
      const laneDrag = laneScrollDragRef.current;
      if (laneDrag) {
        const dx = currentTouch.clientX - laneDrag.x;
        const dy = currentTouch.clientY - laneDrag.y;
        if (!laneDrag.active && dx * dx + dy * dy >= TAP_TO_DRAG_THRESHOLD_SQ) {
          if (Math.abs(dy) > Math.abs(dx)) {
            laneDrag.active = true;
            touchExceededTapThresholdRef.current = true;
          } else {
            laneScrollDragRef.current = null;
          }
        }
        if (laneDrag.active) {
          e.preventDefault();
          const at = locate(currentTouch.clientX, currentTouch.clientY);
          const hasLeftLane = !!at?.scene.lane && at.x < at.scene.lane.x;
          if (!hasLeftLane || draggingPlayerFromBarInfo || touchStartTargetRef.current?.targetType !== 'player') {
            scrollLaneTo(laneDrag.from - dy);
            return;
          }
          // Out on the pitch: the disc the finger started on comes along (below).
          laneScrollDragRef.current = null;
        }
      }

      let isDraggingPlayerForMove = isDraggingPlayer;
      let draggingPlayerIdForMove = draggingPlayerId;
      const touchStartTarget = touchStartTargetRef.current;

      if (
        !isDraggingPlayerForMove &&
        !isDraggingBall &&
        !isDraggingOpponent &&
        !isDraggingTacticalDisc &&
        !isDrawing &&
        !isTacticsBoardView &&
        touchStartTarget?.targetType === 'player' &&
        touchStartTarget.targetId
      ) {
        const dx = currentTouch.clientX - touchStartTarget.clientX;
        const dy = currentTouch.clientY - touchStartTarget.clientY;
        const distSq = dx * dx + dy * dy;
      if (distSq >= TAP_TO_DRAG_THRESHOLD_SQ) {
        touchExceededTapThresholdRef.current = true;
        setSelectedPlayerForSwapId(null);
        setIsDraggingPlayer(true);
        setDraggingPlayerId(touchStartTarget.targetId);
        {
          const origin = playersListRef.current.find(p => p.id === touchStartTarget.targetId);
          playerDragOriginRef.current =
            origin && typeof origin.relX === 'number' && typeof origin.relY === 'number'
              ? { relX: origin.relX, relY: origin.relY }
              : null;
        }
        touchDraggingPlayerIdRef.current = touchStartTarget.targetId;
        isDraggingPlayerForMove = true;
        draggingPlayerIdForMove = touchStartTarget.targetId;
      }
    }

      if (isDraggingBall || isDraggingPlayerForMove || isDraggingOpponent || isDrawing || isDraggingTacticalDisc) {
        e.preventDefault();
      }

      const pos = getRelativeEventPosition(e, activeTouchId);
      if (!pos) return;

      if (isDraggingBall) {
        onTacticalBallMove(pos);
      } else if (isDraggingTacticalDisc && draggingTacticalDiscId) {
        onTacticalDiscMove(draggingTacticalDiscId, pos.relX, pos.relY);
    } else if (isDraggingPlayerForMove && draggingPlayerIdForMove) {
      touchDraggingPlayerIdRef.current = draggingPlayerIdForMove;
      dragPlayerTo(draggingPlayerIdForMove, currentTouch.clientX, currentTouch.clientY, pos);
    } else if (isDraggingOpponent && draggingOpponentId) {
      onOpponentMove(draggingOpponentId, pos.relX, pos.relY);
    } else if (isDrawing) {
      onDrawingAddPoint(pos);
    }
  }, [getRelativeEventPosition, activeTouchId, isDrawing, isDraggingPlayer, isDraggingOpponent, draggingPlayerId, draggingOpponentId, dragPlayerTo, onOpponentMove, onDrawingAddPoint, isDraggingTacticalDisc, draggingTacticalDiscId, onTacticalDiscMove, isDraggingBall, onTacticalBallMove, isTacticsBoardView, scrollLaneTo, locate, draggingPlayerFromBarInfo]);

  const finalizeTouchEnd = useCallback(() => {
      const touchStartTarget = touchStartTargetRef.current;
      const shouldHandleTap =
        !suppressTapActionRef.current &&
        !touchExceededTapThresholdRef.current &&
        !isDraggingBall &&
        !isDraggingTacticalDisc &&
        !isDraggingPlayer &&
        !isDraggingOpponent &&
        !isDrawing;

      if (isDraggingBall) {
        onTacticalBallMoveEnd();
        setIsDraggingBall(false);
      } else if (isDraggingTacticalDisc) {
        onTacticalDiscMoveEnd();
        setIsDraggingTacticalDisc(false);
        setDraggingTacticalDiscId(null);
    } else if (isDraggingPlayer || touchDraggingPlayerIdRef.current) {
      const playerId = draggingPlayerId ?? touchDraggingPlayerIdRef.current;
      let handledAsSwap = false;
      if (playerId) {
        handledAsSwap = settlePlayer(playerId);
      }
      if (!handledAsSwap) onPlayerMoveEnd(playerId ? [playerId] : undefined);
      playerDragOriginRef.current = null;
      setIsDraggingPlayer(false);
      setDraggingPlayerId(null);
      lastPlayerDragRelPosRef.current = null;
      touchDraggingPlayerIdRef.current = null;
    } else if (isDraggingOpponent && draggingOpponentId) {
      onOpponentMoveEnd(draggingOpponentId);
      setIsDraggingOpponent(false);
      setDraggingOpponentId(null);
    } else if (isDrawing) {
      onDrawingEnd();
      setIsDrawing(false);
    } else if (isDraggingTacticalDisc) {
      onTacticalDiscMoveEnd();
      setIsDraggingTacticalDisc(false);
      setDraggingTacticalDiscId(null);
    }

      if (draggingPlayerFromBarInfo) {
        if (laneScrollDragRef.current && shouldHandleTap) {
          const { x, y } = laneScrollDragRef.current;
          const target = placementTarget(x, y, { relX: PITCH_MAX_X, relY: 0.5 });
          onPlayerDropViaTouch(target.relX, target.relY);
        } else if (!laneScrollDragRef.current) {
          onPlayerDragCancelViaTouch();
        }
      } else if (!isTacticsBoardView && shouldHandleTap) {
        if (touchStartTarget?.targetType === 'player' && touchStartTarget.targetId) {
          tapPlayer(touchStartTarget.targetId);
        } else if (touchStartTarget?.targetType === 'emptyPosition' && touchStartTarget.emptyPositionCoords) {
          moveChosenTo(touchStartTarget.emptyPositionCoords);
        } else if (!touchStartTarget?.targetType) {
          setSelectedPlayerForSwapId(null);
        }
      }

    laneScrollDragRef.current = null;
    dragPointRef.current = null;
    touchStartTargetRef.current = null;
    touchExceededTapThresholdRef.current = false;
    suppressTapActionRef.current = false;
    touchDraggingPlayerIdRef.current = null;
    setActiveTouchId(null);
  }, [
    isDraggingBall,
    isDraggingTacticalDisc,
    isDraggingPlayer,
      isDraggingOpponent,
      draggingOpponentId,
      isDrawing,
      draggingPlayerFromBarInfo,
      onPlayerMoveEnd,
      onOpponentMoveEnd,
      onDrawingEnd,
    onPlayerDragCancelViaTouch,
    onPlayerDropViaTouch,
    placementTarget,
    isTacticsBoardView,
    tapPlayer,
    moveChosenTo,
    draggingPlayerId,
    settlePlayer,
    onTacticalDiscMoveEnd,
    onTacticalBallMoveEnd,
  ]);

  // Keep a stable ref for active touch ID to avoid re-registering native listeners
  const activeTouchIdRef = useRef<number | null>(null);
  useEffect(() => { activeTouchIdRef.current = activeTouchId; }, [activeTouchId]);
  const handleDragOver = (e: React.DragEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  };

  const handleDrop = (e: React.DragEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const data = e.dataTransfer.getData('application/json'); 
    if (!data) return;
    let droppedPlayerId: string;
    try {
        const parsedData = JSON.parse(data);
        droppedPlayerId = parsedData.id;
        if (!droppedPlayerId) throw new Error("ID missing");
    } catch (error) { logger.error("Drop data error:", error); return; }

    const relPos = getRelativeEventPosition(e);
    if (!relPos) return;
    const target = placementTarget(e.clientX, e.clientY, relPos);
    onPlayerDrop(droppedPlayerId, target.relX, target.relY); // Pass relative coords
    if (canvasRef.current) canvasRef.current.style.cursor = 'default';
  };

  // --- Effect for Manual Event Listeners --- 
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    // Add listeners manually with passive: false for start/move so we can preventDefault
    canvas.addEventListener('touchstart', handleTouchStart, { passive: false });
    canvas.addEventListener('touchmove', handleTouchMove, { passive: false });
    // End/cancel: native listeners to reliably catch stroke ends even if finger leaves canvas
    const nativeTouchEnd = (e: TouchEvent) => {
      // If we track a specific touch, ensure its end is part of this event
      const trackedId = activeTouchIdRef.current;
      if (trackedId !== null) {
        let ended = false;
        for (let i = 0; i < e.changedTouches.length; i++) {
          if (e.changedTouches[i].identifier === trackedId) { ended = true; break; }
        }
        if (!ended) return;
      }
      finalizeTouchEnd();
    };
    canvas.addEventListener('touchend', nativeTouchEnd, { passive: true });
    canvas.addEventListener('touchcancel', nativeTouchEnd, { passive: true });

    // Cleanup function to remove the listeners
    return () => {
      canvas.removeEventListener('touchstart', handleTouchStart);
      canvas.removeEventListener('touchmove', handleTouchMove);
      canvas.removeEventListener('touchend', nativeTouchEnd);
      canvas.removeEventListener('touchcancel', nativeTouchEnd);
    };
  }, [handleTouchStart, handleTouchMove, finalizeTouchEnd]); // Stable listener; uses refs for touch id

  // The open list closes when its position has nothing left to list (the change
  // was made, the plan switched off), so it cannot come back by itself later.
  const openPosition = openChainIndex !== null && !isTacticsBoardView ? planLayer?.positions[openChainIndex] : undefined;
  if (openChainIndex !== null && !openPosition?.turns.length) setOpenChainIndex(null);

  /** What a bench disc's plate and ring say, in words. */
  const benchStateOf = (player: Player): string => {
    if (!planLayer) return benchPositionPlate(player, waitingPositions, slotLabels, t)?.text ?? '';
    const turn = benchTurns?.get(player.id);
    if (!turn) return t('fieldTools.benchNoSub', 'no planned sub');
    const { minute } = turn;
    if (turn.status === 'late') return t('fieldTools.benchLate', 'sub late, was due at {{minute}} min', { minute });
    if (turn.status === 'next') return t('fieldTools.benchNext', 'sub coming up at {{minute}} min', { minute });
    return t('fieldTools.benchAt', 'sub at {{minute}} min', { minute });
  };

  // --- Render Canvas ---
  // Use field-specific background color to prevent flash when loading futsal games
  const fieldBackgroundColor = getFieldConfig(gameType).style.fieldColor;

  return (
    <div
      className="w-full h-full relative"
      style={{ backgroundColor: fieldBackgroundColor }}
      data-testid="soccer-field"
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={t('soccerField.ariaLabel', 'Soccer field with player positions and tactical drawings')}
        className="absolute top-0 left-0 w-full h-full touch-none" // Added touch-none
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseLeave}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
        onWheel={handleWheel}
      />
      {/* The bench for a screen reader and the keyboard: each disc's name and
          state. A finger goes through to the canvas, where a disc can also be
          dragged. */}
      {benchHits.length > 0 && !isTacticsBoardView && (
        <div
          role="group"
          aria-label={t('fieldTools.bench', 'Bench')}
          className="absolute inset-0 overflow-hidden pointer-events-none"
          data-testid="bench"
        >
          {benchHits.map((hit) => {
            const style = { left: hit.x, top: hit.y, width: hit.w, height: hit.h };
            const className = 'absolute rounded-full bg-transparent focus:outline-none focus-visible:ring-2 focus-visible:ring-white/80';
            if (hit.id === null) {
              return selectedPlayerForSwapId ? (
                <button
                  key="place"
                  type="button"
                  className={className}
                  style={style}
                  onClick={() => moveChosenTo(benchSpotFor(selectedPlayerForSwapId))}
                  aria-label={t('fieldTools.toBench', 'To bench')}
                  data-testid="bench-place"
                />
              ) : null;
            }
            const id = hit.id;
            const player = players.find((p) => p.id === id);
            if (!player) return null;
            return (
              <button
                key={id}
                type="button"
                className={className}
                style={style}
                onClick={() => tapPlayer(id)}
                onFocus={() => {
                  // Tabbed to while scrolled out of the lane.
                  const height = canvasRef.current?.getBoundingClientRect().height ?? 0;
                  if (hit.y < 0) scrollLaneTo(laneScroll + hit.y - 5);
                  else if (hit.y + hit.h > height) scrollLaneTo(laneScroll + hit.y + hit.h - height + 5);
                }}
                aria-pressed={selectedPlayerForSwapId === id}
                aria-label={[player.nickname || player.name, benchStateOf(player)].filter(Boolean).join(', ')}
                data-testid="bench-disc"
              />
            );
          })}
        </div>
      )}
      {/* A box is drawn on the canvas but pressed as a real button laid over
          it: focusable, labelled, and it opens the position's whole list.
          While a player is being placed it lets the tap through to the pitch. */}
      {chainHits.map((hit) => {
        const pos = planLayer?.positions[hit.index];
        if (!pos) return null;
        return (
          <button
            key={`${pos.positionLabel}-${hit.index}`}
            type="button"
            onClick={() => setOpenChainIndex(hit.index)}
            aria-haspopup="dialog"
            aria-expanded={openChainIndex === hit.index}
            aria-label={t('playtimePlanner.lineup.chainShowAll', {
              position: t(`positions.${pos.positionLabel}`, pos.positionLabel),
              count: pos.turns.length,
              defaultValue_one: '{{position}}: {{count}} change, show all',
              defaultValue_other: '{{position}}: {{count}} changes, show all',
            })}
            data-testid="plan-box"
            className={`absolute rounded-[9px] bg-transparent focus:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${isPlacingPlayer ? 'pointer-events-none' : ''}`}
            style={{ left: hit.x, top: hit.y, width: hit.w, height: hit.tapH }}
          />
        );
      })}
      {openChainIndex !== null && openPosition && (() => {
        const pos = openPosition;
        const hit = chainHits.find((h) => h.index === openChainIndex);
        const occupant = pos.occupantId ? players.find((p) => p.id === pos.occupantId) : undefined;
        // Expands in place over the box it came from; the canvas marks cannot
        // fade one by one, so the field behind it dims instead.
        return (
          <PlanChainExpanded
            positionLabel={t(`positions.${pos.positionLabel}`, pos.positionLabel)}
            rows={[
              {
                key: 'starter',
                minute: null,
                name: occupant ? occupant.nickname || occupant.name : '-',
                onNow: planLayer?.started,
              },
              ...pos.turns.map((turn) => ({
                key: turn.id,
                minute: turn.minute,
                name: turn.name,
              })),
            ]}
            anchor={
              hit
                ? { centerX: hit.x + hit.w / 2, top: hit.y, bottom: hit.y + hit.h }
                : { centerX: 0, top: 0, bottom: 0 }
            }
            dimField
            onClose={() => setOpenChainIndex(null)}
          />
        );
      })()}
    </div>
  );
});

SoccerFieldInner.displayName = 'SoccerField';

// Wrap with React.memo for performance
const SoccerField = React.memo(SoccerFieldInner);

export default SoccerField; 
