/**
 * Where the plan's change boxes go on the match field ("Plan on the field"):
 * one box per position, hung on its disc in the position tag's place, one line
 * per change ("35' Rasmus").
 *
 * The rules, in the order they give way:
 *  1. A box is ALWAYS centred on its disc, and never reaches the subs or
 *     another box. It gets as much width as its neighbours leave.
 *  2. EVERY change of a position gets a line. Lines are dropped ("+n" on the
 *     last one shown) when the space down to the next disc runs out.
 *  3. A line that is too wide gets smaller text (15 to 12.5 px), then its name
 *     is cut with an ellipsis. The other lines keep their size.
 *  4. Only if that is not enough either does a box in the way drop lines, a
 *     defender's for the keeper's included.
 *
 * A disc at the very bottom (the keeper) has no room under it: its box stands
 * on the disc's top edge, or beside the disc when another box is there.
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
  padXPx: 5,
  /** The least it shrinks to before any text does. */
  padXMinPx: 3,
  /** Between a line and "+n". */
  moreGapPx: 4,
  radiusPx: 8,
  /** How far the box reaches over its disc's edge. */
  overlapPx: 8,
  textMaxPx: 15,
  textMinPx: 12.5,
} as const;

/** Clear space between two boxes side by side. */
const BOX_AIR = 2;
/** Clear space from the field's edges: sideways, and at the bottom. */
const EDGE_X = 3;
const EDGE_BOTTOM = 4;
/** Clear space to a disc on the pitch: beside the box, and under it. */
const DISC_AIR = 1;
const DISC_BELOW_AIR = 1;
/** Half the height of the name on a disc, and a little air: never under a box. */
const NAME_CLEAR = 10;
/** Clear space to a bench disc. */
const RAIL_AIR = 4;
/** A disc this much further sideways than its own radius is still "under" the box. */
const BELOW_REACH = 50;
/** A name is never cut shorter than this, the ellipsis included. */
const MIN_NAME_CHARS = 3;
/** The height a finger wants. */
const TAP_PX = 44;

const ELLIPSIS = '\u2026';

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

export interface PlanBoxField {
  width: number;
  height: number;
  /** Nothing of a box goes further right than this: the subs' strip. Default: the edge. */
  right?: number;
}

export type PlanBoxMeasure = (text: string, sizePx: number) => number;

export interface PlanBoxText extends PlanBoxLine {
  sizePx: number;
}

export interface PlanBox {
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Height of the tap target from `y` down: up to 44 px where there is room. */
  tapH: number;
  /** The lines shown, names cut where they had to be. */
  lines: PlanBoxText[];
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
  y: number;
  w: number;
  h: number;
}

const heightOf = (lines: number): number => lines * PLAN_BOX.linePx + PLAN_BOX.padYPx * 2;
/** The keeper's disc: not even one line fits between it and the field's bottom edge. */
const hasNoRoomUnder = (disc: PlanBoxDisc, field: PlanBoxField): boolean =>
  disc.y + disc.r - PLAN_BOX.overlapPx + heightOf(1) > field.height - EDGE_BOTTOM;
const lineText = (line: PlanBoxLine): string => `${line.minute} ${line.name}`;
const moreText = (hidden: number): string => `+${hidden}`;

const overlapsY = (a: { y: number; h: number }, b: { y: number; h: number }): boolean =>
  a.y < b.y + b.h && b.y < a.y + a.h;

/** The name with `keep` characters before the ellipsis; no dangling space or hyphen. */
const cutName = (name: string, keep: number): string =>
  Array.from(name).slice(0, keep).join('').replace(/[\s-]+$/, '') + ELLIPSIS;

/** The fewest letters kept of a cut name; beside "+n" one will do. */
const lettersKept = (more: number): number => (more > 0 ? 1 : MIN_NAME_CHARS - 1);

