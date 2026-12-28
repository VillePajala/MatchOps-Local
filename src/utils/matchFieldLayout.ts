/**
 * Where things are DRAWN sideways on the match field: the subs down the right
 * touchline (the rail) and, clear of them, the players on the pitch.
 *
 * Stored coordinates (relX/relY, 0-1 of the field) never change here. A sub is
 * stored at relX 0.96 by their slot's row, but drawn in an evenly spaced
 * column; and while anyone is on the bench the players are drawn a little
 * closer to the centre line, so that nobody and nothing of the plan reaches
 * the subs. Drawing, taps, drags, snaps and the image all go through this
 * module, so what is pressed is always what is painted.
 *
 * Pure: pixels in, pixels out. `scale` is output pixels per CSS pixel (1 on
 * screen, 2 for the image).
 *
 * @module matchFieldLayout
 * @category Utils
 */

import type { Player, Point } from '@/types';
import type { SubSlot } from '@/utils/formations';
import { isSidelinePosition } from '@/utils/positionLabels';

/** Relative tolerance for "a player stands in this place". */
export const SUB_SLOT_OCCUPATION_THRESHOLD = 0.04;

/** Radius of a rail slot and of the disc waiting in it: a 40px circle. */
export const SUB_RAIL_RADIUS = 20;
/** Free space between a rail slot's edge and the right touchline. */
const SUB_RAIL_TOUCHLINE_GAP = 6;
/** The touchline's inset from the canvas edge (fieldDrawing LINE_MARGIN). */
const FIELD_LINE_MARGIN = 5;
/** A rail disc's centre, from the right edge. */
const SUB_RAIL_CENTER = FIELD_LINE_MARGIN + SUB_RAIL_TOUCHLINE_GAP + SUB_RAIL_RADIUS;
/**
 * Highest first-slot centre when there is room: well below the field tools
 * (12-52px), which sit over the same right-hand strip (FieldContainer).
 */
const SUB_RAIL_TOP = 120;
/** When the column needs the room it may start higher - but stays below the tool row. */
const SUB_RAIL_TOP_MIN = 76;
/** Widest spacing between slot centres; fewer slots sit as a centred group. */
const SUB_RAIL_MAX_STEP = 68;
/** Narrowest spacing: a 44px tap target each, so they never overlap. */
const SUB_RAIL_MIN_STEP = 44;
/** How far (relY) from a slot a sub parked by hand still belongs to it. */
const SUB_RAIL_CAPTURE = 0.07;

/** The subs' own strip, from the right edge: the discs with their rings and a little air. */
export const SUB_ZONE_PX = 55;

/** Where a rail slot is drawn. */
export interface RailSpot {
  x: number;
  y: number;
  r: number;
}

/**
 * Where each sub slot is drawn: one entry per slot, in the same order as
 * `slots`. W and H are the canvas size in output pixels.
 */
export function computeSubRail(slots: readonly SubSlot[] | undefined, W: number, H: number, scale = 1): RailSpot[] {
  const n = slots?.length ?? 0;
  if (!slots || n === 0 || !(W > 0) || !(H > 0) || !(scale > 0)) return [];
  const cssH = H / scale;
  const x = W / scale - SUB_RAIL_CENTER;
  const bottom = cssH - SUB_RAIL_CENTER;

  // Fixed order: top to bottom as stored (generateSubSlots stacks a row's
  // slots left to right, so LB comes before RB); ties keep their order.
  const order = slots.map((_, i) => i).sort((a, b) => slots[a].relY - slots[b].relY || a - b);

  let top = Math.min(SUB_RAIL_TOP, bottom);
  let step = n > 1 ? Math.min(SUB_RAIL_MAX_STEP, (bottom - top) / (n - 1)) : 0;
  if (n > 1 && step < SUB_RAIL_MIN_STEP) {
    // Not enough room below the preferred top: start higher (never above
    // the tool row) and space evenly over what there is.
    top = Math.min(Math.max(SUB_RAIL_TOP_MIN, bottom - SUB_RAIL_MIN_STEP * (n - 1)), bottom);
    step = Math.max(0, (bottom - top) / (n - 1));
  }
  // A column shorter than the band sits in its middle.
  const start = top + Math.max(0, bottom - top - step * (n - 1)) / 2;

  const spots: RailSpot[] = new Array(n);
  order.forEach((slotIndex, k) => {
    spots[slotIndex] = { x: x * scale, y: (start + k * step) * scale, r: SUB_RAIL_RADIUS * scale };
  });
  return spots;
}

