'use client';

import React, { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiChevronLeft, HiChevronRight, HiPause, HiPlay } from 'react-icons/hi2';
import { getFieldConfig } from '@/config/fieldConfigs';
import { GrassCanvas, arrowGeometry, headPath } from './boardDrawing';
import { bendControl, quadPoint } from '@/playbook/motion';
import { PITCH_LENGTH, PITCH_WIDTH } from '@/playbook/types';
import type { GameType } from '@/types/game';
import {
  DISC_SHARE,
  GOAL_SELECTION_PAD_R,
  GOAL_SHAPE_R,
  goalShapeOf,
  GRID_STEP_X,
  LONG_ALONG,
  objectReach,
  PHASE_HOLD_MS,
  PHASE_TWEEN_MS,
  diagramAspect,
  diagramAtFrame,
  isDiagramEmpty,
  displayAspect,
  displayTurn,
  frameCount,
  goalEdgeReach,
  goalOnLine,
  gridStepY,
  hasRef,
  hasVia,
  isGoalObject,
  itemScaleOf,
  objectDrawnRot,
  ownScale,
  routeGeometry,
  arrowShaft,
  drawFactor,
  isStretchObject,
  stretchHalfPx,
  resizeSideOf,
  zoneCentre,
  zoneLabelFontPx,
  zoneLabelY,
  dashEndOffset,
  routePoints,
  smoothPathD,
  textDrawnRot,
  textFontPx,
  textHalfWidth,
  tweenFrames,
  type ArrowTool,
  type DiagramHandle,
  type DiagramItemRef,
  type DiagramPoint,
  type ZoneTool,
  type AlignGuides,
} from './diagram';
import {
  ACTION,
  COLOR_HEX,
  MagnetDisc,
  NAVY,
  NetPattern,
  ObjectIcon,
  ObjectShape,
  PlayerShape,
  labelInk,
  teamHex,
  withAlpha,
} from './diagramShapes';
import { TRAINING_FRAME_NAVY, TRAINING_LINE_MARGIN, hasGoals, hasPitchLines, paintTrainingGrass, paintTrainingPitch, trainingFieldConfig, trainingNetDepth, trainingPitchRect } from './trainingPitch';
import { areaOf, areaPartOf, courtOf, courtSizeOf, linesOf } from './types';
import type { AreaSpec, DrillCategory, DrillDiagram, DrillDiagramArea, DrillDiagramArrow, DrillDiagramDrawing, DrillDiagramZone, DrillObjectType, GoalSize, PenColor, PenWidth, TrainingBlockPhase } from './types';

export { TEAM_A, TEAM_B } from './diagramShapes';

/**
 * A drill diagram drawn on the match view's grass (the Pelikirja board's
 * canvas and arrow drawing, now in ./boardDrawing.tsx - no third pitch
 * renderer): players of two teams (numbers, goalkeepers, team colours),
 * the things on the field (turned as stored), straight or curved numbered
 * arrows (one bend, or a route through waypoints), rectangle / circle zones
 * (light or dark, coloured), dividing lines, texts and pen strokes, in pixel
 * space so discs stay round. A version 1 diagram draws exactly as before.
 *
 * Sizes: the drawing's `itemScale` sizes every mark (players, things,
 * texts, the arrows' width, heads and badges) and a player's or a thing's own
 * `scale` comes on top; positions never change. Absent = 1, as before.
 *
 * `still` draws a static picture (library cards, the Practice Card). The
 * editor (DrillDiagramEditor) puts its pointer handling round the board and
 * passes the selection, the handles, a live preview and the snap grid.
 */

/** What a drag in progress shows before it is placed (diagram units). */
export type BoardPreview =
  | { kind: 'arrow'; arrow: ArrowTool; from: DiagramPoint; to: DiagramPoint }
  | { kind: 'zone'; tool: ZoneTool; from: DiagramPoint; to: DiagramPoint }
  | { kind: 'lasso'; from: DiagramPoint; to: DiagramPoint }
  /** The pen's stroke while the finger draws it (the raw path). */
  | { kind: 'stroke'; points: DiagramPoint[]; color: PenColor; w: PenWidth };

/** The Pelikirja's arrow kinds: the drill's three and a long ball, a shot and a press (all white). */
export type TeachArrowKind = 'pass' | 'long' | 'run' | 'drib' | 'shot' | 'press';

/** A Pelikirja arrow, its ends already points; `fromPlayer` / `toPlayer` = it leaves / meets that player's disc. */
export interface TeachArrow {
  kind: TeachArrowKind;
  from: DiagramPoint;
  to: DiagramPoint;
  bend?: number;
  fromPlayer?: string;
  toPlayer?: string;
  /** A short badge on the arrow's middle (1-3 characters). */
  label?: string;
}

/** A Pelikirja zone in diagram units; a poly / link already resolved through its players' places. */
export type TeachZone =
  | { kind: 'rect'; x: number; y: number; w: number; h: number; label?: string }
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number; label?: string }
  | { kind: 'band'; y: number; h?: number; label?: string }
  | { kind: 'poly'; points: DiagramPoint[]; label?: string }
  | { kind: 'link'; points: [DiagramPoint, DiagramPoint]; label?: string };

/**
 * The Pelikirja's teaching marks (src/playbook/conceptDiagram.ts), drawn on the drill board so a
 * concept and a drill share one look (owner 2026-12-22). Only the Pelikirja passes it: a drill draws
 * exactly as without it.
 */
export interface BoardTeaching {
  arrows?: readonly TeachArrow[];
  zones?: readonly TeachZone[];
  /** Player ids with a highlight ring. */
  highlights?: readonly string[];
  /** Names on the discs (the team's own players), by player id. */
  names?: Readonly<Record<string, string>>;
  /**
   * The ball. With a `holder` it sits at that player's feet (off the disc, top right); `blend` moves
   * that offset towards another holder's (or none) while the ball travels.
   */
  ball?: { at: DiagramPoint; holder?: string; blend?: { holder?: string; t: number } } | null;
  /** The arrows' and the zones' visibility (0..1): they fade in after a move. */
  marksOpacity?: number;
  /** The disc radius (px) at the normal size for a board this wide, instead of the board's own (the Pelikirja's sizes). */
  discRadius?: (width: number) => number;
  /** Team B's discs this much of team A's. */
  oppScale?: number;
  /** The teaching arrows' line this much thicker (the Pelikirja's players' view: arrows that survive glare). */
  arrowScale?: number;
  /**
   * The editor's concept mode (Issue #1270 PR 4): the drawing's own areas in the Pelikirja's gold, as a
   * concept's areas are drawn, their word (`label`) in them.
   */
  conceptZones?: boolean;
  /** A tap on a team A disc (the name picker). */
  onPlayerTap?: (id: string) => void;
  /** The tappable disc's accessible name. */
  playerTapLabel?: (id: string) => string;
}

interface DrillDiagramBoardProps {
  /** The drawing; its own court (`court`, owner r18) says whether it is drawn on grass or the futsal court. */
  diagram: DrillDiagram;
  width: number;
  still?: boolean;
  selected?: readonly DiagramItemRef[];
  /** Items a turn / mirror takes along with the selection (selectionCompanions): drawn lightly marked. */
  linked?: readonly DiagramItemRef[];
  /** An arrow tool's first tap, drawn as a marker until the second. */
  arrowStart?: DiagramPoint | null;
  handles?: readonly DiagramHandle[];
  preview?: BoardPreview | null;
  /** The light snap grid. */
  grid?: boolean;
  /** The smart guides of a drag (editor only; never in a picture). */
  guides?: AlignGuides | null;
  /**
   * An area's size while it is resized ("20 × 15 m", owner r13) - drawn on the area `index` - or while
   * a new one is drawn (owner r14) - at `at` (board px), the drawn box's middle (editor only).
   */
  zoneLabel?: { index?: number; at?: DiagramPoint; text: string } | null;
  /**
   * A length while the finger is down ("18 m", owner r14: an arrow drawn or shaped, a gate
   * stretched): a pill at `at` (board px), upright on the screen (editor only).
   */
  measure?: { at: DiagramPoint; text: string } | null;
  /** A small lock on every locked item (owner r14): the editor only, never in a picture. */
  lockBadges?: boolean;
  /** Accessible description of the board (the editor passes the item counts). */
  ariaLabel?: string;
  /**
   * The display is turned this much clockwise (the full screen, section 13.8
   * #23). What is read stays upright on the screen: player numbers, order
   * badges, the coach and the other things the coach cannot turn, their name
   * tags and free texts turn back (objectDrawnRot / textDrawnRot). Goals,
   * ladders, hurdles and mannequins belong to the pitch's lines and turn with
   * it. Nothing stored changes.
   */
  turn?: 0 | 90;
  /** The arrows' visibility (0..1): a phased drill's playback fades them between frames (#33). */
  arrowOpacity?: number;
  /**
   * Pen strokes drawn faintly over everything (the coach's own sketch while
   * reviewing an AI draft, Treenit #35). Never part of the diagram.
   */
  overlay?: readonly DrillDiagramDrawing[];
  /**
   * Paint the grass canvas (default true). A thumbnail off screen leaves it
   * out (release review T11): the drawing stays, the canvas memory does not.
   * `'lines'`: the canvas draws the lines and nets only, over grass painted
   * behind the board (a square thumbnail's backing, the zoomed editor board).
   * `'none'`: no canvas and no placeholder (the editor's grass band paints it all).
   */
  grass?: boolean | 'lines' | 'none';
  /**
   * Run-off round the board (px, default 0): the grass, the lines' outer run-off and the goal's net
   * run on into it and the items may reach into it, so a goal's net and a player on the goal line are
   * never cut at the picture's edge (owner 2026-12-11). The box is the board plus `bleed` all round;
   * the board's own size and the items' places do not change.
   */
  bleed?: number;
  /**
   * Let the items reach past the board (the editor, owner 2026-12-12): a goal on a line has its net
   * outside the pitch; the grass round the board is painted by the editor's band.
   */
  spill?: boolean;
  /** The Pelikirja's marks (BoardTeaching); absent for every drill. */
  teaching?: BoardTeaching;
  /**
   * The steps editor (concept mode, owner 2026-12-25): the previous step's arrows, drawn faintly under
   * this step's so the coach sees where everyone came from. The editor only: never saved, never
   * selected or hit (hitTest reads the diagram's own arrows), never in a picture or the coach's view.
   */
  ghostArrows?: readonly DrillDiagramArrow[];
}

/** How visible the previous step's arrows are (ghostArrows): faint, and thinner than the real ones. */
export const GHOST_ARROW_OPACITY = 0.35;
const GHOST_ARROW_WIDTH = 0.7;

/** Still pictures paint the grass at no more than this pixel ratio (T11). */
const STILL_MAX_DPR = 1.5;

/** The board's height for a width: the area's aspect (a half pitch is wider than long). */
export const boardHeight = (diagram: AreaSpec, width: number): number => Math.round(width / diagramAspect(diagram));

/*
 * The disc radius at the normal size: DISC_SHARE (diagram.ts) of the board's width - a 36 px disc on
 * the editor's half pitch (a board ~508 px wide on a 412 px phone), a 32 px one on its full pitch
 * (~398 px). Pieni / Iso scale from these.
 */
/** Still pictures draw their discs this much larger (a little bolder on cards and thumbnails). */
const STILL_DISC_BOOST = 1.15;

/** The drawn disc radius at the normal size on a board of this width (the editor's hit tests use it). */
export function boardDiscRadius(width: number, still = false, area: DrillDiagramArea = 'half'): number {
  const exact = width * (DISC_SHARE[area] ?? DISC_SHARE.half);
  return still ? Math.max(3.5, exact * STILL_DISC_BOOST) : Math.max(12, Math.min(26, exact));
}

/**
 * The arrows in the match style: all white with a soft shadow, a touch thicker than before;
 * a pass solid, a run dashed, a dribble a smooth wave (the training board's own, never Pelikirja's).
 */
const TRAINING_ARROW: Record<'pass' | 'run' | 'drib', { width: number; dash?: string }> = {
  pass: { width: 1.15 },
  run: { width: 1.05, dash: '2.6 1.9' },
  drib: { width: 0.95 },
};
/**
 * The Pelikirja's arrows in the same match style (owner 2026-12-22): white, the line tells the kind.
 * A long ball solid (and curved: its default bend), a shot thick, a press a short thick arrow with a
 * bar across its tip.
 */