/** How much "+n" takes from the last line. */
const moreWidth = (request: PlanBoxRequest, fit: number, line: number, sizePx: number, measure: PlanBoxMeasure) => {
  const hidden = request.lines.length - fit;
  return hidden > 0 && line === fit - 1 ? PLAN_BOX.moreGapPx + measure(moreText(hidden), sizePx) : 0;
};

/** The width at which every line fits as it is, at `sizePx`. */
function widthAt(request: PlanBoxRequest, fit: number, sizePx: number, padXPx: number, measure: PlanBoxMeasure): number {
  const lines = request.lines
    .slice(0, fit)
    .map((l, i) => measure(lineText(l), sizePx) + moreWidth(request, fit, i, sizePx, measure));
  return padXPx * 2 + Math.max(...lines);
}
const fullWidth = (request: PlanBoxRequest, fit: number, measure: PlanBoxMeasure): number =>
  widthAt(request, fit, PLAN_BOX.textMaxPx, PLAN_BOX.padXPx, measure);

/** The least a box can do with: the smallest text and the shortest names. */
function leastWidth(request: PlanBoxRequest, fit: number, measure: PlanBoxMeasure): number {
  const size = PLAN_BOX.textMinPx;
  const lines = request.lines.slice(0, fit).map((l, i) => {
    const more = moreWidth(request, fit, i, size, measure);
    const cut = { ...l, name: cutName(l.name, lettersKept(more)) };
    return Math.min(measure(lineText(l), size), measure(lineText(cut), size)) + more;
  });
  return PLAN_BOX.padXMinPx * 2 + Math.max(...lines);
}

/** One line in a box `w` wide: smaller text, then a shorter name. */
function fitLine(
  request: PlanBoxRequest, fit: number, index: number, w: number, measure: PlanBoxMeasure,
): PlanBoxText {
  const line = request.lines[index];
  const room = w - PLAN_BOX.padXMinPx * 2 + 0.01;
  const wide = (name: string, size: number) =>
    measure(lineText({ ...line, name }), size) + moreWidth(request, fit, index, size, measure) > room;
  let sizePx: number = PLAN_BOX.textMaxPx;
  while (sizePx > PLAN_BOX.textMinPx && wide(line.name, sizePx)) sizePx -= 0.5;
  let name = line.name;
  const least = lettersKept(moreWidth(request, fit, index, sizePx, measure));
  for (let keep = Array.from(name).length - 1; keep >= least && wide(name, sizePx); keep--) {
    name = cutName(line.name, keep);
  }
  return { minute: line.minute, name, sizePx };
}

/**
 * How far a box at this height may reach to either side of `x` before it
 * meets another disc, the field's edge or the subs.
 */
function reachAt(
  x: number, box: { y: number; h: number }, own: PlanBoxDisc, discs: readonly PlanBoxDisc[], field: PlanBoxField,
): { left: number; right: number } {
  let lo = EDGE_X;
  let hi = field.right ?? field.width - EDGE_X;
  for (const o of discs) {
    if (o.x === own.x && o.y === own.y) continue;
    // How wide the disc is at the height the box passes it: a neighbour in the
    // same row only meets the box with its narrow bottom.
    const dy = Math.max(box.y - o.y, o.y - box.y - box.h, 0);
    const r = o.r + (o.onRail ? RAIL_AIR : DISC_AIR);
    if (dy >= r) continue;
    const reach = Math.sqrt(r * r - dy * dy);
    // The next disc down, straight under the box, which only touches its upper
    // edge: no width clears it, so it takes none from the change's name. Over the
    // keeper it stays as wide as the disc: the keeper's own box stands beside it.
    if (Math.abs(o.x - x) < reach && o.y - box.y - box.h >= NAME_CLEAR) {
      if (hasNoRoomUnder(o, field)) {
        lo = Math.max(lo, o.x - o.r);
        hi = Math.min(hi, o.x + o.r);
      }
      continue;
    }
    if (o.x > x) hi = Math.min(hi, o.x - reach);
    else lo = Math.max(lo, o.x + reach);
  }
  return { left: x - lo, right: hi - x };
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
  field: PlanBoxField,
  measure: PlanBoxMeasure,
): PlanBox[] {
  const wanted = requests.filter((r) => r.lines.length > 0);
  const atBottom = (r: PlanBoxRequest) => hasNoRoomUnder(r.disc, field);
  const items = wanted.filter((r) => !atBottom(r)).map((r) => startItem(r, discs, field));
  const bottom = wanted.filter(atBottom);
  let sideLines = Infinity;
  for (;;) {
    const boxes = layoutItems(items, discs, field, measure);
    const last = bottom.map((r) => bottomBox(r, boxes, discs, field, measure, sideLines));
    // The lowest boxes give up lines for the keeper's when that has no place,
    // and then the keeper's own does.
    const inWay = items.filter(
      (item, i) =>
        last.some((b) => overlapsY(b, boxes[i]) && b.x < boxes[i].x + boxes[i].w && boxes[i].x < b.x + b.w),
    );
    const tall = inWay.filter((item) => item.room > 1);
    if (inWay.length === 0 || (tall.length === 0 && sideLines === 1)) return [...boxes, ...last];
    tall.forEach((item) => { item.room -= 1; });
    if (tall.length === 0) sideLines = 1;
  }
}

