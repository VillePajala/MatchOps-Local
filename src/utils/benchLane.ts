/**
 * The match field's layout: the pitch, and beside it the bench lane (S1).
 *
 * matchPitch() is THE pitch rectangle. Everything on the match field - the
 * lines, discs, drawings and the plan's boxes, and every tap, drag and snap -
 * goes through it, so what is pressed is always what is painted. Stored
 * coordinates (relX/relY) are 0-1 of this rectangle, as they always were of
 * the field; only where the rectangle sits on the screen has changed.
 *
 * A player on the bench is STORED as before: on the sideline, usually in a sub
 * slot at relX 0.96 (generateSubSlots, freeBenchSpot). The lane only decides
 * where they are DRAWN: beside the pitch, in the order they come on. So an old
 * match, and an older version of the app, read the same data the same way.
 *
 * Pure: CSS pixels in, CSS pixels out. No canvas, no storage.
 *
 * @module benchLane
 * @category Utils
 */

import type { Player } from '@/types';
import type { SubSlot } from '@/utils/formations';
import type { PlanTurnStatus } from '@/utils/playtimePlanner/planLayer';
import { isSidelinePosition } from '@/utils/positionLabels';

/** Width of the lane right of the pitch. */
export const BENCH_LANE_PX = 56;
/** A pitch is never longer than this many times its width. */
const MAX_PITCH_RATIO = 1.75;
/** A real pitch is 105 x 68 m. */
const REAL_PITCH_RATIO = 105 / 68;

export const BENCH_DISC_RADIUS = 22;
/** From a disc's top to the bottom of the plate on its lower edge. */
export const BENCH_UNIT_PX = 50;
/** Between two discs' tops: roomy, then tighter, then the least that keeps them apart. */
const STEP_MAX = 60;
const STEP_TIGHT = 53;
const STEP_MIN = 51;
/** The stack starts this far below the halfway line. */
const BELOW_HALFWAY = 6;
/** Free space at both ends of the lane. */
const LANE_END = 5;

export interface PitchRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Where the pitch is on a W x H field area. With a lane it is that much
 * narrower; when the screen is taller than the pitch may be, the rest is split
 * evenly above and below it.
 */
export function matchPitch(W: number, H: number, hasLane: boolean): PitchRect {
  const w = Math.max(1, W - (hasLane ? BENCH_LANE_PX : 0));
  const h = Math.min(H, Math.round(w * MAX_PITCH_RATIO));
  return { x: 0, y: Math.round((H - h) / 2), w, h };
}

/**
 * How much deeper than the field's own setting the penalty areas are drawn, so
 * they keep a real pitch's proportions to the width whatever the pitch's shape.
 */
export function markingDepth(pitch: PitchRect): number {
  return Math.min(1.3, (REAL_PITCH_RATIO * pitch.w) / pitch.h);
}

/** On the bench: a disc of ours stored on the sideline. False for a damaged record. */
export function isOnBench(p: Player | null | undefined): p is Player {
  return !!p && Number.isFinite(p.relX) && Number.isFinite(p.relY) && isSidelinePosition(p.relX as number);
}

/** A bench player's next planned change. */
export interface BenchTurn {
  /** Whole minutes from kick-off. */
  minute: number;
  status: PlanTurnStatus;
}

/**
 * The bench from the top down: who comes on next first (`turns` is in that
 * order), then the ones with no change, as they are stored down the sideline.
 */
export function benchOrder(players: readonly Player[] | null | undefined, turns: ReadonlyMap<string, BenchTurn> | undefined): string[] {
  const rank = new Map([...(turns?.keys() ?? [])].map((id, i) => [id, i]));
  return (players ?? [])
    .filter(isOnBench)
    .sort((a, b) => {
      const byTurn = (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity);
      // Infinity - Infinity is NaN: neither has a change.
      return byTurn || (a.relY as number) - (b.relY as number);
    })
    .map((p) => p.id);
}

/**
 * The lane's places while a player is being moved: `held` as they were, so
 * nobody moves under the finger. Someone new takes a place that was left, or
 * comes last.
 */
export function heldPlaces(held: readonly string[], now: readonly string[]): string[] {
  const places = [...held];
  const left = places.flatMap((id, i) => (now.includes(id) ? [] : [i]));
  for (const id of now) {
    if (held.includes(id)) continue;
    const gap = left.shift();
    if (gap === undefined) places.push(id);
    else places[gap] = id;
  }
  return places;
}

/** How near its slot (relX, relY) a player must be stored to belong to it. */
const SLOT_REACH_X = 0.04;
const SLOT_REACH_Y = 0.07;