/** Where a sub with no slot left is drawn: in the column, at their own height. */
export function railOverflowSpot(relY: number, W: number, H: number, scale = 1): RailSpot {
  return { x: W - SUB_RAIL_CENTER * scale, y: relY * H, r: SUB_RAIL_RADIUS * scale };
}

/** The slot a stored sideline position is in (index into `slots`), or -1. */
export function subRailIndexFor(relX: number, relY: number, slots: readonly SubSlot[] | undefined): number {
  if (!slots || !isSidelinePosition(relX)) return -1;
  let best = -1;
  let bestD = Infinity;
  slots.forEach((slot, i) => {
    const dx = Math.abs(relX - slot.relX);
    const dy = Math.abs(relY - slot.relY);
    if (dx < SUB_SLOT_OCCUPATION_THRESHOLD && dy < SUB_SLOT_OCCUPATION_THRESHOLD && dx + dy < bestD) {
      best = i;
      bestD = dx + dy;
    }
  });
  return best;
}

/** On the bench: a disc of ours stored on the sideline. False for a damaged record. */
export function isOnBench(p: Player | null | undefined): p is Player {
  return !!p && Number.isFinite(p.relX) && Number.isFinite(p.relY) && isSidelinePosition(p.relX as number);
}

export interface RailPlace {
  /** The slot the disc is drawn in. */
  index: number;
  /** The slot whose position it is for: another one when two wait for the same. */
  own: number;
}

/**
 * Which sub is drawn in which rail slot. Closest first, one disc per slot; a
 * sub whose slot is taken (a second one for the same position) goes to the
 * nearest free one. Only with more subs than slots is someone left out.
 */
export function assignRailSlots(
  players: readonly Player[],
  slots: readonly SubSlot[] | undefined,
): Map<string, RailPlace> {
  const places = new Map<string, RailPlace>();
  if (!slots || slots.length === 0) return places;
  const bench = players.filter(isOnBench);
  const pairs = bench
    .flatMap((p) =>
      slots.map((slot, i) => ({
        id: p.id,
        i,
        dx: Math.abs((p.relX as number) - slot.relX),
        dy: Math.abs((p.relY as number) - slot.relY),
      })),
    )
    .sort((a, b) => a.dx + a.dy - (b.dx + b.dy));
  const near = pairs.filter((p) => p.dx <= SUB_SLOT_OCCUPATION_THRESHOLD + 1e-9 && p.dy < SUB_RAIL_CAPTURE);
  const taken = new Set<number>();
  for (const round of [near, pairs]) {
    for (const { id, i } of round) {
      if (places.has(id) || taken.has(i)) continue;
      places.set(id, { index: i, own: near.find((n) => n.id === id)?.i ?? i });
      taken.add(i);
    }
  }
  return places;
}

// ---------------------------------------------------------------------------
// The players, clear of the subs.
// ---------------------------------------------------------------------------

/** The formation as far as its width goes. */
export interface FormationWidth {
  /** The outermost player's distance from the centre line, 0-0.5. */
  half: number;
  /** How many stand side by side in the widest row. */
  widest: number;
}

/** Players this close in relY stand in one row. */
const ROW_TOLERANCE = 0.04;
/** Without a formation to read: as wide as the presets are. */
const DEFAULT_WIDTH: FormationWidth = { half: 0.32, widest: 3 };

export function formationWidth(points: readonly Point[] | undefined): FormationWidth {
  const field = (points ?? []).filter((p) => p.relY <= 0.9 && !isSidelinePosition(p.relX));
  if (field.length === 0) return DEFAULT_WIDTH;
  return {
    half: Math.max(...field.map((p) => Math.abs(p.relX - 0.5))),
    widest: Math.max(...field.map((p) => field.filter((q) => Math.abs(q.relY - p.relY) < ROW_TOLERANCE).length)),
  };
}

/**
 * How near the right edge the outermost player of the formation is drawn (px,
 * the disc's centre): 248, 264, 272 and 280 on a 360 px phone. The more there
 * are side by side, the more they need the width themselves.
 */
const outerGap = (widest: number): number => (widest <= 2 ? 112 : widest === 3 ? 96 : widest === 4 ? 88 : 80);
/** No disc on the pitch is drawn nearer the right edge than this: it touches no sub. */
const PITCH_END_GAP = 80;
/** The last stored relX that is on the pitch (isSidelinePosition starts right after). */
const PITCH_END = 0.955;
/** What a finger between the pitch and the subs means: the pitch's right edge. */
const PITCH_DROP_END = 0.95;
const BENCH_START = 0.956;

