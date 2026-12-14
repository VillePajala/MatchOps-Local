'use client';

import React from 'react';
import { BENCH_DEFAULT_R, GATE_DEFAULT_R, GOAL_SHAPE_R, goalShapeOf } from './diagram';
import type { DiagramColor, DrillDiagram, DrillObjectType, GoalSize } from './types';

/**
 * How the drill diagram's pieces look: colours and the shapes of the things
 * on the field, drawn at (0, 0) for a disc radius `r` (pixels). Shared by the
 * board (DrillDiagramBoard) and the editor's tool buttons and palette, so a
 * button looks like what it puts down.
 */

/**
 * Match view style (owner-approved r6c, 2026-12-11): the teams are the match
 * view's discs - Joukkue A a white disc with a navy number, Joukkue B a navy
 * disc with a white ring and number, a neutral a yellow bib; the goalkeeper a
 * pink disc ringed in its team's colour. Orange (ACTION) is only for actions:
 * the selection ring, a chosen tool, Valmis, the active phase.
 */
export const ACTION = '#ffb224';
export const TEAM_A = '#f4f6f9';
export const NAVY = '#0f172a';
export const TEAM_B = NAVY;
export const NEUTRAL = '#facc15';
/** The goalkeeper's own colour (with the team colour round it). */
export const GK_COLOR = '#e879f9';
/** The cones' orange-red (cones, tall cones, markers, hurdles, poles): not the action orange. */
export const CONE_COLOR = '#f2561d';

export const COLOR_HEX: Record<DiagramColor, string> = {
  yellow: TEAM_A,
  blue: TEAM_B,
  red: '#f0506e',
  green: '#3ccf7a',
  orange: '#ff8f1a',
  white: '#f8fafc',
  black: '#1e293b',
  purple: '#a78bfa',
  // Owner r16: a real yellow and a real blue (`yellow` draws Joukkue A's white, `blue` the navy).
  gold: '#facc15',
  sky: '#3b82f6',
};

/** Colours on which a label is written in white (the rest get navy). */
const DARK_COLORS = new Set<string>([COLOR_HEX.black, COLOR_HEX.red, COLOR_HEX.purple, COLOR_HEX.sky, NAVY]);
export const labelInk = (fill: string): string => (DARK_COLORS.has(fill) ? '#ffffff' : NAVY);

/** A team's disc colour: the picked palette colour, else Joukkue A's white / Joukkue B's navy. */
const sideHex = (diagram: Pick<DrillDiagram, 'teams'>, side: 'A' | 'B'): string => {
  const picked = diagram.teams?.[side];
  return picked ? COLOR_HEX[picked] : side === 'A' ? TEAM_A : TEAM_B;
};

/**
 * The neutral's colours in order of preference (owner r16): the yellow bib, then the first that no
 * team wears - so a neutral never looks like a team when a team is yellow (or orange ...).
 */
export const NEUTRAL_ORDER: readonly string[] = [NEUTRAL, COLOR_HEX.orange, COLOR_HEX.green, COLOR_HEX.purple];

export const teamHex = (diagram: Pick<DrillDiagram, 'teams'>, side: 'A' | 'B' | 'N'): string => {
  if (side !== 'N') return sideHex(diagram, side);
  const taken = [sideHex(diagram, 'A'), sideHex(diagram, 'B')];
  return NEUTRAL_ORDER.find((c) => !taken.includes(c)) ?? NEUTRAL;
};

/** A palette name as its colour; a version 1 free colour as it was written. */
export const colorHex = (color: string | undefined, fallback: string): string =>
  // Own keys only: an inherited name ("toString") is not a colour (T15).
  !color ? fallback : Object.prototype.hasOwnProperty.call(COLOR_HEX, color) ? COLOR_HEX[color as DiagramColor] : color;

/** The gym bench's light wood seat, its darker edge and its feet (owner r18). */
const BENCH_WOOD = '#d9b47c';
const BENCH_EDGE = '#7a5530';
const BENCH_FOOT = '#4b5563';