/** The boxes that hang under their disc. */
function layoutItems(
  items: Item[], discs: readonly PlanBoxDisc[], field: PlanBoxField, measure: PlanBoxMeasure,
): PlanBox[] {
  items.forEach((item) => { item.fit = item.room; });
  // Each round takes one line off one box that is still in the way. A box that
  // cannot be helped like that gets its lines back and is left as it is.
  const givenUp = new Set<Item>();
  for (;;) {
    shareWidth(items, discs, field, measure);
    const stuck = items.filter(
      (item) => !givenUp.has(item) && item.w < leastWidth(item.request, item.fit, measure) - 0.01,
    );
    if (stuck.length === 0) break;
    const crowd = items.filter(
      (item) =>
        !givenUp.has(item) &&
        stuck.some((s) => s === item || (overlapsY(s, item) && Math.abs(s.request.disc.x - item.request.disc.x) < TAP_PX * 3)),
    );
    const tallest = crowd.reduce((a, b) => (b.fit > a.fit ? b : a));
    if (tallest.fit > 1) {
      tallest.fit -= 1;
      continue;
    }
    crowd.forEach((item) => {
      givenUp.add(item);
      item.fit = item.room;
    });
  }

  return items.map((item): PlanBox => {
    const { request, fit, y, h } = item;
    const w = Math.max(item.w, leastWidth(request, fit, measure));
    return {
      index: request.index,
      x: request.disc.x - w / 2,
      y,
      w,
      h,
      tapH: tapHeight(item, w, items),
      lines: Array.from({ length: fit }, (_, i) => fitLine(request, fit, i, w, measure)),
      hiddenCount: request.lines.length - fit,
    };
  });
}

/** How many lines there is room for down to the next disc. */
function startItem(request: PlanBoxRequest, discs: readonly PlanBoxDisc[], field: PlanBoxField): Item {
  const { disc } = request;
  const y = disc.y + disc.r - PLAN_BOX.overlapPx;
  const floor = Math.min(
    field.height - EDGE_BOTTOM,
    ...discs
      .filter((o) => !o.onRail && o.y > disc.y + disc.r && Math.abs(o.x - disc.x) < o.r + BELOW_REACH)
      .map((o) => o.y - o.r - DISC_BELOW_AIR),
  );
  const linesLeft = Math.floor((floor - y - PLAN_BOX.padYPx * 2) / PLAN_BOX.linePx);
  const room = Math.max(1, Math.min(request.lines.length, linesLeft));
  return { request, room, fit: room, floor, y, w: 0, h: 0 };
}

/**
 * Each box as wide as it wants, or as its neighbours leave: of two boxes side
 * by side the narrower one keeps its width and the other takes the rest.
 */