/** Stored relX to drawn x and back. */
export interface FieldX {
  /** Somebody is on the bench, so the players keep clear of the subs' strip. */
  narrowed: boolean;
  /** Where a stored place on the pitch is drawn. */
  toX: (relX: number) => number;
  /** What a point on the canvas is stored as; in the subs' strip, a bench place. */
  toRel: (x: number) => number;
  /** Where a disc under the finger is drawn: toRel's inverse, the strip included. */
  dragX: (relX: number) => number;
}

/**
 * The players' x on a W wide field. With nobody on the bench it is simply
 * relX * W. Otherwise three straight pieces: the formation itself, evenly
 * tighter about the centre line; from there out to either touchline, what is
 * left - so every place can be reached, and everything stays in order.
 */
export function fieldX(W: number, hasBench: boolean, formation: FormationWidth, scale = 1): FieldX {
  if (!hasBench || !(W > 0)) {
    const toX = (relX: number) => relX * W;
    return { narrowed: false, toX, toRel: (x) => x / W, dragX: toX };
  }
  const outer = Math.min(PITCH_END, 0.5 + formation.half);
  const end = Math.max(W / 2, W - PITCH_END_GAP * scale);
  const outerX = Math.max(W / 2, Math.min(outer * W, W - outerGap(formation.widest) * scale));
  // Stored and drawn corners, left to right.
  const knots: Array<[rel: number, x: number]> = [
    [0, 0],
    [1 - outer, W - outerX],
    [outer, outerX],
    [PITCH_END, end],
  ];
  const along = (v: number, from: 0 | 1, to: 0 | 1): number => {
    if (v <= 0) return 0;
    for (let i = 1; i < knots.length; i++) {
      const [a, b] = [knots[i - 1], knots[i]];
      if (v <= b[from] && b[from] > a[from]) return a[to] + ((v - a[from]) / (b[from] - a[from])) * (b[to] - a[to]);
    }
    return knots[knots.length - 1][to];
  };
  const toX = (relX: number) => (Number.isFinite(relX) ? along(relX, 0, 1) : relX);
  const strip = W - SUB_ZONE_PX * scale;
  return {
    narrowed: true,
    toX,
    toRel: (x) =>
      x >= strip
        ? Math.min(1, BENCH_START + ((x - strip) / (W - strip)) * (1 - BENCH_START))
        : Math.min(PITCH_DROP_END, along(x, 1, 0)),
    dragX: (relX) =>
      isSidelinePosition(relX)
        ? strip + (Math.max(0, relX - BENCH_START) / (1 - BENCH_START)) * (W - strip)
        : toX(relX),
  };
}

// ---------------------------------------------------------------------------
// A name on a sub's disc.
// ---------------------------------------------------------------------------

export interface SubName {
  lines: string[];
  sizePx: number;
}

/** What fits across the disc where the name stands. */
const SUB_NAME_WIDTH = 37;
const SUB_NAME_MAX = 14;
const SUB_NAME_MIN = 10;

/**
 * A name inside a sub's disc: 14 px when it fits, down to 10. A double name
 * takes two lines when it is too wide for one; what still does not fit is cut
 * with an ellipsis.
 */
export function fitSubName(name: string, measure: (text: string, sizePx: number) => number): SubName {
  const fits = (lines: string[], size: number) => lines.every((l) => measure(l, size) <= SUB_NAME_WIDTH);
  const shrink = (lines: string[], from: number): SubName | null => {
    for (let size = from; size >= SUB_NAME_MIN; size -= 0.5) if (fits(lines, size)) return { lines, sizePx: size };
    return null;
  };
  const one = shrink([name], SUB_NAME_MAX);
  const at = name.search(/[-\s]/);
  const split = at > 0 && at < name.length - 1 ? [name.slice(0, at + 1).trim(), name.slice(at + 1).trim()] : null;
  if (one && (one.sizePx >= 11 || !split)) return one;
  const two = split && shrink(split, 12);
  if (two) return two;
  const cut = (line: string) => {
    if (fits([line], SUB_NAME_MIN)) return line;
    const chars = Array.from(line);
    while (chars.length > 1 && !fits([`${chars.join('')}…`], SUB_NAME_MIN)) chars.pop();
    return `${chars.join('')}…`;
  };
  return { lines: (split ?? [name]).map(cut), sizePx: SUB_NAME_MIN };
}
