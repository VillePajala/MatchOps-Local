/**
 * Where the plan's change boxes go on the match field ("Plan on the field",
 * round 3): one box per position, hung on its disc in the position tag's
 * place, one line per change.
 *
 * The rules, in the order they give way:
 *  1. EVERY change of a position gets a line. Lines are dropped ("+n" on the
 *     last one shown) when the space down to the next disc runs out.
 *  2. A box is centred under its disc and moves sideways to clear the boxes
 *     and discs beside it.
 *  3. When a row is still too wide, names shrink (14 to 12 px), then the
 *     longest names are cut with an ellipsis.
 *  4. Only if that is not enough either does a box in the way drop lines.
 *
 * A disc at the very bottom (the keeper) has no room under it, so its box
 * stands beside it instead.
 *
 * Pure: CSS pixels in, CSS pixels out. Text widths come from the caller
 * (`measure`), so the canvas and the tests share one layout.
 *
 * @module planBoxLayout
 * @category Utils
 */

/** Box geometry and text sizes in CSS pixels; the painter reads the same ones. */
export const PLAN_BOX = {
  linePx: 17,
  padYPx: 2,
  padXPx: 7,
  /** Between the minute column and the name. */
  gapPx: 4,
  /** Between a name and "+n". */
  moreGapPx: 5,
  radiusPx: 9,
  /** How far the box reaches up over its disc's lower edge. */
  overlapPx: 8,
  nameMaxPx: 14,
  nameMinPx: 12,
} as const;

/** Clear space between two boxes side by side. */
const BOX_AIR = 3;
/** Clear space from the field's edges: sideways, and at the bottom. */
const EDGE_X = 3;
const EDGE_BOTTOM = 4;
/** Clear space to a disc on the pitch: beside the box, and under it. */
const DISC_AIR = 2;
const DISC_BELOW_AIR = 3;
/** Clear space to a bench disc. */
const RAIL_AIR = 4;
/** A disc this much further sideways than its own radius is still "under" the box. */
const BELOW_REACH = 50;
/** A name is never cut shorter than this, the ellipsis included. */
const MIN_NAME_CHARS = 3;
/** The height a finger wants. */
const TAP_PX = 44;

const ELLIPSIS = '…';

/** A disc as it is drawn. */
export interface PlanBoxDisc {
  x: number;
  y: number;
  r: number;
  /** Waiting on the bench rail. */
  onRail: boolean;
}

export interface PlanBoxLine {
  /** "12'" */
  minute: string;
  name: string;
}

export interface PlanBoxRequest {
  /** The caller's own index for the position. */
  index: number;
  /** The disc the box hangs on: the one in `discs`, or the empty spot itself. */
  disc: PlanBoxDisc;
  /** Every change of the position, earliest first. */
  lines: readonly PlanBoxLine[];
}

export interface PlanBoxMeasure {
  minute: (text: string) => number;
  name: (text: string, sizePx: number) => number;
  more: (text: string) => number;
}

export interface PlanBox {
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Height of the tap target from `y` down: up to 44 px where there is room. */
  tapH: number;
  /** Width of the right-aligned minute column. */
  minuteWidth: number;
  nameSizePx: number;
  /** The lines shown, names cut where they had to be. */
  lines: PlanBoxLine[];
  /** Changes behind "+n" on the last line; 0 = everything is shown. */
  hiddenCount: number;
}

interface Item {
  request: PlanBoxRequest;
  /** Lines there is room for down to the next disc. */
  room: number;
  /** Lines shown. */
  fit: number;
  /** Nothing of the box may go below this. */
  floor: number;
  beside: boolean;
  /** Where the box would like its left edge, given its width. */
  wantX: (w: number) => number;
  names: string[];
  size: number;
  minuteWidth: number;
  x: number;
  y: number;
  w: number;
  h: number;
  lo: number;
  hi: number;
}

const heightOf = (lines: number): number => lines * PLAN_BOX.linePx + PLAN_BOX.padYPx * 2;

const overlapsY = (a: Item, b: Item): boolean => a.y < b.y + b.h && b.y < a.y + a.h;