const TEACH_ARROW: Record<TeachArrowKind, { width: number; dash?: string }> = {
  ...TRAINING_ARROW,
  long: { width: 1.15 },
  shot: { width: 2 },
  press: { width: 1.7 },
};
/** A drawing's arrow style: the drill's three, and in concept mode a long ball, a shot and a press as the Pelikirja draws them. */
const arrowStyleOf = (kind: string) => TEACH_ARROW[kind as TeachArrowKind] ?? { width: 1 };
/** The highlight ring's amber (the Pelikirja's). */
const HIGHLIGHT = '#ffb224';
/** A press arrow's least shaft, in disc radii (plus its head). */
const PRESS_MIN_R = 1.1;
const NO_TEACHING: BoardTeaching = {};

/** A name inside a disc of radius `r`, Barlow Condensed; a long name shrinks to fit. */
/**
 * A name on a disc is cut to this many characters, without an ellipsis (owner 2026-12-24): at the
 * smallest font a longer name ran over the next discs in a crowded step ("Fredrikus" cut, a neighbour's
 * name hidden). The full name stays in the name picker.
 */
export const DISC_NAME_MAX_CHARS = 7;
function discName(name: string): string {
  const chars = Array.from(name.trim());
  return chars.length > DISC_NAME_MAX_CHARS ? chars.slice(0, DISC_NAME_MAX_CHARS).join('') : chars.join('');
}
/** The room a name has across a disc of radius `r` (px). */
const discNameRoom = (r: number): number => Math.max(4, r * 2 - 6);
/**
 * A name's font size on a disc of radius `r`: proportional to the disc, never to the text size of the
 * page, and small enough for the name to fit inside it (owner 2026-12-25: a 9 px floor let 7-letter
 * names run over small discs in the players' view).
 */
function discNameFont(name: string, r: number): number {
  const chars = Array.from(name).length;
  // Barlow Condensed 700 averages ~0.5em per character.
  const fit = discNameRoom(r) / (Math.max(chars, 1) * 0.5);
  return Math.max(5, Math.min(r * 0.78, fit));
}
/** A name the estimate fills the disc with is held to the disc's room exactly (the font's real widths vary). */
function discNameFitProps(name: string, r: number): { textLength?: number; lengthAdjust?: 'spacingAndGlyphs' } {
  const room = discNameRoom(r);
  const estimate = Array.from(name).length * 0.5 * discNameFont(name, r);
  return estimate >= room * 0.9 ? { textLength: Number(room.toFixed(1)), lengthAdjust: 'spacingAndGlyphs' } : {};
}
const ARROW_WHITE = '#ffffff';
/** The dribble's wave: a tighter, smoother wave than the old zigzag (the routes' sine, at this share of the unit). */
const DRIB_WAVE_UNIT = 0.6;

/** Zones without a colour of their own: chalk white (orange is only for actions). */
const ZONE_BASE = '#ffffff';
/** The selection, handles and previews: the action orange. */
const SEL = ACTION;
const NO_SELECTION: readonly DiagramItemRef[] = [];

/** A dribble along its curve (straight or bent): the smooth wave of the routes (routeGeometry) along the drawn path. */
function wavyDribble(a: DrillDiagramArrow, px: (p: DiagramPoint) => DiagramPoint, unit: number, shorten: number, head = 0) {
  const p0 = px(a.from);
  const p1 = px(a.to);
  const bend = a.bend ?? 0;
  let pts: DiagramPoint[];
  if (bend === 0) {
    pts = [p0, p1];
  } else {
    const c = bendControl(p0, p1, bend);
    pts = Array.from({ length: 17 }, (_, i) => quadPoint(p0, c, p1, i / 16));
  }
  return routeGeometry(pts, 'drib', unit * DRIB_WAVE_UNIT, shorten, head);
}