function shareWidth(
  items: Item[], discs: readonly PlanBoxDisc[], field: PlanBoxField, measure: PlanBoxMeasure,
): void {
  items.forEach((item) => {
    const { disc } = item.request;
    item.h = heightOf(item.fit);
    const { left, right } = reachAt(disc.x, item, disc, discs, field);
    item.w = Math.max(0, Math.min(fullWidth(item.request, item.fit, measure), 2 * left, 2 * right));
  });
  // A width only ever shrinks, so this settles; a row is five long at most.
  for (let round = 0; round < 8; round++) {
    items.forEach((a, i) =>
      items.slice(i + 1).forEach((b) => {
        if (!overlapsY(a, b)) return;
        const room = 2 * (Math.abs(a.request.disc.x - b.request.disc.x) - BOX_AIR);
        if (a.w + b.w <= room) return;
        const [narrow, wide] = a.w <= b.w ? [a, b] : [b, a];
        narrow.w = Math.max(0, Math.min(narrow.w, room / 2));
        wide.w = Math.max(0, room - narrow.w);
      }),
    );
  }
}

/** The keeper's box: on the disc's top edge, or beside it when that is taken. */
function bottomBox(
  request: PlanBoxRequest,
  boxes: readonly PlanBox[],
  discs: readonly PlanBoxDisc[],
  field: PlanBoxField,
  measure: PlanBoxMeasure,
  /** The most lines beside the disc. */
  sideLines: number,
): PlanBox {
  const { disc, lines, index } = request;
  const all = lines.length;
  const finish = (x: number, y: number, w: number, fit: number, tapH: number): PlanBox => ({
    index, x, y, w, h: heightOf(fit), tapH,
    lines: Array.from({ length: fit }, (_, i) => fitLine(request, fit, i, w, measure)),
    hiddenCount: all - fit,
  });

  const h = heightOf(all);
  const y = disc.y - disc.r + PLAN_BOX.overlapPx - h;
  const reach = reachAt(disc.x, { y, h }, disc, discs, field);
  const w = Math.min(fullWidth(request, all, measure), 2 * reach.left, 2 * reach.right);
  const x = disc.x - w / 2;
  const free = boxes.every((b) => !overlapsY({ y: y - BOX_AIR, h: h + BOX_AIR }, b) || b.x > x + w + BOX_AIR || b.x + b.w < x - BOX_AIR);
  if (free && w >= widthAt(request, all, PLAN_BOX.textMinPx, PLAN_BOX.padXMinPx, measure)) return finish(x, y, w, all, h);

  // Beside: as many lines as the disc is high.
  const fit = Math.max(1, Math.min(all, sideLines, Math.floor((disc.r * 2 - PLAN_BOX.padYPx * 2) / PLAN_BOX.linePx)));
  const sideH = heightOf(fit);
  const side = { y: Math.min(disc.y - sideH / 2, field.height - EDGE_BOTTOM - sideH), h: sideH };
  const left = disc.x + disc.r + DISC_AIR;
  const limit = boxes
    .filter((b) => overlapsY(side, b) && b.x + b.w > left)
    .reduce((min, b) => Math.min(min, b.x - BOX_AIR), left + reachAt(left, side, disc, discs, field).right);
  const sideW = Math.max(leastWidth(request, fit, measure), Math.min(fullWidth(request, fit, measure), limit - left));
  return finish(left, side.y, sideW, fit, sideH);
}

/** The tap target: up to 44 px down, stopping at the next disc or box. */
function tapHeight(item: Item, w: number, items: readonly Item[]): number {
  const limit = items
    .filter(
      (o) =>
        o !== item && o.y >= item.y + item.h && Math.abs(o.request.disc.x - item.request.disc.x) < (o.w + w) / 2,
    )
    .reduce((min, o) => Math.min(min, o.y), item.floor);
  return Math.max(item.h, Math.min(TAP_PX, limit - item.y));
}