/** One character less, before the ellipsis; no dangling space or hyphen. */
function cutName(name: string): string {
  const chars = Array.from(name.endsWith(ELLIPSIS) ? name.slice(0, -1) : name).slice(0, -1);
  return chars.join('').replace(/[\s-]+$/, '') + ELLIPSIS;
}

/**
 * Lays out every box. See the module comment for the rules.
 *
 * @param requests one per position with changes
 * @param discs    every disc of our team as drawn (field and bench rail)
 * @param field    the field's size
 */
export function layoutPlanBoxes(
  requests: readonly PlanBoxRequest[],
  discs: readonly PlanBoxDisc[],
  field: { width: number; height: number },
  measure: PlanBoxMeasure,
): PlanBox[] {
  const items = requests
    .filter((r) => r.lines.length > 0)
    .map((request) => startItem(request, discs, field))
    .sort((a, b) => a.request.disc.x - b.request.disc.x || a.request.disc.y - b.request.disc.y);

  // Each round takes one line off one box that is still in the way. A box that
  // cannot be helped like that gets its lines back and is left as it is.
  const givenUp = new Set<Item>();
  for (;;) {
    items.forEach((item) => resetItem(item, discs, field, measure));
    const stuck = placeSideways(items, measure).filter((item) => !givenUp.has(item));
    if (stuck.length === 0) break;
    const tallest = stuck.reduce((a, b) => (b.fit > a.fit ? b : a));
    if (tallest.fit > 1) {
      tallest.fit -= 1;
      continue;
    }
    stuck.forEach((item) => {
      givenUp.add(item);
      item.fit = item.room;
    });
  }

  return items.map((item) => ({
    index: item.request.index,
    x: item.x,
    y: item.y,
    w: item.w,
    h: item.h,
    tapH: tapHeight(item, items),
    minuteWidth: item.minuteWidth,
    nameSizePx: item.size,
    lines: item.names.map((name, i) => ({ minute: item.request.lines[i].minute, name })),
    hiddenCount: item.request.lines.length - item.fit,
  }));
}

/** How many lines there is room for down to the next disc, and where the box hangs. */
function startItem(
  request: PlanBoxRequest,
  discs: readonly PlanBoxDisc[],
  field: { width: number; height: number },
): Item {
  const { disc } = request;
  const under = disc.y + disc.r - PLAN_BOX.overlapPx;
  const bottom = field.height - EDGE_BOTTOM;
  const beside = under + heightOf(1) > bottom;
  const floor = Math.min(
    bottom,
    ...discs
      .filter((o) => !o.onRail && o.y > disc.y + disc.r && Math.abs(o.x - disc.x) < o.r + BELOW_REACH)
      .map((o) => o.y - o.r - DISC_BELOW_AIR),
  );
  // Beside the disc the box grows upwards, as far as the disc itself reaches.
  const heightLeft = beside ? disc.r * 2 : floor - under;
  const linesLeft = Math.floor((heightLeft - PLAN_BOX.padYPx * 2) / PLAN_BOX.linePx);
  const room = Math.max(1, Math.min(request.lines.length, linesLeft));
  return {
    request,
    room,
    fit: room,
    floor,
    beside,
    wantX: beside ? () => disc.x + disc.r + DISC_AIR : (w) => disc.x - w / 2,
    names: [],
    size: PLAN_BOX.nameMaxPx,
    minuteWidth: 0,
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    lo: 0,
    hi: 0,
  };
}

/** Full names at full size again, and the sideways limits for the current height. */
function resetItem(
  item: Item,
  discs: readonly PlanBoxDisc[],
  field: { width: number; height: number },
  measure: PlanBoxMeasure,
): void {
  const { disc, lines } = item.request;
  item.h = heightOf(item.fit);
  item.y = item.beside
    ? Math.min(disc.y - item.h / 2, field.height - EDGE_BOTTOM - item.h)
    : disc.y + disc.r - PLAN_BOX.overlapPx;
  item.size = PLAN_BOX.nameMaxPx;
  item.names = lines.slice(0, item.fit).map((l) => l.name);
  item.minuteWidth = Math.max(...lines.slice(0, item.fit).map((l) => measure.minute(l.minute)));
  item.lo = item.beside ? disc.x + disc.r + DISC_AIR : EDGE_X;
  item.hi = field.width - EDGE_X;
  for (const o of discs) {
    if (o.x === disc.x && o.y === disc.y) continue;
    // How wide the disc is at the height the box passes it: a neighbour in the
    // same row only meets the box with its narrow bottom.
    const dy = Math.max(item.y - o.y, o.y - item.y - item.h, 0);
    const r = o.r + (o.onRail ? RAIL_AIR : DISC_AIR);
    if (dy >= r) continue;
    const reach = Math.sqrt(r * r - dy * dy);
    if (o.x > disc.x + (o.onRail ? 0 : o.r)) item.hi = Math.min(item.hi, o.x - reach);
    else if (o.x < disc.x - o.r) item.lo = Math.max(item.lo, o.x + reach);
  }
}