/**
 * The position of the sub slot each bench player is stored in: player id ->
 * label. Closest first, one player per slot.
 */
export function benchSlotLabels(
  players: readonly Player[] | null | undefined,
  slots: readonly SubSlot[] | undefined,
): Map<string, string> {
  const pairs = (players ?? []).filter(isOnBench).flatMap((p) =>
    (slots ?? []).flatMap((slot, i) => {
      const dx = Math.abs((p.relX as number) - slot.relX);
      const dy = Math.abs((p.relY as number) - slot.relY);
      return dx < SLOT_REACH_X && dy < SLOT_REACH_Y ? [{ id: p.id, i, label: slot.positionLabel, d: dx + dy }] : [];
    }),
  );
  const labels = new Map<string, string>();
  const taken = new Set<number>();
  for (const { id, i, label } of pairs.sort((a, b) => a.d - b.d)) {
    if (labels.has(id) || taken.has(i)) continue;
    labels.set(id, label);
    taken.add(i);
  }
  return labels;
}

export interface BenchStack {
  /** Each disc's top edge, before scrolling. */
  tops: number[];
  /** Top edge of the "To bench" place, when asked for. */
  placeTop: number | null;
  /** How far the lane scrolls; 0 = everything fits. */
  scrollMax: number;
}

/**
 * The discs down the lane: from the halfway line down, growing upwards when
 * they do not fit below it, and scrolling when they do not fit at all.
 *
 * The "To bench" place comes after the last disc. It never moves the discs:
 * where there is no room below, it goes above the first one instead, and only
 * in a full lane to the end of the scroll.
 */
export function layoutBench(count: number, H: number, pitch: PitchRect, withPlace: boolean): BenchStack {
  const top = LANE_END;
  const bottom = H - LANE_END;
  const start = pitch.y + pitch.h / 2 + BELOW_HALFWAY;
  const stepFor = (room: number) => (count > 1 ? (room - BENCH_UNIT_PX) / (count - 1) : STEP_MAX);
  let step = Math.min(STEP_MAX, stepFor(bottom - start));
  if (step < STEP_TIGHT) step = Math.max(STEP_MIN, Math.min(STEP_TIGHT, stepFor(bottom - top)));
  const full = count > 0 ? BENCH_UNIT_PX + step * (count - 1) : 0;
  const first = Math.max(top, Math.min(start, bottom - full));
  const tops = Array.from({ length: count }, (_, i) => first + i * step);

  let end = first + full;
  let placeTop: number | null = null;
  if (withPlace) {
    const after = first + count * step;
    const before = first - step;
    placeTop = after + BENCH_UNIT_PX <= bottom || before < top ? after : before;
    end = Math.max(end, placeTop + BENCH_UNIT_PX);
  }
  return { tops, placeTop, scrollMax: Math.max(0, end - bottom) };
}

/** A name as it is written on a bench disc. */
export interface BenchName {
  lines: string[];
  sizePx: number;
}

const NAME_MAX_WIDTH = BENCH_LANE_PX - 3;
const NAME_COMFORT_WIDTH = BENCH_DISC_RADIUS * 2 - 6;
const NAME_MIN_PX = 10.5;

/**
 * A name on a bench disc: like a field disc's, smaller (down to 11 px) when it
 * runs past the disc. A double name takes two lines, as does a full name that
 * is too wide for one. What still does not fit the lane is cut with an ellipsis.
 */
export function fitBenchName(name: string, measure: (text: string, sizePx: number) => number): BenchName {
  const widest = (lines: string[], size: number) => Math.max(...lines.map((l) => measure(l, size)));
  const split = (at: RegExp) => {
    const i = name.search(at);
    return i > 0 && i < name.length - 1 ? [name.slice(0, i + 1).trim(), name.slice(i + 1).trim()] : null;
  };
  let lines = split(/-/) ?? [name];
  if (lines.length === 1 && widest(lines, NAME_MIN_PX) > NAME_MAX_WIDTH) lines = split(/\s/) ?? lines;

  let sizePx = lines.every((l) => Array.from(l).length <= 5) ? 14 : 13;
  while (sizePx > 11 && widest(lines, sizePx) > NAME_COMFORT_WIDTH) sizePx -= 0.5;
  if (widest(lines, sizePx) > NAME_MAX_WIDTH) sizePx = NAME_MIN_PX;
  lines = lines.map((line) => {
    if (measure(line, sizePx) <= NAME_MAX_WIDTH) return line;
    const chars = Array.from(line);
    while (chars.length > 1 && measure(`${chars.join('')}…`, sizePx) > NAME_MAX_WIDTH) chars.pop();
    return `${chars.join('')}…`;
  });
  return { lines, sizePx };
}