export const OBJECT_DEFAULT_COLOR: Record<DrillObjectType, string> = {
  cone: CONE_COLOR,
  goal_small: '#ffffff',
  ball: '#ffffff',
  goal: '#ffffff',
  marker: CONE_COLOR,
  pin: '#f0506e',
  cone_tall: CONE_COLOR,
  mannequin: '#facc15',
  pole: CONE_COLOR,
  ladder: '#e2e8f0',
  hurdle: CONE_COLOR,
  ring: '#5aa9ff',
  balls: '#ffffff',
  coach: NAVY,
  gate: CONE_COLOR,
  rebounder: '#e2e8f0',
  corner_flag: '#facc15',
  bench: BENCH_WOOD,
};

/** `#rrggbb` with an alpha (zones are see-through). */
export function withAlpha(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

interface ShapeProps {
  type: DrillObjectType;
  /** A goal's size (owner r17); absent = the full-size width, as drawn before r17. */
  goalSize?: GoalSize;
  /** A goal's width in disc radii when the drawing sets it (the futsal goal to scale, owner r18: goalShapeOf). */
  goalWidthR?: number;
  r: number;
  color?: string;
  still?: boolean;
  /** The id of the goal net pattern (one per board). */
  netId: string;
  /**
   * A gate's width (owner r14), px at this `r`: from one cone's middle to the other's. Default
   * GATE_DEFAULT_R * r. A bench's length end to end (owner r18), default BENCH_DEFAULT_R * r.
   */
  span?: number;
  /** Degrees that turn a gate's cones back upright on the screen (the gate itself is turned). */
  upright?: number;
}

/** The cone's picture (a small triangle with a white edge), centred on (0, 0): the cone and a gate's two cones. */
function ConeGlyph({ r, fill, still }: { r: number; fill: string; still: boolean }) {
  // The match-style mockup: 7 px on an 18 px disc.
  const s = r * 0.4;
  return (
    <g>
      <path d={`M0 ${-s + s * 0.16} L${s * 0.82} ${s * 0.78} L${-s * 0.82} ${s * 0.78} Z`} fill="rgba(0,0,0,0.3)" />
      <path d={`M0 ${-s} L${s * 0.82} ${s * 0.62} L${-s * 0.82} ${s * 0.62} Z`} fill={fill} stroke="#fff" strokeWidth={Math.max(still ? 0.6 : 0.8, s / 6)} strokeLinejoin="round" />
    </g>
  );
}

/** One thing on the field, unturned, centred on (0, 0). */
export function ObjectShape({ type, goalSize, goalWidthR, r, color, still = false, netId, span, upright = 0 }: ShapeProps) {
  const fill = colorHex(color, OBJECT_DEFAULT_COLOR[type]);
  const edge = still ? 0.8 : 1.5;
  switch (type) {
    case 'cone':
      return <ConeGlyph r={r} fill={fill} still={still} />;
    case 'gate': {
      // Portti (owner r14): two cones as one item and the gap between them faintly dashed; the gate
      // turns, its cones stay upright on the screen.
      const half = (span ?? GATE_DEFAULT_R * r) / 2;
      const turn = upright ? `rotate(${upright.toFixed(1)})` : undefined;
      return (
        <g data-gate-span={(half * 2).toFixed(1)}>
          <path
            d={`M${(-half).toFixed(1)} 0 L${half.toFixed(1)} 0`}
            stroke="#fff"
            strokeOpacity={0.7}
            strokeWidth={still ? 0.8 : 1.4}
            strokeDasharray={`${(r * 0.32).toFixed(1)} ${(r * 0.26).toFixed(1)}`}
            strokeLinecap="round"
          />
          {[-half, half].map((x) => (
            <g key={x} transform={`translate(${x.toFixed(1)} 0)${turn ? ` ${turn}` : ''}`}>
              <ConeGlyph r={r} fill={fill} still={still} />
            </g>
          ))}
        </g>
      );
    }
    case 'rebounder': {
      // Palautusseinä (owner r14): a frame with a net across, its face (rot 0: up) a thicker bar and
      // two short legs behind it.
      const w = r * 2.6;
      const h = r * 0.62;
      const leg = r * 0.42;
      return (
        <g>
          <path d={`M${-w * 0.36} ${h / 2} l${-leg * 0.35} ${leg} M${w * 0.36} ${h / 2} l${leg * 0.35} ${leg}`} stroke={fill} strokeWidth={still ? 0.9 : 1.8} strokeLinecap="round" />
          <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={1.5} fill={`url(#${netId})`} stroke={fill} strokeWidth={still ? 1 : 2.2} />
          <path d={`M${-w / 2} ${-h / 2} L${w / 2} ${-h / 2}`} stroke={fill} strokeWidth={still ? 1.8 : 3.6} strokeLinecap="round" />
        </g>
      );
    }
    case 'bench': {
      // Penkki (owner r18): a gym bench from above - the long wooden seat with a darker edge and a
      // centre seam, its two feet wider than the seat a little in from each end. It turns with the
      // pitch; its length is stretched like a gate's width.
      const len = Math.max(r * 1.6, span ?? BENCH_DEFAULT_R * r);
      const seat = r * 0.52;
      const foot = { w: r * 0.26, h: r * 0.95 };
      const inset = Math.min(len * 0.14, r * 0.9);
      const sw = still ? 0.7 : 1.2;
      return (
        <g data-bench-length={len.toFixed(1)}>
          {[-len / 2 + inset, len / 2 - inset].map((x) => (
            <rect key={x} x={x - foot.w / 2} y={-foot.h / 2} width={foot.w} height={foot.h} rx={foot.w * 0.35} fill={BENCH_FOOT} stroke="rgba(15,23,42,0.6)" strokeWidth={sw * 0.7} />
          ))}
          <rect x={-len / 2} y={-seat / 2} width={len} height={seat} rx={seat * 0.22} fill={fill} stroke={BENCH_EDGE} strokeWidth={sw} />
          <path d={`M${(-len / 2 + seat * 0.35).toFixed(1)} 0 L${(len / 2 - seat * 0.35).toFixed(1)} 0`} stroke={BENCH_EDGE} strokeOpacity={0.45} strokeWidth={sw * 0.8} />
        </g>
      );
    }
    case 'corner_flag': {
      // Kulmalippu (owner r14): a pole on its foot with a small flag, from the side like the cones.
      const top = -r * 0.85;
      const foot = r * 0.42;
      return (
        <g>
          <ellipse cy={foot} rx={r * 0.24} ry={r * 0.09} fill="rgba(0,0,0,0.35)" />
          <path d={`M0 ${foot} L0 ${top}`} stroke="#fff" strokeWidth={Math.max(still ? 0.8 : 1.4, r * 0.09)} strokeLinecap="round" />
          <path d={`M0 ${top} L${r * 0.62} ${top + r * 0.2} L0 ${top + r * 0.42} Z`} fill={fill} stroke="rgba(15,23,42,0.45)" strokeWidth={still ? 0.5 : 0.9} strokeLinejoin="round" />
        </g>
      );
    }
    case 'cone_tall': {
      const s = r * 0.78;
      return (
        <g>
          <path d={`M0 ${-s * 1.15} L${s * 0.55} ${s * 0.75} L${-s * 0.55} ${s * 0.75} Z`} fill={fill} stroke="#fff" strokeWidth={edge} strokeLinejoin="round" />
          <path d={`M${-s * 0.3} ${-s * 0.05} L${s * 0.3} ${-s * 0.05}`} stroke="#fff" strokeWidth={Math.max(1, s * 0.14)} strokeLinecap="round" />
        </g>
      );
    }
    case 'marker':
      return (
        <g>
          <circle r={r * 0.52} fill={fill} stroke="rgba(15,23,42,0.45)" strokeWidth={edge} />
          <circle r={r * 0.2} fill="rgba(15,23,42,0.28)" />
        </g>
      );
    case 'pin':
      return (
        <g>
          <ellipse cy={r * 0.18} rx={r * 0.3} ry={r * 0.46} fill="#fff" stroke={NAVY} strokeOpacity={0.5} strokeWidth={edge} />
          <circle cy={-r * 0.42} r={r * 0.2} fill="#fff" stroke={NAVY} strokeOpacity={0.5} strokeWidth={edge} />
          <rect x={-r * 0.28} y={-r * 0.12} width={r * 0.56} height={r * 0.14} fill={fill} />
        </g>
      );
    case 'goal_small': {
      const w = r * GOAL_SHAPE_R.goal_small.width;
      const h = r * GOAL_SHAPE_R.goal_small.depth;
      return <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={2} fill={`url(#${netId})`} stroke="#fff" strokeWidth={still ? 1 : 2.5} />;
    }
    case 'goal': {
      // Its posts along the bottom edge (y = h / 2), the net above them (rot 0 = the net up).
      const shape = goalShapeOf({ type: 'goal', goalSize });
      const w = r * (goalWidthR ?? shape.width);
      const h = r * shape.depth;
      return (
        <g>
          <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={2} fill={`url(#${netId})`} stroke="#fff" strokeWidth={still ? 1.2 : 3} />
          <path d={`M${-w / 2} ${h / 2} L${w / 2} ${h / 2}`} stroke="#fff" strokeWidth={still ? 2 : 4.5} strokeLinecap="round" />
        </g>
      );
    }
    case 'ball': {
      // White with a navy patch and a fine edge (the match-style mockup: 5.6 px on an 18 px disc).
      const br = still ? Math.max(2, r * 0.32) : Math.max(5, r * 0.31);
      const patch = [0, 1, 2, 3, 4]
        .map((i) => {
          const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
          return `${i ? 'L' : 'M'}${(Math.cos(a) * br * 0.42).toFixed(2)} ${(Math.sin(a) * br * 0.42).toFixed(2)}`;
        })
        .join(' ');
      return (
        <g>
          <circle r={br} cy={Math.max(0.6, br * 0.18)} fill="rgba(0,0,0,0.35)" />
          <circle r={br} fill="#fff" stroke="rgba(15,23,42,0.5)" strokeWidth={Math.max(0.6, br / 7)} />
          <path d={`${patch} Z`} fill={NAVY} />
        </g>
      );
    }
    case 'balls': {
      const br = still ? Math.max(2, r * 0.32) : Math.max(4.5, r * 0.32);
      const spots: [number, number][] = [
        [-br * 1.05, br * 0.6],
        [br * 1.05, br * 0.6],
        [0, -br * 1.1],
      ];
      return (
        <g>
          {spots.map(([x, y], i) => (
            <circle key={i} cx={x} cy={y} r={br} fill="#fff" stroke={NAVY} strokeWidth={Math.max(1, br * 0.28)} />
          ))}
        </g>
      );
    }
    case 'mannequin':
      // From above: the shoulders across, the head, and a nose showing which way it faces.
      return (
        <g>
          <ellipse rx={r * 0.95} ry={r * 0.34} fill={fill} stroke={NAVY} strokeOpacity={0.55} strokeWidth={edge} />
          <circle r={r * 0.27} fill={fill} stroke={NAVY} strokeOpacity={0.7} strokeWidth={edge} />
          <path d={`M${-r * 0.12} ${-r * 0.3} L0 ${-r * 0.5} L${r * 0.12} ${-r * 0.3} Z`} fill={NAVY} />
        </g>
      );
    case 'pole':
      return (
        <g>
          <circle r={r * 0.3} cy={r * 0.08} fill="rgba(0,0,0,0.35)" />
          <circle r={r * 0.26} fill={fill} stroke="#fff" strokeWidth={edge} />
        </g>
      );
    case 'ladder': {
      const w = r * 1.1;
      const h = r * 5.2;
      const rungs = 7;
      return (
        <g>
          <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={2} fill="rgba(15,23,42,0.18)" stroke={fill} strokeWidth={still ? 1 : 2.2} />
          {Array.from({ length: rungs }, (_, i) => {
            const y = -h / 2 + (h / (rungs + 1)) * (i + 1);
            return <path key={i} d={`M${-w / 2} ${y} L${w / 2} ${y}`} stroke={fill} strokeWidth={still ? 0.8 : 1.8} />;
          })}
        </g>
      );
    }
    case 'hurdle': {
      const w = r * 2.3;
      const t = Math.max(2, r * 0.26);
      return (
        <g>
          <rect x={-w / 2} y={-t / 2} width={w} height={t} rx={t / 2} fill={fill} stroke={NAVY} strokeOpacity={0.5} strokeWidth={still ? 0.6 : 1} />
          <rect x={-w / 2 - t * 0.2} y={-r * 0.38} width={t * 0.9} height={r * 0.76} rx={t * 0.3} fill={fill} />
          <rect x={w / 2 - t * 0.7} y={-r * 0.38} width={t * 0.9} height={r * 0.76} rx={t * 0.3} fill={fill} />
        </g>
      );
    }
    case 'ring':
      return <circle r={r * 0.72} fill="none" stroke={fill} strokeWidth={Math.max(2, r * 0.2)} />;
    case 'coach':
      // A navy disc with a white ring like Joukkue B, the person in white (match-style).
      return (
        <g>
          <circle r={r * 0.92} cy={r * 0.12} fill="rgba(0,0,0,0.3)" />
          <circle r={r * 0.92} fill={NAVY} stroke="#fff" strokeWidth={Math.max(still ? 0.8 : 1.6, r * 0.09)} />
          <circle cy={-r * 0.24} r={r * 0.24} fill="#fff" />
          <path d={`M${-r * 0.46} ${r * 0.5} Q0 ${-r * 0.12} ${r * 0.46} ${r * 0.5} Z`} fill="#fff" />
        </g>
      );
  }
}

/** A colour's relative lightness (0 dark .. 1 light) for `#rrggbb`; anything else reads as light. */
function lightness(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 1;
  const n = parseInt(m[1], 16);
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
}

/** The contrast edge round a disc of this colour (owner r16): navy round a light disc, white round a dark one. */
export const contrastEdge = (fill: string): string => (lightness(fill) > 0.55 ? NAVY : '#ffffff');

/** The contrast edge's width as a share of the disc radius (owner r16: 1.5x the r15 edge, 0.165 r). */
export const PLAYER_EDGE_R = 0.165;

/**
 * A player disc as the board draws it (also the tool buttons' icon), in the match view's style, with
 * no drop shadow and a clear contrast edge (owner r16, 2026-12-14): a light disc (Joukkue A's white, a
 * neutral's yellow bib) gets a navy edge, a dark disc (Joukkue B's navy) a white one, PLAYER_EDGE_R
 * wide. A goalkeeper is pink with its team's colour as a ring inside the contrast edge of that colour.
 */
export function PlayerShape({
  r,
  fill,
  gk,
  neutral = false,
  still = false,
}: {
  r: number;
  fill: string;
  gk?: boolean;
  /** A neutral / joker (the yellow bib by default). */
  neutral?: boolean;
  still?: boolean;
}) {
  const edgeW = Math.max(still ? 0.8 : 1.5, r * PLAYER_EDGE_R);
  const edge = contrastEdge(fill);
  if (gk) {
    // The keeper: pink, the contrast edge of its team's colour outside and the team colour as a ring inside it.
    const ringW = Math.max(still ? 0.8 : 1.6, r * 0.14);
    return (
      <>
        <circle r={r} fill={GK_COLOR} data-testid="player-disc" />
        <circle r={r - edgeW - ringW / 2} fill="none" stroke={fill} strokeWidth={ringW} data-testid="player-gk-ring" />
        <circle r={r - edgeW / 2} fill="none" stroke={edge} strokeWidth={edgeW} data-testid="player-edge" />
      </>
    );
  }
  return (
    <>
      <circle r={r} fill={fill} data-testid="player-disc" />
      <circle r={r - edgeW / 2} fill="none" stroke={edge} strokeWidth={edgeW} data-neutral={neutral ? 'true' : undefined} data-testid="player-edge" />
    </>
  );
}

/** The goal net pattern a board's goals fill with. */
export function NetPattern({ id }: { id: string }) {
  return (
    <pattern id={id} width={4} height={4} patternUnits="userSpaceOnUse">
      <rect width={4} height={4} fill="rgba(255,255,255,0.18)" />
      <path d="M0 0 L4 4 M4 0 L0 4" stroke="rgba(255,255,255,0.55)" strokeWidth={0.6} />
    </pattern>
  );
}

/** A small picture of a thing for a button (28 x 28). */
export function ObjectIcon({ type, color, id, px = 28 }: { type: DrillObjectType; color?: string; id: string; /** The picture's size on the screen. */ px?: number }) {
  const r = type === 'goal' || type === 'ladder' ? 5.4 : type === 'goal_small' || type === 'hurdle' ? 9 : type === 'rebounder' ? 8.6 : type === 'gate' ? 13 : type === 'bench' ? 9 : 12;
  return (
    <svg width={px} height={px} viewBox="-14 -14 28 28" aria-hidden="true">
      <defs>
        <NetPattern id={id} />
      </defs>
      <g transform={type === 'ladder' ? 'rotate(90)' : undefined}>
        <ObjectShape type={type} r={r} color={color} netId={id} span={type === 'gate' ? 17 : type === 'bench' ? 25 : undefined} />
      </g>
    </svg>
  );
}

/**
 * A round magnet (round 4, design A, owner 2026-12-11): the face the drawing
 * editor's magnet sheet and the Välineet list share, so a tool on the sheet and
 * a row of equipment look like the same piece. `on`: the amber ring of the tool
 * in use.
 */
export const MAGNET_FACE: React.CSSProperties = {
  background: 'radial-gradient(80% 80% at 35% 25%, #2e3b58, #18213a)',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.18), 0 6px 10px -4px rgba(0,0,0,0.7), 0 2px 0 #0b1222',
};
const MAGNET_ON: React.CSSProperties = {
  ...MAGNET_FACE,
  boxShadow: '0 0 0 3px #ffb224, 0 6px 14px -4px rgba(255,160,30,0.5)',
};

/**
 * The drawing editor's sheet in the match style (owner r6c 2026-12-11): a flat round button on the
 * match capsule's navy, the tool in use with the action ring.
 */
const MAGNET_FLAT: React.CSSProperties = { background: 'rgba(255,255,255,0.07)' };
const MAGNET_FLAT_ON: React.CSSProperties = { background: 'rgba(255,178,36,0.12)', boxShadow: '0 0 0 2px #ffb224' };

export function MagnetDisc({
  px,
  on = false,
  flat = false,
  children,
  testId = 'magnet-disc',
}: {
  px: number | string;
  on?: boolean;
  /** The match-style flat face (the drawing editor's sheet). */
  flat?: boolean;
  children: React.ReactNode;
  testId?: string;
}) {
  const face = flat ? (on ? MAGNET_FLAT_ON : MAGNET_FLAT) : on ? MAGNET_ON : MAGNET_FACE;
  return (
    <span
      className="flex flex-none items-center justify-center rounded-full text-ink"
      style={{ width: px, height: px, ...face }}
      data-flat={flat ? 'true' : undefined}
      data-on={on ? 'true' : undefined}
      aria-hidden="true"
      data-testid={testId}
    >
      {children}
    </span>
  );
}