function DrillDiagramBoard({
  diagram,
  width: W,
  still = false,
  selected = NO_SELECTION,
  linked = NO_SELECTION,
  arrowStart = null,
  handles,
  preview = null,
  grid = false,
  guides = null,
  zoneLabel = null,
  measure = null,
  lockBadges = false,
  ariaLabel,
  turn = 0,
  arrowOpacity = 1,
  overlay,
  grass = true,
  bleed = 0,
  spill = false,
  teaching,
  ghostArrows,
}: DrillDiagramBoardProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const netId = `dg-net-${uid}`;
  const H = boardHeight(diagram, W);
  const unit = W / 100;
  /** The drawing's size for every mark ("Merkkien koko"). */
  const k = itemScaleOf(diagram);
  /** The disc radius at the normal size (labels show by it); `rk` = at the drawing's size. */
  const r = teaching?.discRadius ? teaching.discRadius(W) : boardDiscRadius(W, still, diagram.area);
  const rk = r * k;
  /** A player's drawn radius at its own size (the r16 default sizes draw players smaller: drawFactor). */
  const playerPx = (p: { scale?: number }) => rk * ownScale(p) * drawFactor(diagram, 'player');
  /** The dribble's zigzag follows the marks' size. */
  const arrowUnit = unit * k;
  const px = (p: DiagramPoint): DiagramPoint => [(p[0] / PITCH_WIDTH) * W, (p[1] / PITCH_LENGTH) * H];
  const lineBase = still ? Math.max(1, W * 0.008) : Math.max(2.2, W * 0.0062);
  // The drawing's own sport (owner r18): a picture never takes it from who shows it.
  const config = trainingFieldConfig(diagram);
  const area = areaOf(diagram);
  const linesStyle = linesOf(diagram);
  // Which piece of the pitch a quarter or an eighth is (owner r19).
  const part = areaPartOf(diagram);
  // The training pitch (trainingPitch.ts): mowing bands, the run-off, crisp lines, the goal's net.
  const b = Math.max(0, Math.round(bleed));
  const grassToo = grass !== 'lines';
  const painter = useMemo(
    () => (ctx: CanvasRenderingContext2D) => {
      if (!b) {
        paintTrainingPitch(ctx, { W, H, area, config, turn, grass: grassToo, linesStyle, part });
        return;
      }
      // The board's plane, moved in by the run-off: the grass and the net run on into it.
      ctx.save();
      ctx.translate(b, b);
      paintTrainingPitch(ctx, { W, H, area, config, turn, grass: grassToo, linesStyle, part, fill: { x: -b, y: -b, w: W + 2 * b, h: H + 2 * b } });
      ctx.restore();
    },
    [W, H, area, config, b, turn, grassToo, linesStyle, part],
  );
  const isSel = (ref: DiagramItemRef) => hasRef(selected, ref);
  const isLinked = (ref: DiagramItemRef) => hasRef(linked, ref);
  // Numbers and name tags only where they can be read (not on small cards).
  const showLabels = !still || r >= 5.5;
  const fontPx = textFontPx(W) * k;
  /** A text's font size at its own size (the r16 default sizes: a little smaller). */
  const textPx = (t: { scale?: number }) => fontPx * ownScale(t) * drawFactor(diagram, 'text');
  const font = (size: number, weight = 700) => `${weight} ${size.toFixed(1)}px var(--font-barlow-condensed), 'Barlow Condensed', 'Arial Narrow', sans-serif`;
  const texts = diagram.texts ?? [];
  /** The waypoint last touched (it has the "x" handle): drawn filled. */
  const activeVia = handles?.find((h) => h.kind === 'viaRemove')?.index;
  /** Turns a label back upright on a turned display. */
  const upright = turn ? `rotate(${-turn})` : undefined;

  /** The one selected thing's turn (a gate's width handle points along it). */
  const selectedRot = selected.length === 1 && selected[0].list === 'objects' ? (diagram.objects[selected[0].index]?.rot ?? 0) : 0;
  /** The selected box's turn (its side handles turn with it). */
  const boxRot = (() => {
    const sel = selected.length === 1 && selected[0].list === 'zones' ? diagram.zones[selected[0].index] : undefined;
    return sel && sel.kind !== 'line' ? (sel.rot ?? 0) : 0;
  })();
  const boxHandle = (index: number) => {
    const side = resizeSideOf(index);
    const edge = side && (side[0] === 0 || side[1] === 0);
    // An edge's middle: a bar along its edge (the left / right edges run down the box).
    const along = side && side[0] !== 0 ? 90 : 0;
    return edge ? (
      <rect x={-7} y={-3.5} width={14} height={7} rx={3.5} fill="#fff" stroke={SEL} strokeWidth={2} transform={`rotate(${(boxRot + along).toFixed(1)})`} data-resize-side={index} />
    ) : (
      <rect x={-5.5} y={-5.5} width={11} height={11} rx={2} fill="#fff" stroke={SEL} strokeWidth={2} transform={boxRot ? `rotate(${boxRot.toFixed(1)})` : undefined} data-resize-side={index} />
    );
  };
  /** The size label on the area being resized: a dark pill in its middle, upright on the screen. */
  const sizeLabel = ({ index, at, text }: { index?: number; at?: DiagramPoint; text: string }) => {
    const z = index === undefined ? undefined : diagram.zones[index];
    if (!at && (!z || z.kind === 'line')) return null;
    const [cx, cy] = at ?? px(zoneCentre(z as Exclude<DrillDiagramZone, { kind: 'line' }>));
    const fs = 13;
    const w = text.length * fs * 0.56 + 16;
    return (
      <g transform={`translate(${cx.toFixed(1)} ${cy.toFixed(1)})`} pointerEvents="none" data-testid="diagram-zone-size">
        <g transform={upright}>
          <rect x={-w / 2} y={-12} width={w} height={24} rx={12} fill="rgba(11, 18, 32, 0.86)" stroke="rgba(255,255,255,0.18)" strokeWidth={1} />
          <text x={0} y={0} textAnchor="middle" dominantBaseline="central" fill="#fff" fontSize={fs} fontWeight={600} fontFamily="var(--font-inter), system-ui, sans-serif">
            {text}
          </text>
        </g>
      </g>
    );
  };

  /** A length while the finger is down (owner r14): the same pill as the area's size, at `at`. */
  const measurePill = ({ at, text }: { at: DiagramPoint; text: string }) => {
    const fs = 13;
    const w = text.length * fs * 0.56 + 16;
    return (
      <g transform={`translate(${at[0].toFixed(1)} ${at[1].toFixed(1)})`} pointerEvents="none" data-testid="diagram-measure">
        <g transform={upright}>
          <rect x={-w / 2} y={-12} width={w} height={24} rx={12} fill="rgba(11, 18, 32, 0.86)" stroke="rgba(255,255,255,0.18)" strokeWidth={1} />
          <text x={0} y={0} textAnchor="middle" dominantBaseline="central" fill="#fff" fontSize={fs} fontWeight={600} fontFamily="var(--font-inter), system-ui, sans-serif">
            {text}
          </text>
        </g>
      </g>
    );
  };

  /**
   * Lukitse (owner r14): a small navy disc with a white padlock at the item's top right, upright on
   * the screen; the editor only (`lockBadges`), never on a card, in a share picture or the run view.
   */
  const lockBadge = (key: string, at: DiagramPoint) => (
    <g key={key} transform={`translate(${at[0].toFixed(1)} ${at[1].toFixed(1)})`} pointerEvents="none" data-testid="diagram-lock-badge">
      <g transform={upright}>
        <circle r={8} fill={NAVY} stroke="#fff" strokeWidth={1.2} />
        <path d="M-2.6 -1 V-2.8 A2.6 2.6 0 0 1 2.6 -2.8 V-1" fill="none" stroke="#fff" strokeWidth={1.3} strokeLinecap="round" />
        <rect x={-3.6} y={-1.2} width={7.2} height={5.2} rx={1.1} fill="#fff" />
      </g>
    </g>
  );
  /** Where each locked item's badge goes (board px): up and right of its body, as the screen shows it. */
  const lockBadgeList = (): React.ReactNode[] => {
    if (!lockBadges) return [];
    // "Up and right" on the screen, in the board's own frame (a turned board shows its x along the screen's y).
    const rad = (turn * Math.PI) / 180;
    const screen = (dx: number, dy: number): DiagramPoint => [dx * Math.cos(rad) + dy * Math.sin(rad), -dx * Math.sin(rad) + dy * Math.cos(rad)];
    const off = (c: DiagramPoint, rr: number): DiagramPoint => {
      const [ox, oy] = screen(rr * 0.75, -rr * 0.75);
      return [c[0] + ox, c[1] + oy];
    };
    const out: React.ReactNode[] = [];
    diagram.players.forEach((p, i) => p.locked && out.push(lockBadge(`lp${i}`, off(px([p.x, p.y]), Math.max(10, playerPx(p))))));
    diagram.objects.forEach((o, i) => o.locked && out.push(lockBadge(`lo${i}`, off(px([o.x, o.y]), Math.max(10, rk * ownScale(o) * drawFactor(diagram, o.type))))));
    texts.forEach((t, i) => t.locked && out.push(lockBadge(`lt${i}`, off(px([t.x, t.y]), Math.max(12, textHalfWidth(t.text, textPx(t)))))));
    diagram.zones.forEach((z, i) => {
      if (!z.locked) return;
      if (z.kind === 'line') {
        out.push(lockBadge(`lz${i}`, px([(z.x + z.x2) / 2, (z.y + z.y2) / 2])));
        return;
      }
      // The box's top right corner as the screen shows it (turned with the box), a little inside.
      const c = px(zoneCentre(z));
      const hw = (z.w / PITCH_WIDTH) * W * 0.5;
      const hh = (z.h / PITCH_LENGTH) * H * 0.5;
      const zr = ((z.rot ?? 0) * Math.PI) / 180;
      const corners = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([lx, ly]): DiagramPoint => [c[0] + lx * Math.cos(zr) - ly * Math.sin(zr), c[1] + lx * Math.sin(zr) + ly * Math.cos(zr)]);
      // The corner furthest up and right on the screen (a board vector shows turned by `turn`), a little inside.
      const score = (p: DiagramPoint) => {
        const dx = p[0] - c[0];
        const dy = p[1] - c[1];
        return dx * Math.cos(rad) - dy * Math.sin(rad) - (dx * Math.sin(rad) + dy * Math.cos(rad));
      };
      const top = corners.reduce((a, b2) => (score(b2) > score(a) ? b2 : a));
      const span = Math.max(1, Math.hypot(c[0] - top[0], c[1] - top[1]));
      const inward = Math.min(0.5, 12 / span);
      out.push(lockBadge(`lz${i}`, [top[0] + (c[0] - top[0]) * inward, top[1] + (c[1] - top[1]) * inward]));
    });
    diagram.arrows.forEach((a, i) => {
      if (!a.locked) return;
      const pts = routePoints(a);
      const m: DiagramPoint = pts.length > 2 ? pts[Math.floor(pts.length / 2)] : [(a.from[0] + a.to[0]) / 2, (a.from[1] + a.to[1]) / 2];
      out.push(lockBadge(`la${i}`, px(m)));
    });
    (diagram.drawings ?? []).forEach((d, i) => d.locked && out.push(lockBadge(`ld${i}`, px(d.points[0]))));
    return out;
  };

  const ring = (key: string, radius: number) => (
    <circle
      key={key}
      r={radius + Math.max(4, radius * 0.3)}
      fill="rgba(255,178,36,0.14)"
      stroke={SEL}
      strokeWidth={Math.max(2.5, radius * 0.15)}
      data-testid="diagram-selected"
    />
  );

  const zoneShape = (z: DrillDiagramZone, i: number, selectedZone: boolean) => {
    const gold = !z.color && !!teaching?.conceptZones;
    const base = z.color ? COLOR_HEX[z.color] : gold ? COLOR_HEX.gold : ZONE_BASE;
    if (z.kind === 'line') {
      const [x1, y1] = px([z.x, z.y]);
      const [x2, y2] = px([z.x2, z.y2]);
      return (
        <g key={`z${i}`} data-testid="diagram-zone" data-zone-kind="line">
          {selectedZone && <path d={`M${x1} ${y1} L${x2} ${y2}`} stroke={SEL} strokeOpacity={0.45} strokeWidth={Math.max(8, unit * 2)} strokeLinecap="round" data-testid="diagram-selected" />}
          <path
            d={`M${x1} ${y1} L${x2} ${y2}`}
            stroke={z.color ? base : 'rgba(255,255,255,0.9)'}
            strokeWidth={Math.max(1.5, unit * 0.45)}
            strokeDasharray={`${unit * 2} ${unit * 1.2}`}
            strokeLinecap="round"
          />
        </g>
      );
    }
    const [x, y] = px([z.x, z.y]);
    const [x2, y2] = px([z.x + z.w, z.y + z.h]);
    const cx = (x + x2) / 2;
    const cy = (y + y2) / 2;
    // Version 1 zones (no colour, no shade) keep their exact look.
    const fill = z.color || z.shade || gold ? withAlpha(base, z.shade === 'dark' ? 0.34 : 0.14) : 'rgba(255,255,255,0.1)';
    const stroke = z.color || gold ? withAlpha(base, 0.75) : 'rgba(255,255,255,0.75)';
    const common = {
      fill,
      stroke: selectedZone ? SEL : stroke,
      strokeWidth: selectedZone ? Math.max(2.5, unit * 0.6) : Math.max(1.2, unit * 0.32),
      strokeDasharray: `${unit * 1.2} ${unit * 0.9}`,
    };
    return (
      <g
        key={`z${i}`}
        transform={z.rot ? `rotate(${z.rot} ${cx.toFixed(1)} ${cy.toFixed(1)})` : undefined}
        data-testid="diagram-zone"
        data-zone-kind={z.kind}
        data-shade={z.shade}
      >
        {z.kind === 'circle' ? (
          <ellipse cx={cx} cy={cy} rx={(x2 - x) / 2} ry={(y2 - y) / 2} {...common} />
        ) : (
          // Sharp corners (owner r11): an "Alue" is a marked-out area, square like the lines.
          <rect x={x} y={y} width={x2 - x} height={y2 - y} {...common} />
        )}
        {/* An area's word (concept mode), where the Pelikirja puts it: a box's free edge (zoneLabelY), an ellipse's middle. */}
        {z.label && !still && (
          <text
            x={cx}
            y={z.kind === 'circle' ? cy : z.rot ? y + unit * 2.6 : zoneLabelY(y, y2, H, W)}
            textAnchor="middle"
            dominantBaseline="central"
            fill="#fff"
            stroke="rgba(15,23,42,0.85)"
            strokeWidth={3.5}
            paintOrder="stroke"
            transform={z.rot ? `rotate(${-z.rot} ${cx.toFixed(1)} ${cy.toFixed(1)})` : undefined}
            style={{ font: font(zoneLabelFontPx(W)) }}
            data-testid="diagram-zone-label"
          >
            {z.label}
          </text>
        )}
        {selectedZone && <g data-testid="diagram-selected" />}
      </g>
    );
  };

  /**
   * How far an arrow stops short of its end: clear of the disc when it ends on a player (snapped to
   * its centre), so the head shows beside the disc as on the match-style mockup; a little otherwise.
   */
  const endGap = (to: DiagramPoint): number => {
    const [tx, ty] = px(to);
    for (const p of diagram.players) {
      const [x, y] = px([p.x, p.y]);
      if (Math.abs(x - tx) < 1.5 && Math.abs(y - ty) < 1.5) return playerPx(p) + Math.max(2, 4 * k * (still ? 0.5 : 1));
    }
    return rk * 0.35;
  };
  /** An arrow's drawn path (also where its order badge sits: the middle of the curve). `head` = its head's length. */
  const arrowGeom = (a: DrillDiagramArrow, head = 0) => {
    const gap = endGap(a.to);
    if (hasVia(a)) return routeGeometry(routePoints(a).map(px), a.kind, a.kind === 'drib' ? arrowUnit * DRIB_WAVE_UNIT : arrowUnit, gap, head);
    const bend = a.bend ?? 0;
    return a.kind === 'drib' ? wavyDribble(a, px, arrowUnit, gap, head) : arrowGeometry({ kind: a.kind, from: a.from, to: a.to, bend }, px, arrowUnit, gap);
  };

  const arrowShape = (a: DrillDiagramArrow, i: number) => {
    const style = arrowStyleOf(a.kind);
    const selectedArrow = isSel({ list: 'arrows', index: i });
    const sw = lineBase * k * style.width * (selectedArrow ? 1.6 : 1);
    const bend = a.bend ?? 0;
    // A press (concept mode): a shorter head and a bar across its tip (⊣), as the Pelikirja draws it.
    const press = a.kind === 'press';
    const head = (still ? Math.max(3.5 * k, sw * 3.1) : Math.max(8 * k, sw * 3.1)) * (press ? 0.72 : 1);
    const g = arrowGeom(a, head);
    const barHalf = head * 0.85;
    const pressBar = press
      ? `M${(g.end[0] - g.dir[1] * barHalf).toFixed(1)} ${(g.end[1] + g.dir[0] * barHalf).toFixed(1)} L${(g.end[0] + g.dir[1] * barHalf).toFixed(1)} ${(g.end[1] - g.dir[0] * barHalf).toFixed(1)}`
      : null;
    const pressBarW = Math.max(1.5, sw * 0.8);
    // Owner r13: the shaft stops at the head's base (its round cap inside the head, never past the
    // tip); the head is one filled triangle, its tip exactly at the end. A dashed shaft ends on a dash.
    const shaft = arrowShaft(g.d, g.end, g.dir, head);
    const dashes = style.dash ? style.dash.split(' ').map((v) => Number(v) * sw) : null;
    const dash = dashes ? dashes.join(' ') : undefined;
    const dashOffset = dashes ? dashEndOffset(shaft.len, dashes) : undefined;
    const shadowGrow = still ? 1 : 1.6;
    return (
      <g
        key={`a${i}`}
        data-arrow-kind={a.kind}
        data-bent={bend !== 0 ? 'true' : undefined}
        data-via={hasVia(a) ? a.via!.length : undefined}
        data-testid="diagram-arrow"
      >
        {/* One soft shadow under the shaft and its head: drawn as one group (one opacity, no darker joint),
            the head's shadow grown as much as the shaft's so the two meet evenly. */}
        <g transform={`translate(0 ${still ? 0.6 : 1})`} opacity={0.36} data-layer="1" data-testid="diagram-arrow-shadow">
          {shaft.d && (
            <path d={shaft.d} fill="none" stroke="#000" strokeWidth={sw + shadowGrow} strokeDasharray={dash} strokeDashoffset={dashOffset} strokeLinecap="round" strokeLinejoin="round" />
          )}
          <path d={headPath(g.end, g.dir, head)} fill="#000" stroke="#000" strokeWidth={shadowGrow} strokeLinejoin="round" />
          {pressBar && <path d={pressBar} stroke="#000" strokeWidth={pressBarW + shadowGrow} strokeLinecap="round" />}
        </g>
        {!selectedArrow && isLinked({ list: 'arrows', index: i }) && (
          <path d={g.d} fill="none" stroke={SEL} strokeOpacity={0.35} strokeWidth={sw + Math.max(6, unit * 1.5)} strokeLinecap="round" strokeLinejoin="round" data-testid="diagram-linked" />
        )}
        {shaft.d && (
          <path
            d={shaft.d}
            fill="none"
            stroke={selectedArrow ? SEL : ARROW_WHITE}
            strokeWidth={sw}
            strokeDasharray={dash}
            strokeDashoffset={dashOffset}
            strokeLinecap="round"
            strokeLinejoin="round"
            data-testid="diagram-arrow-shaft"
          />
        )}
        <path d={headPath(g.end, g.dir, head)} fill={selectedArrow ? SEL : ARROW_WHITE} data-testid="diagram-arrow-head" />
        {pressBar && <path d={pressBar} stroke={selectedArrow ? SEL : ARROW_WHITE} strokeWidth={pressBarW} strokeLinecap="round" data-testid="diagram-press-bar" />}
      </g>
    );
  };

  /** A previous step's arrow (ghostArrows): its line and head only, thin, no shadow, never selected. */
  const ghostShape = (a: DrillDiagramArrow, i: number) => {
    const style = arrowStyleOf(a.kind);
    const sw = lineBase * k * style.width * GHOST_ARROW_WIDTH;
    const press = a.kind === 'press';
    const head = (still ? Math.max(3.5 * k, sw * 3.1) : Math.max(8 * k, sw * 3.1)) * (press ? 0.72 : 1) * GHOST_ARROW_WIDTH;
    const g = arrowGeom(a, head);
    const shaft = arrowShaft(g.d, g.end, g.dir, head);
    const dashes = style.dash ? style.dash.split(' ').map((v) => Number(v) * sw) : null;
    const barHalf = head * 0.85;
    return (
      <g key={`g${i}`} data-arrow-kind={a.kind} data-testid="diagram-ghost-arrow">
        {shaft.d && (
          <path d={shaft.d} fill="none" stroke={ARROW_WHITE} strokeWidth={sw} strokeDasharray={dashes ? dashes.join(' ') : undefined} strokeDashoffset={dashes ? dashEndOffset(shaft.len, dashes) : undefined} strokeLinecap="round" strokeLinejoin="round" />
        )}
        <path d={headPath(g.end, g.dir, head)} fill={ARROW_WHITE} />
        {press && (
          <path
            d={`M${(g.end[0] - g.dir[1] * barHalf).toFixed(1)} ${(g.end[1] + g.dir[0] * barHalf).toFixed(1)} L${(g.end[0] + g.dir[1] * barHalf).toFixed(1)} ${(g.end[1] - g.dir[0] * barHalf).toFixed(1)}`}
            stroke={ARROW_WHITE}
            strokeWidth={Math.max(1.2, sw * 0.8)}
            strokeLinecap="round"
          />
        )}
      </g>
    );
  };

  /**
   * An arrow's order number (1, 2, 3). Drawn in its own layer above the
   * players, things and text labels, so the order always stays readable
   * whatever is placed on the arrow's middle.
   */
  const arrowBadge = (a: DrillDiagramArrow, i: number) => {
    if (a.n === undefined || !showLabels) return null;
    const g = arrowGeom(a);
    const badge = still ? Math.max(5 * k, rk * 0.55) : Math.max(9 * k, rk * 0.55);
    return (
      <g key={`n${i}`} transform={`translate(${g.mid[0].toFixed(1)} ${g.mid[1].toFixed(1)})`} data-testid="diagram-arrow-number" data-arrow-index={i}>
        <circle r={badge} fill={NAVY} stroke="#fff" strokeWidth={still ? 1 : 1.5} />
        <text textAnchor="middle" dominantBaseline="central" y={0.5} fill="#fff" transform={upright} style={{ font: font(badge * 1.25) }}>
          {a.n}
        </text>
      </g>
    );
  };

  /** A pen stroke: the smooth curve through its points, with the arrows' soft shadow. */
  const penWidth = (w: PenWidth | undefined) => lineBase * (w === 2 ? 2.4 : 1.25);
  const drawingShape = (s: DrillDiagramDrawing, i: number) => {
    const d = smoothPathD(s.points.map(px));
    const sw = penWidth(s.w);
    const sel = isSel({ list: 'drawings', index: i });
    return (
      <g key={`d${i}`} data-testid="diagram-drawing" data-color={s.color} data-w={s.w ?? 1}>
        {sel && <path d={d} fill="none" stroke={SEL} strokeOpacity={0.45} strokeWidth={sw + Math.max(8, unit * 2)} strokeLinecap="round" strokeLinejoin="round" data-testid="diagram-selected" />}
        <path d={d} fill="none" stroke="rgba(15,23,42,0.28)" strokeWidth={sw + 2} strokeLinecap="round" strokeLinejoin="round" transform="translate(0 1)" />
        <path d={d} fill="none" stroke={COLOR_HEX[s.color]} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
      </g>
    );
  };

  /** `ir` = the thing's disc radius at its size. */
  const objectSelection = (o: DrillDiagram['objects'][number], ir: number) => {
    const type = o.type;
    // A gate: round both cones, however wide it is stretched (owner r14).
    const reach = isStretchObject(type) ? stretchHalfPx(o, ir, W / PITCH_WIDTH, diagram) / ir + 0.6 : objectReach(o, diagram);
    if (reach <= 1.25) return ring('sel', ir * Math.max(0.7, reach));
    // A long thing: an outline along it.
    const long = (reach * 2 + 0.6) * ir;
    const thick = ir * 1.6;
    const along = LONG_ALONG.includes(type);
    return (
      <rect
        key="sel"
        x={along ? -thick / 2 : -long / 2}
        y={along ? -long / 2 : -thick / 2}
        width={along ? thick : long}
        height={along ? long : thick}
        rx={thick / 2}
        fill="rgba(255,178,36,0.2)"
        stroke={SEL}
        strokeWidth={Math.max(2.5, ir * 0.16)}
        data-testid="diagram-selected"
      />
    );
  };

  /**
   * A goal on a line: a tight outline round it (the net reaches out of the pitch; a ring would reach far further).
   * r25 (owner): the net's back (local -y: a goal at rot 0 has its net up) gets no pad - the outline's
   * stroke lies on the net's back edge - so the outline never reaches past the net into the editor's
   * top bar or under the sheet, where its top was cut off. The posts' side keeps its pad.
   */
  const goalSelection = (o: { type: 'goal' | 'goal_small'; goalSize?: GoalSize }, ir: number) => {
    const shape = goalShapeOf(o, diagram);
    const w = shape.width * ir;
    const h = shape.depth * ir;
    const pad = GOAL_SELECTION_PAD_R * ir;
    const sw = Math.max(2, ir * 0.12);
    const top = -h / 2 + sw / 2;
    return (
      <rect
        key="sel"
        x={-w / 2 - pad}
        y={top}
        width={w + 2 * pad}
        height={h / 2 + pad - top}
        rx={pad}
        fill="rgba(255,178,36,0.2)"
        stroke={SEL}
        strokeWidth={sw}
        data-testid="diagram-selected"
      />
    );
  };

  const gridLines = () => {
    const sy = gridStepY(diagram);
    const lines: React.ReactNode[] = [];
    for (let x = GRID_STEP_X; x < PITCH_WIDTH; x += GRID_STEP_X) {
      const X = px([x, 0])[0];
      lines.push(<path key={`gx${x}`} d={`M${X.toFixed(1)} 0 V${H}`} />);
    }
    for (let y = sy, j = 1; y < PITCH_LENGTH; y += sy, j++) {
      const Y = px([0, y])[1];
      lines.push(<path key={`gy${j}`} d={`M0 ${Y.toFixed(1)} H${W}`} />);
    }
    return (
      <g stroke="rgba(255,255,255,0.13)" strokeWidth={1} data-testid="diagram-grid">
        {lines}
      </g>
    );
  };

  const previewShape = () => {
    if (!preview) return null;
    if (preview.kind === 'stroke') {
      if (preview.points.length < 2) return null;
      return (
        <path
          d={preview.points.map((p, i) => `${i ? 'L' : 'M'}${px(p)[0].toFixed(1)} ${px(p)[1].toFixed(1)}`).join(' ')}
          fill="none"
          stroke={COLOR_HEX[preview.color]}
          strokeOpacity={0.85}
          strokeWidth={penWidth(preview.w)}
          strokeLinecap="round"
          strokeLinejoin="round"
          data-testid="diagram-preview"
        />
      );
    }
    const [x1, y1] = px(preview.from);
    const [x2, y2] = px(preview.to);
    if (preview.kind === 'arrow') {
      const style = { ...arrowStyleOf(preview.arrow), color: ARROW_WHITE };
      const g = arrowGeometry({ kind: preview.arrow, from: preview.from, to: preview.to, bend: 0 }, px, arrowUnit, rk * 0.35);
      const head = Math.max(8 * k, lineBase * k * 3.1);
      const shaft = arrowShaft(g.d, g.end, g.dir, head);
      return (
        <g opacity={0.75} data-testid="diagram-preview">
          {shaft.d && <path d={shaft.d} fill="none" stroke={style.color} strokeWidth={lineBase * k * style.width} strokeDasharray="4 4" strokeLinecap="round" />}
          <path d={headPath(g.end, g.dir, head)} fill={style.color} />
        </g>
      );
    }
    const box = { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
    if (preview.kind === 'lasso') {
      return <rect {...box} fill="rgba(255,178,36,0.10)" stroke={SEL} strokeWidth={1.5} strokeDasharray="5 4" data-testid="diagram-preview" />;
    }
    if (preview.tool === 'zone_line') {
      return <path d={`M${x1} ${y1} L${x2} ${y2}`} stroke="#fff" strokeWidth={2} strokeDasharray="6 4" data-testid="diagram-preview" />;
    }
    return preview.tool === 'zone_circle' ? (
      <ellipse cx={box.x + box.width / 2} cy={box.y + box.height / 2} rx={box.width / 2} ry={box.height / 2} fill="rgba(255,178,36,0.14)" stroke={SEL} strokeDasharray="5 4" strokeWidth={1.5} data-testid="diagram-preview" />
    ) : (
      <rect {...box} fill="rgba(255,178,36,0.14)" stroke={SEL} strokeDasharray="5 4" strokeWidth={1.5} data-testid="diagram-preview" />
    );
  };

  // --- The Pelikirja's teaching marks (only with `teaching`).
  const teach = teaching ?? NO_TEACHING;
  const lit = new Set(teach.highlights ?? []);
  /** A player's own size factor; team B smaller by `oppScale` with teaching. */
  const playerScale = (p: DrillDiagram['players'][number]) => k * ownScale(p) * drawFactor(diagram, 'player') * (teaching && p.side === 'B' ? (teach.oppScale ?? 1) : 1);
  const teachRadius = (id: string | undefined): number => {
    const p = id === undefined ? undefined : diagram.players.find((q) => q.id === id);
    return p ? r * playerScale(p) : 0;
  };
  const unpx = (q: DiagramPoint): DiagramPoint => [(q[0] / W) * PITCH_WIDTH, (q[1] / H) * PITCH_LENGTH];
  const teachGeom = (a: TeachArrow, head = 0) => {
    const endGap = a.toPlayer ? teachRadius(a.toPlayer) + Math.max(2, 4 * k * (still ? 0.5 : 1)) : rk * 0.35;
    const startGap = a.fromPlayer ? teachRadius(a.fromPlayer) + (still ? 0.5 : 2) : 0;
    const bend = a.bend ?? 0;
    if (a.kind === 'press' && bend === 0) {
      // A press is a short move by nature (closing a player down): it leaves the presser's disc and
      // is never shorter than PRESS_MIN_R disc radii plus its head, so it stays readable at phone size
      // (drawn over the discs, see the layer below). Too short a gap: it runs on past its end point,
      // or (ending on a player) starts inside the presser's disc.
      const p0 = px(a.from);
      const p1 = px(a.to);
      const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1;
      const ux = (p1[0] - p0[0]) / len;
      const uy = (p1[1] - p0[1]) / len;
      const minLen = rk * PRESS_MIN_R + head;
      let s0 = a.fromPlayer ? teachRadius(a.fromPlayer) + 1 : 0;
      let s1 = len - (a.toPlayer ? teachRadius(a.toPlayer) + 2 : 0);
      if (s1 - s0 < minLen) {
        if (a.toPlayer) s0 = Math.max(0, s1 - minLen);
        else s1 = s0 + minLen;
      }
      const start: DiagramPoint = [p0[0] + ux * s0, p0[1] + uy * s0];
      const end: DiagramPoint = [p0[0] + ux * s1, p0[1] + uy * s1];
      return {
        d: `M${start[0].toFixed(1)} ${start[1].toFixed(1)} L${end[0].toFixed(1)} ${end[1].toFixed(1)}`,
        end,
        dir: [ux, uy] as DiagramPoint,
        mid: [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2] as DiagramPoint,
      };
    }
    if (a.kind === 'drib') {
      // The wave leaves from the disc's edge: its start moved along the chord.
      let from = a.from;
      if (startGap) {
        const p0 = px(a.from);
        const p1 = px(a.to);
        const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1;
        const off = Math.min(startGap, len * 0.3);
        from = unpx([p0[0] + ((p1[0] - p0[0]) / len) * off, p0[1] + ((p1[1] - p0[1]) / len) * off]);
      }
      return wavyDribble({ kind: 'drib', from, to: a.to, bend }, px, arrowUnit, endGap, head);
    }
    return arrowGeometry({ kind: a.kind, from: a.from, to: a.to, bend, fromId: a.fromPlayer }, px, arrowUnit, endGap, startGap);
  };
  const teachArrowShape = (a: TeachArrow, i: number) => {
    const style = TEACH_ARROW[a.kind] ?? TEACH_ARROW.pass;
    const sw = lineBase * k * style.width * (teach.arrowScale ?? 1);
    const press = a.kind === 'press';
    const head = (still ? Math.max(3.5 * k, sw * 3.1) : Math.max(8 * k, sw * 3.1)) * (press ? 0.72 : 1);
    const g = teachGeom(a, head);
    const shaft = arrowShaft(g.d, g.end, g.dir, head);
    const dashes = style.dash ? style.dash.split(' ').map((v) => Number(v) * sw) : null;
    const dash = dashes ? dashes.join(' ') : undefined;
    const dashOffset = dashes ? dashEndOffset(shaft.len, dashes) : undefined;
    const shadowGrow = still ? 1 : 1.6;
    // A press: a bar across the tip (⊣), as wide as the head is long and a half.
    const half = head * 0.85;
    const [ex, ey] = g.end;
    const [dx, dy] = g.dir;
    const bar = press ? `M${(ex - dy * half).toFixed(1)} ${(ey + dx * half).toFixed(1)} L${(ex + dy * half).toFixed(1)} ${(ey - dx * half).toFixed(1)}` : null;
    const barW = Math.max(1.5, sw * 0.8);
    return (
      <g key={`ta${i}`} data-arrow-kind={a.kind} data-testid="diagram-teach-arrow">
        <g transform={`translate(0 ${still ? 0.6 : 1})`} opacity={0.36}>
          {shaft.d && <path d={shaft.d} fill="none" stroke="#000" strokeWidth={sw + shadowGrow} strokeDasharray={dash} strokeDashoffset={dashOffset} strokeLinecap="round" strokeLinejoin="round" />}
          <path d={headPath(g.end, g.dir, head)} fill="#000" stroke="#000" strokeWidth={shadowGrow} strokeLinejoin="round" />
          {bar && <path d={bar} stroke="#000" strokeWidth={barW + shadowGrow} strokeLinecap="round" />}
        </g>
        {shaft.d && <path d={shaft.d} fill="none" stroke={ARROW_WHITE} strokeWidth={sw} strokeDasharray={dash} strokeDashoffset={dashOffset} strokeLinecap="round" strokeLinejoin="round" data-testid="diagram-teach-shaft" />}
        <path d={headPath(g.end, g.dir, head)} fill={ARROW_WHITE} />
        {bar && <path d={bar} stroke={ARROW_WHITE} strokeWidth={barW} strokeLinecap="round" data-testid="diagram-press-bar" />}
      </g>
    );
  };
  const teachArrowBadge = (a: TeachArrow, i: number) => {
    if (!a.label || still) return null;
    const g = teachGeom(a);
    const badge = Math.max(9 * k, rk * 0.55);
    return (
      <g key={`tn${i}`} transform={`translate(${g.mid[0].toFixed(1)} ${g.mid[1].toFixed(1)})`} data-testid="diagram-teach-arrow-label">
        <circle r={badge} fill={NAVY} stroke="#fff" strokeWidth={1.5} />
        <text textAnchor="middle" dominantBaseline="central" y={0.5} fill="#fff" transform={upright} style={{ font: font(badge * (a.label.length > 1 ? 0.95 : 1.25)) }}>
          {a.label}
        </text>
      </g>
    );
  };
  /** A teaching zone's label size. */
  const teachZoneFont = zoneLabelFontPx(W);
  /** A teaching zone's shape and where its word goes. */
  const teachZoneGeom = (z: TeachZone): { shape: React.ReactNode; labelAt: DiagramPoint } => {
    const gold = COLOR_HEX.gold;
    const common = {
      fill: withAlpha(gold, 0.14),
      stroke: withAlpha(gold, 0.75),
      strokeWidth: Math.max(1.2, unit * 0.32),
      strokeDasharray: `${unit * 1.2} ${unit * 0.9}`,
    };
    switch (z.kind) {
      case 'rect': {
        const [x, y] = px([z.x, z.y]);
        const [x2, y2] = px([z.x + z.w, z.y + z.h]);
        // The word on the box's free edge (zoneLabelY), the same place as in the editor.
        return { shape: <rect x={x} y={y} width={x2 - x} height={y2 - y} {...common} />, labelAt: [(x + x2) / 2, zoneLabelY(y, y2, H, W)] };
      }
      case 'ellipse': {
        const [cx, cy] = px([z.cx, z.cy]);
        const [ex, ey] = px([z.cx + z.rx, z.cy + z.ry]);
        return { shape: <ellipse cx={cx} cy={cy} rx={ex - cx} ry={ey - cy} {...common} />, labelAt: [cx, cy] };
      }
      case 'band': {
        const h = z.h ?? 8;
        const [, y] = px([0, z.y - h / 2]);
        const [, y2] = px([0, z.y + h / 2]);
        return { shape: <rect x={0} y={y} width={W} height={y2 - y} {...common} />, labelAt: [W / 2, (y + y2) / 2] };
      }
      case 'poly': {
        const pts = z.points.map(px);
        return {
          shape: <polygon points={pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')} {...common} strokeLinejoin="round" />,
          labelAt: [pts.reduce((sum, q) => sum + q[0], 0) / pts.length, pts.reduce((sum, q) => sum + q[1], 0) / pts.length],
        };
      }
      case 'link': {
        const [[x1, y1], [x2, y2]] = z.points.map(px);
        // The drill's dividing line: white, dashed.
        return {
          shape: <path d={`M${x1.toFixed(1)} ${y1.toFixed(1)} L${x2.toFixed(1)} ${y2.toFixed(1)}`} stroke="rgba(255,255,255,0.9)" strokeWidth={Math.max(1.5, unit * 0.45)} strokeDasharray={`${unit * 2} ${unit * 1.2}`} strokeLinecap="round" />,
          labelAt: [(x1 + x2) / 2, (y1 + y2) / 2],
        };
      }
    }
  };
  const teachZoneShape = (z: TeachZone, i: number) => (
    <g key={`tz${i}`} data-testid="diagram-teach-zone" data-zone-kind={z.kind}>
      {teachZoneGeom(z).shape}
    </g>
  );
  /** A teaching zone's word: drawn over the players (never hidden behind a disc). */
  const teachZoneLabel = (z: TeachZone, i: number) => {
    if (!z.label || still) return null;
    const { labelAt } = teachZoneGeom(z);
    return (
      <text key={`tzl${i}`} x={labelAt[0]} y={labelAt[1]} textAnchor="middle" dominantBaseline="central" fill="#fff" stroke="rgba(15,23,42,0.85)" strokeWidth={3.5} paintOrder="stroke" style={{ font: font(teachZoneFont) }} data-testid="diagram-teach-zone-label">
        {z.label}
      </text>
    );
  };
  const teachBall = () => {
    const b = teach.ball;
    if (!b) return null;
    const off = (holder: string | undefined): DiagramPoint => {
      const hr = teachRadius(holder);
      return [hr * 0.72, -hr * 0.72];
    };
    const o0 = off(b.holder);
    const o1 = b.blend ? off(b.blend.holder) : o0;
    const t = b.blend ? b.blend.t : 0;
    const [x, y] = px(b.at);
    return (
      <g transform={`translate(${(x + o0[0] + (o1[0] - o0[0]) * t).toFixed(1)} ${(y + o0[1] + (o1[1] - o0[1]) * t).toFixed(1)})`} data-testid="diagram-teach-ball" data-holder={b.holder}>
        <ObjectShape type="ball" r={rk} still={still} netId={netId} />
      </g>
    );
  };
  const marksOpacity = teach.marksOpacity !== undefined && teach.marksOpacity < 1 ? teach.marksOpacity : undefined;

  return (
    <div
      className={spill ? 'relative' : 'relative overflow-hidden'}
      // The pitch has straight corners (owner 2026-12-10).
      style={{ width: W + 2 * b, height: H + 2 * b }}
      data-testid={still ? 'drill-diagram-thumb' : 'drill-diagram-board'}
      data-area={diagram.area}
      data-bleed={b || undefined}
    >
      {grass === 'none' ? null : grass ? (
        <GrassCanvas width={W + 2 * b} height={H + 2 * b} painter={painter} maxDpr={still ? STILL_MAX_DPR : undefined} />
      ) : (
        <div className="absolute inset-0 bg-white/[0.04]" aria-hidden="true" data-testid="drill-diagram-grass-placeholder" />
      )}
      <svg
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        // With a run-off the items may reach past the board into it (overflow), never cut at the board's edge.
        // A teaching board (Pelikirja) only takes taps and its host's sideways swipe: a vertical drag
        // scrolls the page (owner 2026-12-25). The editors wrap their board in touch-action: none.
        style={{ position: 'absolute', left: b, top: b, overflow: b || spill ? 'visible' : undefined, touchAction: still ? undefined : teaching ? 'pan-y' : 'none' }}
        role={still ? undefined : teaching?.onPlayerTap ? 'group' : 'img'}
        aria-label={still ? undefined : ariaLabel}
        aria-hidden={still ? true : undefined}
      >
        {grid && gridLines()}

        {diagram.zones.map((z, i) => zoneShape(z, i, isSel({ list: 'zones', index: i })))}

        {teaching?.zones && teaching.zones.length > 0 && (
          <g opacity={marksOpacity} data-testid="diagram-teach-zones">
            {teaching.zones.map(teachZoneShape)}
          </g>
        )}

        {(diagram.drawings ?? []).map(drawingShape)}

        {ghostArrows && ghostArrows.length > 0 && !still && (
          <g opacity={GHOST_ARROW_OPACITY} pointerEvents="none" aria-hidden="true" data-testid="diagram-ghost-arrows">
            {ghostArrows.map(ghostShape)}
          </g>
        )}

        <g opacity={arrowOpacity < 1 ? arrowOpacity : undefined} data-testid="diagram-arrows">
          {diagram.arrows.map(arrowShape)}
        </g>

        {teaching?.arrows && teaching.arrows.length > 0 && (
          <g opacity={marksOpacity} data-testid="diagram-teach-arrows">
            {teaching.arrows.map((a, i) => (a.kind === 'press' ? null : teachArrowShape(a, i)))}
          </g>
        )}

        {diagram.objects.map((o, i) => {
          const sel = isSel({ list: 'objects', index: i });
          // The drawing's size, its own size and (the r16 default sizes) its kind's factor.
          const os = k * ownScale(o) * drawFactor(diagram, o.type);
          const or = r * os;
          const drawn = objectDrawnRot(o, turn);
          // A goal on a line (goalOnLine): its posts ON the drawn line, its net outside (owner 2026-12-12).
          const onLine = isGoalObject(o.type) ? goalOnLine(o, area) : null;
          let [x, y] = px([o.x, o.y]);
          if (onLine) {
            if (onLine.edge === 'mid') y = H / 2;
            else {
              const rect = trainingPitchRect(area, W, H);
              if (onLine.edge === 'top') y = rect.y0;
              else if (onLine.edge === 'bottom') y = rect.y1;
              else if (onLine.edge === 'left') x = rect.x0;
              else x = rect.x1;
            }
          }
          const postsShift = onLine && isGoalObject(o.type) ? (GOAL_SHAPE_R[o.type].depth * or) / 2 : 0;
          return (
            <g
              key={`o${i}`}
              // On a line: half its depth out (the net's way, up in its own turned frame), so the posts sit on the line.
              transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})${drawn ? ` rotate(${drawn})` : ''}${postsShift ? ` translate(0 ${(-postsShift).toFixed(2)})` : ''}`}
              data-goal-line={onLine ? onLine.edge : undefined}
              data-object={o.type}
              data-rot={o.rot}
              data-scale={o.scale}
              data-goal-size={o.goalSize}
              data-testid="diagram-object"
            >
              {sel && (onLine && isGoalObject(o.type) ? goalSelection({ type: o.type, goalSize: o.goalSize }, or) : objectSelection(o, or))}
              {!sel && isLinked({ list: 'objects', index: i }) && (
                <circle r={or * 1.35} fill="none" stroke={SEL} strokeOpacity={0.6} strokeWidth={Math.max(2, or * 0.14)} strokeDasharray={`${(or * 0.4).toFixed(1)} ${(or * 0.3).toFixed(1)}`} data-testid="diagram-linked" />
              )}
              {/* Drawn at the normal size and scaled as a whole, so every part (outlines, the ball's least size) follows. */}
              <g transform={os !== 1 ? `scale(${os})` : undefined}>
                <ObjectShape
                  type={o.type}
                  goalSize={o.goalSize}
                  goalWidthR={o.type === 'goal' && courtOf(diagram) === 'futsal' ? goalShapeOf({ type: 'goal', goalSize: o.goalSize }, diagram).width : undefined}
                  r={r}
                  color={o.color}
                  still={still}
                  netId={netId}
                  // A gate's width (owner r14) / a bench's length (r18) in the shape's own scale; a gate's cones stay upright on the screen.
                  span={isStretchObject(o.type) ? (2 * stretchHalfPx(o, or, W / PITCH_WIDTH, diagram)) / os : undefined}
                  upright={o.type === 'gate' ? -(drawn + turn) : undefined}
                />
              </g>
              {o.type === 'coach' && o.label && showLabels && (
                <g transform={drawn + turn ? `rotate(${-drawn - turn})` : undefined}>
                  <text
                    textAnchor="middle"
                    y={or * 1.75}
                    fill="#fff"
                    stroke="rgba(15,23,42,0.85)"
                    strokeWidth={3}
                    paintOrder="stroke"
                    style={{ font: font(Math.max(10, or * 0.85)) }}
                    data-testid="diagram-coach-tag"
                  >
                    {o.label}
                  </text>
                </g>
              )}
            </g>
          );
        })}

        {diagram.players.map((p, i) => {
          const [x, y] = px([p.x, p.y]);
          const fill = teamHex(diagram, p.side);
          const ps = playerScale(p);
          const pr = r * ps;
          // The Pelikirja's marks (teaching only): a highlight ring, the name, a tap for the name picker.
          const fullName = teaching && !still ? teach.names?.[p.id] : undefined;
          const name = fullName ? discName(fullName) : undefined;
          const tap = teaching && p.side === 'A' ? teach.onPlayerTap : undefined;
          const tapProps = tap
            ? {
                role: 'button',
                tabIndex: 0,
                'aria-label': teach.playerTapLabel?.(p.id),
                cursor: 'pointer',
                onClick: () => tap(p.id),
                onKeyDown: (e: React.KeyboardEvent) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    tap(p.id);
                  }
                },
              }
            : {};
          return (
            <g
              key={p.id}
              transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`}
              data-side={p.side}
              data-gk={p.gk ? 'true' : undefined}
              data-r={pr.toFixed(1)}
              data-testid="diagram-player"
              data-player={teaching ? p.id : undefined}
              data-highlighted={teaching && lit.has(p.id) ? 'true' : undefined}
              {...tapProps}
            >
              {isSel({ list: 'players', index: i }) && ring('sel', pr)}
              {teaching && lit.has(p.id) && (
                <circle
                  r={pr + (still ? pr * 0.35 : Math.max(4, pr * 0.2))}
                  fill="rgba(255,178,36,0.18)"
                  stroke={HIGHLIGHT}
                  strokeOpacity={0.9}
                  strokeWidth={still ? Math.max(1, pr * 0.16) : Math.max(2.5, pr * 0.13)}
                  data-testid="diagram-highlight"
                />
              )}
              <g transform={ps !== 1 ? `scale(${ps})` : undefined}>
              <PlayerShape r={r} fill={fill} gk={p.gk} neutral={p.side === 'N'} still={still} />
              {name && (
                <text
                  textAnchor="middle"
                  dominantBaseline="central"
                  y={0.5}
                  transform={upright}
                  fill={p.gk ? NAVY : labelInk(fill)}
                  textRendering="geometricPrecision"
                  style={{ font: font(discNameFont(name, r)) }}
                  {...discNameFitProps(name, r)}
                  data-testid="diagram-player-name"
                >
                  {name}
                </text>
              )}
              {p.label && showLabels && (
                <text
                  textAnchor="middle"
                  dominantBaseline="central"
                  y={0.5}
                  transform={upright}
                  fill={p.gk ? NAVY : labelInk(fill)}
                  style={{ font: font(r * (p.label.length > 2 ? 0.82 : 1)) }}
                  data-testid="diagram-player-label"
                >
                  {p.label}
                </text>
              )}
              </g>
              {tap && <circle r={pr + 4} fill="transparent" />}
            </g>
          );
        })}

        {/* A press is drawn over the discs: it is short and runs between two players close together. */}
        {teaching?.arrows?.some((a) => a.kind === 'press') && (
          <g opacity={marksOpacity} data-testid="diagram-teach-press">
            {teaching.arrows.map((a, i) => (a.kind === 'press' ? teachArrowShape(a, i) : null))}
          </g>
        )}

        {teaching && teachBall()}

        {texts.map((t, i) => {
          const [x, y] = px([t.x, t.y]);
          const sel = isSel({ list: 'texts', index: i });
          const tPx = textPx(t);
          const hw = textHalfWidth(t.text, tPx);
          const drawn = textDrawnRot(t, turn);
          return (
            <g key={`t${i}`} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})${drawn ? ` rotate(${drawn})` : ''}`} data-testid="diagram-text" data-rot={t.rot}>
              {sel && (
                <rect x={-hw - 6} y={-tPx * 0.85} width={hw * 2 + 12} height={tPx * 1.7} rx={6} fill="rgba(255,178,36,0.2)" stroke={SEL} strokeWidth={2} data-testid="diagram-selected" />
              )}
              <text
                textAnchor="middle"
                dominantBaseline="central"
                fill="#fff"
                stroke="rgba(15,23,42,0.85)"
                strokeWidth={still ? 2 : 3.5}
                paintOrder="stroke"
                style={{ font: font(still ? Math.max(6 * k, tPx * 0.9) : tPx) }}
              >
                {t.text}
              </text>
            </g>
          );
        })}

        {teaching?.zones && teaching.zones.some((z) => z.label) && !still && (
          <g opacity={marksOpacity} data-testid="diagram-teach-zone-labels">
            {teaching.zones.map(teachZoneLabel)}
          </g>
        )}

        {/* Order badges last but the editing aids: never covered by a label, a player or a thing. */}
        <g data-testid="diagram-arrow-numbers" opacity={arrowOpacity < 1 ? arrowOpacity : undefined}>
          {diagram.arrows.map(arrowBadge)}
        </g>
        {teaching?.arrows && teaching.arrows.some((a) => a.label) && !still && (
          <g opacity={marksOpacity} data-testid="diagram-teach-arrow-labels">
            {teaching.arrows.map(teachArrowBadge)}
          </g>
        )}

        {lockBadgeList()}

        {previewShape()}

        {arrowStart && (
          <g transform={`translate(${px(arrowStart)[0].toFixed(1)} ${px(arrowStart)[1].toFixed(1)})`} data-testid="diagram-arrow-start">
            <circle r={Math.max(7, r * 0.5)} fill="rgba(255,255,255,0.25)" stroke="#fff" strokeWidth={2} strokeDasharray="3 3" />
            <circle r={3} fill="#fff" />
          </g>
        )}

        {guides && (
          <g stroke="#fbbf24" strokeWidth={1.25} strokeDasharray="5 4" opacity={0.95} pointerEvents="none" data-testid="diagram-guides">
            {guides.x !== null && <path d={`M${px([guides.x, 0])[0].toFixed(1)} 0 V${H}`} data-testid="diagram-guide-x" />}
            {guides.y !== null && <path d={`M0 ${px([0, guides.y])[1].toFixed(1)} H${W}`} data-testid="diagram-guide-y" />}
            {/* Equal spacing (owner r14): each equal gap a solid orange span with end ticks, as Figma's. */}
            {(guides.spacing ?? []).map((m, i) => {
              const across = m.axis === 'x';
              const a = across ? px([m.a, m.at]) : px([m.at, m.a]);
              const z = across ? px([m.b, m.at]) : px([m.at, m.b]);
              const tick = 5;
              const d = across
                ? `M${a[0].toFixed(1)} ${a[1].toFixed(1)} H${z[0].toFixed(1)} M${a[0].toFixed(1)} ${(a[1] - tick).toFixed(1)} V${(a[1] + tick).toFixed(1)} M${z[0].toFixed(1)} ${(z[1] - tick).toFixed(1)} V${(z[1] + tick).toFixed(1)}`
                : `M${a[0].toFixed(1)} ${a[1].toFixed(1)} V${z[1].toFixed(1)} M${(a[0] - tick).toFixed(1)} ${a[1].toFixed(1)} H${(a[0] + tick).toFixed(1)} M${(z[0] - tick).toFixed(1)} ${z[1].toFixed(1)} H${(z[0] + tick).toFixed(1)}`;
              return <path key={`sp${i}`} d={d} strokeDasharray="none" strokeWidth={2} strokeLinecap="round" data-testid="diagram-spacing" data-axis={m.axis} />;
            })}
          </g>
        )}

        {(handles ?? []).map((h, i) => (
          <g key={`h${i}`} transform={`translate(${h.at[0].toFixed(1)} ${h.at[1].toFixed(1)})`} data-testid={`diagram-handle-${h.kind}`} pointerEvents="none">
            {h.kind === 'stretch' ? (
              // A gate's width (owner r14): a ring round its cone with arrows both ways along the gate.
              <g transform={`rotate(${(selectedRot + 0).toFixed(1)})`}>
                <circle r={11} fill="rgba(255,178,36,0.16)" stroke={SEL} strokeWidth={2.5} />
                <path d="M-17 0 L-13 -3.5 L-13 3.5 Z M17 0 L13 -3.5 L13 3.5 Z" fill={SEL} />
              </g>
            ) : h.kind === 'rotate' ? (
              <>
                <circle r={11} fill="#fff" stroke={NAVY} strokeWidth={1.5} />
                <path d="M-5 1 A5 5 0 1 0 -1.5 -4.8" fill="none" stroke={NAVY} strokeWidth={1.8} strokeLinecap="round" />
                <path d="M-1.2 -8 L-1.2 -2.6 L-6 -4.6 Z" fill={NAVY} />
              </>
            ) : h.kind === 'viaRemove' ? (
              <>
                <circle r={10} fill="#dc2626" stroke="#fff" strokeWidth={2} />
                <path d="M-3.6 -3.6 L3.6 3.6 M3.6 -3.6 L-3.6 3.6" stroke="#fff" strokeWidth={2.2} strokeLinecap="round" />
              </>
            ) : h.kind === 'via' ? (
              <circle r={7.5} fill={activeVia === h.index ? SEL : '#fff'} stroke={activeVia === h.index ? '#fff' : SEL} strokeWidth={2.5} data-via-index={h.index} />
            ) : h.kind === 'resize' && h.index !== undefined ? (
              // A box's side handle (owner r13): drawn small (the finger's target is larger), a corner
              // a square, an edge's middle a short bar along the edge, turned with the box.
              boxHandle(h.index)
            ) : h.kind === 'resize' ? (
              <rect x={-8} y={-8} width={16} height={16} rx={3} fill="#fff" stroke={SEL} strokeWidth={2.5} />
            ) : (
              <circle r={h.kind === 'bend' ? 9 : 8} fill={h.kind === 'bend' ? SEL : '#fff'} stroke={h.kind === 'bend' ? '#fff' : SEL} strokeWidth={2.5} />
            )}
          </g>
        ))}

        {zoneLabel && sizeLabel(zoneLabel)}
        {measure && measurePill(measure)}

        {overlay && overlay.length > 0 && (
          <g opacity={0.45} pointerEvents="none" data-testid="diagram-sketch-overlay">
            {overlay.map((s, i) => (
              <path
                key={`k${i}`}
                d={smoothPathD(s.points.map(px))}
                fill="none"
                stroke={COLOR_HEX[s.color]}
                strokeWidth={penWidth(s.w)}
                strokeDasharray={`${(lineBase * 2.5).toFixed(1)} ${(lineBase * 2).toFixed(1)}`}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ))}
          </g>
        )}

        <defs>
          <NetPattern id={netId} />
        </defs>
      </svg>
    </div>
  );
}

export default memo(DrillDiagramBoard);

/** The CSS that turns a board W x H into its screen box (top-left origin, clockwise). */
export const turnedBoardStyle = (boardH: number): React.CSSProperties => ({
  position: 'absolute',
  left: 0,
  top: 0,
  transformOrigin: '0 0',
  transform: `translate(${boardH}px, 0) rotate(90deg)`,
});

/**
 * How far in from the board's edges (px, as SHOWN: turned when the display is) its pitch lines run.
 * Every area with lines keeps them TRAINING_LINE_MARGIN in on all four sides, except the half pitch:
 * its halfway line is ON the board's bottom edge (trainingPitch's lines rectangle), which turned is
 * the left edge. Ruutu has no lines (0). The editor fits the lines with it, the thumbnails centre them.
 */
export function displayLinesInset(area: AreaSpec): { l: number; r: number; t: number; b: number } {
  const m = hasPitchLines(areaOf(area)) ? TRAINING_LINE_MARGIN : 0;
  const own = { t: m, l: m, r: m, b: areaOf(area) === 'half' ? 0 : m };
  return displayTurn(area) ? { l: own.b, r: own.t, t: own.l, b: own.r } : own;
}

/**
 * The shift (px) that puts the pitch lines in the middle of the board's box (T40, owner 2026-12-20):
 * 0 for every area but the half pitch, whose lines sit half a margin towards the halfway line - a
 * whole 5 px margin is a lot on a 56 px card, so an own drill on the default half pitch looked
 * off-centre beside the ready drills.
 */
export function linesCentreShift(area: AreaSpec): { x: number; y: number } {
  const ins = displayLinesInset(area);
  return { x: (ins.r - ins.l) / 2, y: (ins.b - ins.t) / 2 };
}

/**
 * The board as every still surface shows it (owner round 2: the ONE display
 * transform, `displayTurn`): `boxWidth` is the width on the screen. A half
 * pitch is turned 90 degrees clockwise (goal on the right) with what is read
 * kept upright; other areas draw as stored. The form preview, the full
 * screen, the cards, thumbnails and the share images use the same transform.
 */
export const DisplayBoard = memo(function DisplayBoard({
  boxWidth,
  runoff = false,
  centreLines = false,
  ...props
}: Omit<DrillDiagramBoardProps, 'width' | 'turn' | 'bleed'> & {
  boxWidth: number;
  /**
   * Keep the picture whole (owner 2026-12-11): a run-off frame (displayBleed) inside `boxWidth`, so the
   * goal's net and the items on the edge lines are never cut. The board is drawn that much smaller.
   */
  runoff?: boolean;
  /**
   * T40: move the board so its pitch LINES sit in the middle of the box (linesCentreShift), for
   * surfaces that paint their grass behind the board (`grass="lines"` or a backing of their own).
   */
  centreLines?: boolean;
}) {
  const shift = centreLines ? linesCentreShift(props.diagram) : { x: 0, y: 0 };
  if (shift.x || shift.y) {
    return (
      <div style={{ transform: `translate(${shift.x}px, ${shift.y}px)` }} data-testid="display-board-centred" data-shift={`${shift.x},${shift.y}`}>
        <DisplayBoard {...props} boxWidth={boxWidth} runoff={runoff} />
      </div>
    );
  }
  const turn = displayTurn(props.diagram);
  // Without a run-off frame a goal on a line still gets room for its net (never cut at the edge).
  const b = runoff ? displayBleed(props.diagram, boxWidth, !!props.still) : goalLineBleed(props.diagram, boxWidth, !!props.still);
  if (!turn) return <DrillDiagramBoard {...props} width={Math.max(1, boxWidth - 2 * b)} bleed={b} />;
  // Turned: the board's own width runs down the box, its height across it.
  const W = Math.max(1, Math.round((boxWidth - 2 * b) * diagramAspect(props.diagram)));
  const H = boardHeight(props.diagram, W);
  return (
    <div className="relative overflow-hidden" style={{ width: H + 2 * b, height: W + 2 * b }} data-testid="display-board" data-turned="true">
      <div style={turnedBoardStyle(H + 2 * b)}>
        <DrillDiagramBoard {...props} width={W} turn={turn} bleed={b} />
      </div>
    </div>
  );
});

/**
 * The run-off frame (px) a picture `boxWidth` wide keeps round its board (DisplayBoard `runoff`): room
 * for the goal's net behind the goal line and for a disc (at the drawing's size) on an edge line.
 */
export function displayBleed(diagram: DrillDiagram, boxWidth: number, still: boolean): number {
  if (!(boxWidth > 0)) return 0;
  // The board's own width (the 68 m side) for this box, near enough for the frame's size.
  const W = displayTurn(diagram) ? boxWidth * diagramAspect(diagram) : boxWidth;
  const net = hasGoals(areaOf(diagram), areaPartOf(diagram)) ? trainingNetDepth(W, courtOf(diagram) === 'futsal' ? courtSizeOf(diagram).w : undefined) - TRAINING_LINE_MARGIN : 0;
  const disc = boardDiscRadius(W, still, diagram.area) * itemScaleOf(diagram);
  return Math.max(goalLineBleed(diagram, boxWidth, still), Math.min(Math.round(boxWidth * 0.08), Math.ceil(Math.max(net, disc) + 2)));
}

/**
 * The frame (px) a picture `boxWidth` wide needs so the goals on its lines (posts on the line, the net
 * out of the pitch: goalOnLine) show whole: the deepest net past the board's edge, plus 2 px. 0
 * without such a goal. At most 15 % of the picture's width (a goal drawn very large).
 */
export function goalLineBleed(diagram: DrillDiagram, boxWidth: number, still: boolean): number {
  if (!(boxWidth > 0)) return 0;
  const reach = goalEdgeReach(diagram);
  // A still picture has no selection outline round the goal: only the net.
  const pad = still ? GOAL_SELECTION_PAD_R * itemScaleOf(diagram) : 0;
  const most = Math.max(reach.top, reach.bottom, reach.left, reach.right) - pad;
  if (!(most > 0)) return 0;
  const W = displayTurn(diagram) ? boxWidth * diagramAspect(diagram) : boxWidth;
  // The lines' inset (every area with pitch lines; Ruutu's edge is the board's).
  const inset = hasPitchLines(diagram.area) ? TRAINING_LINE_MARGIN : 0;
  const out = most * boardDiscRadius(W, still, diagram.area) - inset;
  return out > 0 ? Math.min(Math.round(boxWidth * 0.15), Math.ceil(out + 2)) : 0;
}

/**
 * The board's width on the screen that fits it whole into a square of `side`
 * (polish #2): a wide picture spans the width, a tall one (the full pitch) the
 * height, so rows of thumbnails share one shape whatever the area.
 */
export const squareFitWidth = (area: AreaSpec, side: number): number => {
  const aspect = displayAspect(area);
  return Math.max(1, Math.floor(aspect >= 1 ? side : side * aspect));
};

/** What a harjoite without a picture is: its drill type (the library) or its part of the practice (a session row). */
export type ThumbKind = DrillCategory | TrainingBlockPhase;

/** The piece of equipment a harjoite without a picture shows for its kind (every kind: a new one must pick its own). */
const KIND_GLYPH: Record<ThumbKind, DrillObjectType> = {
  other: 'cone',
  break: 'cone',
  warmup: 'cone',
  cooldown: 'cone',
  technical: 'ball',
  set_piece: 'ball',
  main: 'ball',
  tactical: 'marker',
  physical: 'hurdle',
  rondo: 'ring',
  small_sided_game: 'goal_small',
  game: 'goal_small',
  finishing: 'goal',
  goalkeeping: 'goal',
};

/**
 * A harjoite with no picture (owner r3 2026-12-11: never an empty field that
 * looks like a lost drawing): a navy tile with the editor's round magnet - the
 * piece of equipment for its kind - and, where the tile has room and no name
 * sits beside it, a short label (the drill's name or its type). The same
 * everywhere a drill's small picture shows.
 */
export function NoDiagramThumb({ label, kind, width }: { label?: string; kind?: ThumbKind; width: number }) {
  const id = useId();
  const disc = Math.round(Math.min(44, Math.max(20, width * (label ? 0.3 : 0.42))));
  const showLabel = !!label && width >= 64;
  return (
    <span
      className="absolute inset-0 flex flex-col items-center justify-center gap-1 overflow-hidden bg-[linear-gradient(160deg,#1c2742,#111a2e)] px-1 text-center shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]"
      data-testid="drill-thumb-none"
      data-kind={kind}
    >
      <MagnetDisc px={disc} testId="drill-thumb-none-glyph">
        <ObjectIcon type={kind ? KIND_GLYPH[kind] : 'cone'} id={`none-${id}`} px={Math.round(disc * 0.62)} />
      </MagnetDisc>
      {showLabel && (
        <span
          className={`line-clamp-2 max-w-full break-words font-semibold leading-tight text-ink-2 ${width >= 120 ? 'text-[13px]' : 'text-[10.5px]'}`}
          data-testid="drill-thumb-none-label"
        >
          {label}
        </span>
      )}
    </span>
  );
}

/**
 * Grass behind a picture that does not fill its box (a square thumbnail, the run mode's hero): painted
 * once over the whole box, upright, with the training seed - the board on it draws its lines only
 * (`grass="lines"`), so the grass runs on edge to edge like the match view's pitch.
 */
export function TrainingGrassBacking({ width, height, court = 'soccer' }: { width: number; height: number; /** The picture's sport (courtOf its drawing): grass or the futsal floor. */ court?: GameType }) {
  const painter = useMemo(() => {
    const config = getFieldConfig(court);
    return (ctx: CanvasRenderingContext2D, w: number, h: number) => paintTrainingGrass(ctx, w, h, config);
  }, [court]);
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true" data-testid="training-grass-backing">
      <GrassCanvas width={width} height={height} painter={painter} maxDpr={STILL_MAX_DPR} />
    </div>
  );
}

/**
 * A still diagram that fills its container's width (library cards, the Practice Card).
 * `square`: the picture sits whole and centred in a square box on a grass-dark
 * backing, so a list's thumbnails all have the same shape (the picker, the editor rows).
 * No picture (`diagram` null or nothing drawn): NoDiagramThumb in the same box
 * (a half pitch's shape, or the square) with `label` and `kind`.
 */
export const DrillDiagramThumb = memo(function DrillDiagramThumb({
  diagram,
  fallbackWidth = 120,
  square = false,
  label,
  kind,
  runoff = true,
}: {
  diagram: DrillDiagram | null | undefined;
  fallbackWidth?: number;
  square?: boolean;
  /** No picture: the short text on the tile (leave out where the name is already beside it). */
  label?: string;
  /** No picture: the drill's type or the practice part, for the tile's glyph. */
  kind?: ThumbKind;
  /**
   * A run-off frame round the board (DisplayBoard `runoff`, default on): the goal's net and the items on
   * the edge lines stay whole, never cut by the card's edge or its rounded corner (owner 2026-12-11).
   */
  runoff?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setW(el.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Lists hold many thumbnails (T11): the grass canvas only while the thumb is
  // on or near the screen. Without IntersectionObserver every thumb paints.
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => setNear(entries.some((e) => e.isIntersecting)), { rootMargin: '300px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const side = Math.floor(w > 0 ? w : fallbackWidth);
  const first = useMemo(() => (diagram && !isDiagramEmpty(diagram) ? diagramAtFrame(diagram, 0) : null), [diagram]);
  if (!first || !diagram) {
    return (
      <div
        ref={ref}
        className={`relative w-full overflow-hidden ${square ? 'aspect-square' : ''}`}
        style={square ? undefined : { aspectRatio: String(displayAspect({ area: 'half' })) }}
        aria-hidden="true"
        data-square={square ? 'true' : undefined}
      >
        <NoDiagramThumb label={label} kind={kind} width={side} />
      </div>
    );
  }
  const width = square ? squareFitWidth(diagram, side) : side;
  const frames = frameCount(diagram);
  return (
    <div
      ref={ref}
      className={`relative w-full ${square ? 'flex aspect-square items-center justify-center overflow-hidden' : ''}`}
      style={square ? { background: TRAINING_FRAME_NAVY } : undefined}
      aria-hidden="true"
      data-near={near ? 'true' : 'false'}
      data-square={square ? 'true' : undefined}
    >
      {/* A square: the grass fills the whole square (as the match view's pitch), the board's lines on it. */}
      {square && near && <TrainingGrassBacking width={side} height={side} court={courtOf(diagram)} />}
      <DisplayBoard diagram={first} boxWidth={width} still grass={near ? (square ? 'lines' : true) : false} runoff={runoff} centreLines={square} />
      {/* A phased drill (#33) says so on its small picture: a play mark and the number of frames. */}
      {frames > 1 && (
        <span
          className="absolute bottom-1 left-1 flex items-center gap-0.5 rounded-full bg-black/65 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white"
          data-testid="diagram-phases-badge"
        >
          <HiPlay className="h-2.5 w-2.5" />
          {frames}
        </span>
      )}
    </div>
  );
});

/** The drill card's picture frame (owner r33 T1, option E1): 2:3, sized to the tallest pitch shape. */
export const DRILL_CARD_ASPECT = 2 / 3;
/** The edge space round the pitch in a framed picture, as a share of the frame's width (the same on every card). */
const FRAME_EDGE_SHARE = 0.05;

/**
 * Where the whole board sits in a `w` x `h` frame (r33 E1: no zoom): the board and its run-off frame
 * fitted inside the frame with the same edge space on every card, centred. `dw` is the board's
 * display width (board only), `left` / `top` its top-left corner in the frame.
 */
export function framedBoardBox(d: DrillDiagram, w: number, h: number): { dw: number; left: number; top: number } {
  const da = displayAspect(d);
  const p = Math.max(displayBleed(d, Math.min(w, h * da), true), Math.round(w * FRAME_EDGE_SHARE));
  const dw = Math.max(1, Math.min(w - 2 * p, (h - 2 * p) * da));
  return { dw, left: (w - dw) / 2, top: (h - dw / da) / 2 };
}

/**
 * A drill's picture in a fixed frame (r33 T1/T3/T5, option E1): every card the same shape (2:3 by
 * default), the whole pitch fitted (no zoom), and the sport's surface (grass or the futsal floor)
 * painted once across the whole frame - the board draws only its lines on it, so there is no seam and
 * no edge bar. A drill with nothing drawn shows the same frame on its sport's own surface (`court`:
 * the drill's sport) with the theme's glyph and `label`. Sharp corners (.drill-pic, owner O13).
 */
export const FramedDrillThumb = memo(function FramedDrillThumb({
  diagram,
  court = 'soccer',
  label,
  kind,
  aspect = DRILL_CARD_ASPECT,
  fallbackWidth = 160,
  teaching,
}: {
  diagram: DrillDiagram | null | undefined;
  /** The drill's sport: the empty frame's surface (a drawn picture follows its own drawing). */
  court?: GameType;
  /** No picture: the theme's name on the frame (leave out where the name is already beside it). */
  label?: string;
  /** No picture: the drill's type, for the glyph. */
  kind?: ThumbKind;
  aspect?: number;
  fallbackWidth?: number;
  /** The Pelikirja's marks on the picture (its concept cards); absent for every drill. */
  teaching?: BoardTeaching;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setW(el.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // As DrillDiagramThumb: the canvases only while the frame is on or near the screen.
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => setNear(entries.some((e) => e.isIntersecting)), { rootMargin: '300px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const first = useMemo(() => (diagram && !isDiagramEmpty(diagram) ? diagramAtFrame(diagram, 0) : null), [diagram]);
  const W = Math.floor(w > 0 ? w : fallbackWidth);
  const H = Math.round(W / aspect);
  const frames = frameCount(diagram);
  let inner: React.ReactNode = null;
  if (!first) {
    const disc = Math.round(Math.max(22, Math.min(40, Math.min(W, H) * 0.3)));
    inner = (
      <>
        {near && <TrainingGrassBacking width={W} height={H} court={court} />}
        <span className="absolute inset-0 bg-black/25" />
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 px-1 text-center" data-testid="drill-thumb-none" data-kind={kind} data-court={court}>
          <MagnetDisc px={disc} testId="drill-thumb-none-glyph">
            <ObjectIcon type={kind ? KIND_GLYPH[kind] : 'cone'} id={`framed-none-${id}`} px={Math.round(disc * 0.62)} />
          </MagnetDisc>
          {label && W >= 64 && (
            <span className="max-w-full truncate text-[12.5px] font-semibold leading-tight text-white/90 [text-shadow:0_1px_2px_rgb(0_0_0/0.6)]" data-testid="drill-thumb-none-label">
              {label}
            </span>
          )}
        </span>
      </>
    );
  } else {
    const f = framedBoardBox(first, W, H);
    // The board element is its width plus a goal's net on a line (b) each side.
    let b = goalLineBleed(first, f.dw, true);
    b = goalLineBleed(first, f.dw + 2 * b, true);
    inner = (
      <>
        {near && <TrainingGrassBacking width={W} height={H} court={courtOf(first)} />}
        <div className="absolute" style={{ left: Math.round(f.left - b), top: Math.round(f.top - b) }}>
          <DisplayBoard diagram={first} boxWidth={Math.round(f.dw + 2 * b)} still grass={near ? 'lines' : false} centreLines teaching={teaching} />
        </div>
      </>
    );
  }
  return (
    <div
      ref={ref}
      className="drill-pic relative w-full overflow-hidden"
      style={{ aspectRatio: String(aspect), background: TRAINING_FRAME_NAVY }}
      aria-hidden="true"
      data-testid="drill-frame"
      data-near={near ? 'true' : 'false'}
    >
      {inner}
      {frames > 1 && (
        <span
          className="absolute bottom-1 left-1 flex items-center gap-0.5 rounded-full bg-black/65 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white"
          data-testid="diagram-phases-badge"
        >
          <HiPlay className="h-2.5 w-2.5" />
          {frames}
        </span>
      )}
    </div>
  );
});

// ---------------------------------------------------------------------------
// Phase playback (plan section 13.12 #33): play / step through a phased
// drill's frames. The items tween (tweenFrames, requestAnimationFrame) and the
// arrows of the frame reached fade in. Under prefers-reduced-motion there is
// no play and no tween: the steps jump. The loop stops on unmount.
// ---------------------------------------------------------------------------

/** prefers-reduced-motion, following the setting while mounted. */
export function usePrefersReducedMotion(): boolean {
  const query = '(prefers-reduced-motion: reduce)';
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(query);
    const update = () => setReduced(mq.matches);
    update();
    mq.addEventListener?.('change', update);
    return () => mq.removeEventListener?.('change', update);
  }, []);
  return reduced;
}

export interface PhasePlayback {
  /** Frames in all (1 = no phases: no controls). */
  count: number;
  /** The frame shown (during a transition: the one it is heading to). */
  frame: number;
  /** What to draw now. */
  diagram: DrillDiagram;
  arrowOpacity: number;
  playing: boolean;
  /** Motion is off (prefers-reduced-motion): no play, steps jump. */
  reduced: boolean;
  toggle: () => void;
  step: (dir: -1 | 1) => void;
  goTo: (frame: number) => void;
}

interface Tween {
  from: number;
  to: number;
  t: number;
}

export function usePhasePlayback(diagram: DrillDiagram): PhasePlayback {
  const count = frameCount(diagram);
  const reduced = usePrefersReducedMotion();
  const [frame, setFrame] = useState(0);
  const [tween, setTween] = useState<Tween | null>(null);
  const [playing, setPlaying] = useState(false);
  const raf = useRef<number | null>(null);
  const frameRef = useRef(0);
  const tweenRef = useRef<Tween | null>(null);

  const show = useCallback((f: number) => {
    frameRef.current = f;
    setFrame(f);
  }, []);
  const setT = useCallback((tw: Tween | null) => {
    tweenRef.current = tw;
    setTween(tw);
  }, []);
  const cancel = useCallback(() => {
    if (raf.current !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf.current);
    raf.current = null;
  }, []);

  // A changed drill (the editor) starts over on its first frame: the frame, a transition and play
  // belong to the drill they were started on (`owner`); the loop stops on a change and on unmount.
  const [owner, setOwner] = useState(diagram);
  const stale = owner !== diagram;
  useEffect(() => cancel, [diagram, cancel]);

  /** Where a stop lands mid-transition: the nearer frame. */
  const settle = useCallback(() => {
    cancel();
    if (stale) {
      setOwner(diagram);
      setT(null);
      show(0);
      return 0;
    }
    const tw = tweenRef.current;
    if (tw) {
      setT(null);
      show(tw.t >= 0.5 ? tw.to : tw.from);
    }
    return tw ? (tw.t >= 0.5 ? tw.to : tw.from) : frameRef.current;
  }, [cancel, setT, show, stale, diagram]);

  /** Moves through `path` from `start`: a hold on each frame first when `hold`, then the transition. */
  const run = useCallback(
    (start: number, path: number[], hold: boolean) => {
      cancel();
      if (path.length === 0 || typeof requestAnimationFrame !== 'function') {
        setPlaying(false);
        return;
      }
      let from = start;
      let index = 0;
      let t0: number | null = null;
      let holdMs = hold ? PHASE_HOLD_MS : 0;
      const tick = (now: number) => {
        if (t0 === null) t0 = now;
        const elapsed = now - t0;
        if (elapsed < holdMs) {
          raf.current = requestAnimationFrame(tick);
          return;
        }
        const to = path[index];
        const t = Math.min(1, (elapsed - holdMs) / PHASE_TWEEN_MS);
        if (t < 1) {
          setT({ from, to, t });
          raf.current = requestAnimationFrame(tick);
          return;
        }
        setT(null);
        show(to);
        from = to;
        index += 1;
        t0 = null;
        holdMs = PHASE_HOLD_MS;
        if (index >= path.length) {
          raf.current = null;
          setPlaying(false);
          return;
        }
        raf.current = requestAnimationFrame(tick);
      };
      raf.current = requestAnimationFrame(tick);
    },
    [cancel, setT, show],
  );

  const toggle = useCallback(() => {
    if (count < 2 || reduced) return;
    if (playing && !stale) {
      settle();
      setPlaying(false);
      return;
    }
    const at = settle();
    // From the last frame, play starts over from the first.
    const start = at >= count - 1 ? 0 : at;
    show(start);
    setPlaying(true);
    run(start, Array.from({ length: count - 1 - start }, (_, i) => start + 1 + i), true);
  }, [count, reduced, playing, stale, settle, show, run]);

  const step = useCallback(
    (dir: -1 | 1) => {
      setPlaying(false);
      const at = settle();
      const to = Math.max(0, Math.min(count - 1, at + dir));
      if (to === at) return;
      if (reduced) show(to);
      else run(at, [to], false);
    },
    [count, reduced, settle, show, run],
  );

  const goTo = useCallback(
    (f: number) => {
      setPlaying(false);
      settle();
      show(Math.max(0, Math.min(count - 1, f)));
    },
    [count, settle, show],
  );

  const shownFrame = stale ? 0 : Math.min(frame, count - 1);
  const shownTween = stale ? null : tween;
  const still = useMemo(() => diagramAtFrame(diagram, shownFrame), [diagram, shownFrame]);
  const moving = shownTween ? tweenFrames(diagram, shownTween.from, shownTween.to, shownTween.t) : null;
  return {
    count,
    frame: shownTween ? shownTween.to : shownFrame,
    diagram: moving ? moving.diagram : still,
    arrowOpacity: moving ? moving.arrowOpacity : 1,
    playing: playing && !stale,
    reduced,
    toggle,
    step,
    goTo,
  };
}

const CONTROL_BTN =
  'flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';

/**
 * Play, the step buttons and a dot per frame (#33). Nothing for a drill
 * without phases; no play button under prefers-reduced-motion.
 */
export function PhaseControls({
  playback,
  className = '',
  testId = 'phase-controls',
}: {
  playback: PhasePlayback;
  className?: string;
  testId?: string;
}) {
  const { t } = useTranslation();
  const { count, frame, playing, reduced, toggle, step, goTo } = playback;
  if (count < 2) return null;
  const playLabel = playing ? t('training.phases.pause', 'Pause') : t('training.phases.play', 'Play');
  return (
    <div className={`flex items-center justify-center gap-1.5 ${className}`} role="group" aria-label={t('training.phases.label', 'Phases')} data-testid={testId}>
      {!reduced && (
        <button
          type="button"
          onClick={toggle}
          aria-label={playLabel}
          aria-pressed={playing}
          className={`flex h-11 flex-shrink-0 items-center justify-center gap-1.5 rounded-full px-3.5 text-[14px] font-bold ${playing ? 'border border-white/10 bg-surface-2 text-ink' : 's1-primary'} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action`}
          data-testid={`${testId}-play`}
        >
          {playing ? <HiPause className="h-5 w-5" aria-hidden="true" /> : <HiPlay className="h-5 w-5" aria-hidden="true" />}
          {playLabel}
        </button>
      )}
      <button type="button" onClick={() => step(-1)} disabled={frame === 0} aria-label={t('training.phases.prev', 'Previous phase')} className={CONTROL_BTN} data-testid={`${testId}-prev`}>
        <HiChevronLeft className="h-5 w-5" aria-hidden="true" />
      </button>
      <div className="flex items-center">
        {Array.from({ length: count }, (_, i) => (
          <button
            key={i}
            type="button"
            onClick={() => goTo(i)}
            aria-label={t('training.phases.frame', 'Phase {{n}}', { n: i + 1 })}
            aria-current={i === frame ? 'step' : undefined}
            className={`flex h-11 w-7 items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action rounded-full`}
            data-testid={`${testId}-dot-${i + 1}`}
          >
            <span className={`block rounded-full transition-colors ${i === frame ? 'h-3 w-3 bg-action' : 'h-2.5 w-2.5 bg-white/30'}`} />
          </button>
        ))}
      </div>
      <button type="button" onClick={() => step(1)} disabled={frame >= count - 1} aria-label={t('training.phases.next', 'Next phase')} className={CONTROL_BTN} data-testid={`${testId}-next`}>
        <HiChevronRight className="h-5 w-5" aria-hidden="true" />
      </button>
      <span className="sr-only" aria-live="polite" data-testid={`${testId}-status`}>
        {t('training.phases.frameOf', 'Phase {{n}} / {{total}}', { n: frame + 1, total: count })}
      </span>
    </div>
  );
}

/**
 * A drill picture that fills its container's width and plays its phases
 * (the starter drill view): the board, then the controls under it. A drill
 * without phases is the plain still picture.
 */
export const PhasedDiagram = memo(function PhasedDiagram({
  diagram,
  fallbackWidth = 320,
  ariaLabel,
}: {
  diagram: DrillDiagram;
  fallbackWidth?: number;
  ariaLabel?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setW(el.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const playback = usePhasePlayback(diagram);
  const width = Math.floor(w > 0 ? w : fallbackWidth);
  return (
    <div className="flex flex-col gap-2" data-testid="phased-diagram" data-frame={playback.frame + 1}>
      <div ref={ref} className="w-full overflow-hidden" aria-hidden={ariaLabel ? undefined : true}>
        <DisplayBoard diagram={playback.diagram} boxWidth={width} still arrowOpacity={playback.arrowOpacity} ariaLabel={ariaLabel} />
      </div>
      <PhaseControls playback={playback} />
    </div>
  );
});