function widthOf(item: Item, measure: PlanBoxMeasure): number {
  const hidden = item.request.lines.length - item.fit;
  const names = item.names.map((name, i) => {
    const more = hidden > 0 && i === item.fit - 1 ? PLAN_BOX.moreGapPx + measure.more(`+${hidden}`) : 0;
    return measure.name(name, item.size) + more;
  });
  return PLAN_BOX.padXPx * 2 + item.minuteWidth + PLAN_BOX.gapPx + Math.max(...names);
}

/**
 * Moves the boxes (sorted left to right) clear of each other, making names
 * smaller and then shorter where a row is too wide. Returns the boxes that
 * could not be made to fit (with those pushing them); none = all is clear.
 */
function placeSideways(items: Item[], measure: PlanBoxMeasure): Item[] {
  const hopeless = new Set<Item>();
  const stuck = new Set<Item>();
  // Every round makes some name smaller or shorter, or gives one box up, so this ends.
  for (;;) {
    items.forEach((item) => {
      item.w = widthOf(item, measure);
      item.x = Math.max(item.lo, Math.min(item.wantX(item.w), item.hi - item.w));
    });
    for (let i = items.length - 2; i >= 0; i--) {
      for (let j = i + 1; j < items.length; j++) {
        if (overlapsY(items[i], items[j])) items[i].x = Math.min(items[i].x, items[j].x - BOX_AIR - items[i].w);
      }
    }
    items.forEach((item, j) => {
      item.x = Math.max(item.x, item.lo);
      for (let i = 0; i < j; i++) {
        if (overlapsY(items[i], item)) item.x = Math.max(item.x, items[i].x + items[i].w + BOX_AIR);
      }
    });
    const over = items.findIndex((item) => !hopeless.has(item) && item.x + item.w > item.hi + 0.01);
    if (over < 0) return [...stuck];

    const crowd = pushedBy(items, over);
    const shrinkable = crowd.filter((item) => item.size > PLAN_BOX.nameMinPx);
    if (shrinkable.length > 0) {
      shrinkable.reduce((a, b) => (b.w > a.w ? b : a)).size -= 0.5;
      continue;
    }
    const longest = crowd
      .flatMap((item) => item.names.map((name, line) => ({ item, line, name })))
      .filter(({ name }) => Array.from(name).length > MIN_NAME_CHARS)
      .map((n) => ({ ...n, width: measure.name(n.name, n.item.size) }))
      .sort((a, b) => b.width - a.width)[0];
    if (!longest) {
      hopeless.add(items[over]);
      crowd.forEach((item) => stuck.add(item));
      continue;
    }
    longest.item.names[longest.line] = cutName(longest.name);
  }
}

/** The box at `over` and every box that, directly or through others, pushes it right. */
function pushedBy(items: readonly Item[], over: number): Item[] {
  const crowd = [items[over]];
  for (let i = over - 1; i >= 0; i--) {
    const pushes = crowd.some(
      (c) => overlapsY(items[i], c) && c.x > c.lo + 0.01 && items[i].x + items[i].w + BOX_AIR >= c.x - 0.01,
    );
    if (pushes) crowd.push(items[i]);
  }
  return crowd;
}

/** The tap target: up to 44 px down, stopping at the next disc or box. */
function tapHeight(item: Item, items: readonly Item[]): number {
  const limit = items
    .filter((o) => o !== item && o.y >= item.y + item.h && o.x < item.x + item.w && item.x < o.x + o.w)
    .reduce((min, o) => Math.min(min, o.y), item.floor);
  return Math.max(item.h, Math.min(TAP_PX, limit - item.y));
}
