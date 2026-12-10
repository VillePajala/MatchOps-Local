/**
 * Draw a shared practice (shareModel.ts) on canvases (#8). One set of
 * building blocks makes both outputs, so they look alike:
 *
 * - PDF (A4 landscape, 200 dpi): page 1 is a quick reference - the practice's
 *   header, then every harjoite as a big picture with only its number, time,
 *   name and minutes (a grid sized to fit the page; with many harjoitteet it
 *   goes on to page 2). Then the details: each harjoite whole (picture,
 *   instructions, points, Helpota / Vaikeuta) in two columns. A harjoite is
 *   never split across columns or pages; one too tall for a column is drawn
 *   smaller (text, then picture) and, only if it still does not fit, its
 *   longest texts end with "…".
 * - Phone images (1080 px wide): image 1 is the overview (header, timeline,
 *   the same picture tiles), then ONE image per harjoite, as tall as its
 *   content (never cut at a fixed height).
 *
 * A phased drill (#33) is shown by its key frame (the frame with the most
 * arrows) with a "Vaihe 2/3" badge; in the details its frames follow as a
 * small numbered strip. Light background and dark ink: readable in sunlight
 * and on paper. No club logos or branding (#8): MatchOps only.
 */

import { diagramAspect, diagramAtFrame, frameCount } from './diagram';
import type { DrillDiagram } from './types';
import { hasDrillContent, shareItems, type ShareItem, type ShareModel, type ShareTable } from './shareModel';

export type ShareFormat = 'print' | 'phone';

interface Spec {
  w: number;
  /** print: the page height; phone: the tallest image. */
  h: number;
  margin: number;
  /** Detail columns and the gap between them. */
  cols: number;
  gap: number;
  /** Body text size (px). */
  base: number;
  /** A detail picture's largest height (px). */
  diagramMaxH: number;
  /** The small frame strip's largest height (px). */
  stripMaxH: number;
  /** Quick reference: a tile's picture is at least this big (geometric mean of its sides), else the tiles go on to the next page. */
  tileMin: number;
  /** The pixel width the big pictures are drawn at. */
  diagramPx: number;
}

export const SHARE_SPECS: Record<ShareFormat, Spec> = {
  // A4 landscape at 200 dpi: 297 x 210 mm. Body text 30 px = 10.8 pt printed.
  print: { w: 2339, h: 1654, margin: 90, cols: 2, gap: 80, base: 30, diagramMaxH: 800, stripMaxH: 230, tileMin: 380, diagramPx: 1100 },
  // A phone screen's width; an image is as tall as its content, at most 3200 px (about 1:3).
  phone: { w: 1080, h: 3200, margin: 56, cols: 1, gap: 0, base: 40, diagramMaxH: 1150, stripMaxH: 300, tileMin: 0, diagramPx: 968 },
};

/** The small frame pictures are drawn at this width. */
const STRIP_PX = 360;

const INK = '#0f172a';
const INK_2 = '#334155';
const INK_3 = '#64748b';
const RULE = '#cbd5e1';
const ACCENT = '#b45309';
const BAND = '#0f172a';
const BAND_ACCENT = '#ffb224';
const ZEBRA = '#f1f5f9';
const ELLIPSIS = '…';

export interface DiagramImage {
  image: CanvasImageSource;
  /** The picture's aspect (width / height). */
  aspect: number;
}

export interface RenderOptions {
  /** A diagram drawn ready at about `pixelWidth` (sharePractice renders them with the board). */
  diagramImage: (diagram: DrillDiagram, pixelWidth: number) => DiagramImage | null;
  /** Font families (resolved next/font names); fall back to the system's. */
  fonts?: { body?: string; display?: string };
  /** "Sivu {{n}} / {{total}}" */
  pageLabel: (n: number, total: number) => string;
  /** "Vaihe {{n}}/{{total}}": the key frame's badge on a phased drill. */
  phaseLabel: (n: number, total: number) => string;
}

type Ctx = CanvasRenderingContext2D;

/** An unbreakable piece of a page: its height and how to draw it at (x, y), `w` wide. */
export interface Block {
  h: number;
  draw: (ctx: Ctx, x: number, y: number, w: number) => void;
}

const font = (weight: number, size: number, family: string) => `${weight} ${Math.round(size)}px ${family}`;

// --- Pure layout helpers (unit-tested) ---------------------------------------------------

/** Break text into lines that fit `width` (words; a word longer than the line is cut by characters). */
export function wrapText(ctx: Ctx, text: string, width: number): string[] {
  const out: string[] = [];
  for (const raw of text.split('\n')) {
    const words = raw.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      out.push('');
      continue;
    }
    let line = '';
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width <= width) {
        line = next;
        continue;
      }
      if (line) out.push(line);
      if (ctx.measureText(word).width <= width) {
        line = word;
        continue;
      }
      // A very long word: cut it.
      let part = '';
      for (const ch of word) {
        if (ctx.measureText(part + ch).width > width && part) {
          out.push(part);
          part = '';
        }
        part += ch;
      }
      line = part;
    }
    out.push(line);
  }
  return out;
}

/** A line shortened (whole words where it can) so that it ends with "…" and fits `width`. */
function ellipsize(ctx: Ctx, line: string, width: number): string {
  let s = line.replace(/[\s,.;:–-]+$/, '');
  while (s && ctx.measureText(s + ELLIPSIS).width > width) {
    const cut = s.lastIndexOf(' ');
    s = (cut > 0 ? s.slice(0, cut) : s.slice(0, -1)).replace(/[\s,.;:–-]+$/, '');
  }
  return s + ELLIPSIS;
}

/**
 * Texts cut to `maxLines` wrapped lines in all: the text that crosses the
 * limit ends with "…" and the ones after it are left out.
 */
export function clampTexts(ctx: Ctx, texts: readonly string[], width: number, maxLines: number): string[] {
  const out: string[] = [];
  let left = Math.max(1, maxLines);
  for (const text of texts) {
    if (left <= 0) break;
    const lines = wrapText(ctx, text, width);
    if (lines.length <= left) {
      out.push(text);
      left -= lines.length;
      continue;
    }
    const kept = lines.slice(0, left);
    kept[kept.length - 1] = ellipsize(ctx, kept[kept.length - 1], width);
    out.push(kept.join(' '));
    left = 0;
  }
  return out;
}

/**
 * A phased drill's frames side by side (#33): each picture's size and left
 * edge in a row `width` wide, a gap between them for the "→". Every picture
 * is the same size; the row is no taller than `maxH`.
 */
export function framesRowLayout(n: number, width: number, aspect: number, maxW: number, maxH: number, gap: number): { w: number; h: number; lefts: number[] } {
  const rowW = Math.min(width, maxW);
  let w = (rowW - gap * (n - 1)) / n;
  let h = w / aspect;
  if (h > maxH) {
    h = maxH;
    w = h * aspect;
  }
  const used = w * n + gap * (n - 1);
  const start = (width - used) / 2;
  return { w, h, lefts: Array.from({ length: n }, (_, i) => start + i * (w + gap)) };
}

/** The frame that shows a phased drill best on its own: the one with the most arrows (the first on a tie). */
export function keyFrameIndex(diagram: DrillDiagram): number {
  const n = frameCount(diagram);
  let best = 0;
  let most = -1;
  for (let k = 0; k < n; k++) {
    const arrows = (k === 0 ? diagram.arrows : diagram.phases?.[k - 1]?.arrows ?? []).length;
    if (arrows > most) {
      most = arrows;
      best = k;
    }
  }
  return best;
}

/** A picture of this aspect fitted into a box. */
const fit = (aspect: number, boxW: number, boxH: number) => {
  const w = Math.min(boxW, boxH * aspect);
  return { w, h: w / aspect };
};

export interface TileGrid {
  cols: number;
  rows: number;
  cellW: number;
  /** The picture box's height under the caption. */
  boxH: number;
  /** The smallest picture's size (geometric mean of its sides): the grid with the biggest wins. */
  size: number;
}

/**
 * The quick reference's grid: the number of columns that makes the smallest
 * picture biggest in a `width` x `height` area (each tile = a caption row of
 * `captionH`, then the picture). Pure: unit-tested.
 */
export function chooseTileGrid(aspects: readonly number[], width: number, height: number, captionH: number, gap: number): TileGrid {
  const n = Math.max(1, aspects.length);
  let best: TileGrid = { cols: 1, rows: n, cellW: width, boxH: 0, size: 0 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const cellW = (width - gap * (cols - 1)) / cols;
    const boxH = (height - gap * (rows - 1)) / rows - captionH;
    if (boxH <= 0 || cellW <= 0) continue;
    const size = Math.min(...(aspects.length ? aspects : [1]).map((a) => {
      const f = fit(a, cellW, boxH);
      return Math.sqrt(f.w * f.h);
    }));
    if (size > best.size) best = { cols, rows, cellW, boxH, size };
  }
  return best;
}

/**
 * How many tiles go on each quick-reference page: as many as keep every
 * picture at least `minSize` (at least one a page, at most `maxPerPage`).
 */
export function splitTiles(
  aspects: readonly number[],
  area: (page: number) => { width: number; height: number },
  captionH: number,
  gap: number,
  minSize: number,
  maxPerPage = 12,
): number[] {
  const counts: number[] = [];
  let i = 0;
  while (i < aspects.length) {
    const { width, height } = area(counts.length);
    let k = Math.min(maxPerPage, aspects.length - i);
    while (k > 1 && chooseTileGrid(aspects.slice(i, i + k), width, height, captionH, gap).size < minSize) k -= 1;
    counts.push(k);
    i += k;
  }
  return counts;
}

export interface BlockPlacement {
  index: number;
  page: number;
  col: number;
  y: number;
}

/**
 * Flow whole blocks into columns and pages: a block that does not fit what is
 * left of a column starts the next one (a block is never split). A block
 * taller than a whole column is placed alone at a column's top (the caller
 * makes blocks fit before, see fitDrillBlock). Pure: unit-tested.
 */
export function paginateBlocks(
  heights: readonly number[],
  layout: { cols: number; colTop: (page: number) => number; bottom: number; gap: number; firstPage?: number },
): { placements: BlockPlacement[]; pages: number } {
  const { cols, colTop, bottom, gap } = layout;
  const placements: BlockPlacement[] = [];
  let page = layout.firstPage ?? 0;
  const first = page;
  let col = 0;
  let y = colTop(page);
  heights.forEach((h, index) => {
    if (y > colTop(page) && y + h > bottom) {
      col += 1;
      if (col >= cols) {
        col = 0;
        page += 1;
      }
      y = colTop(page);
    }
    placements.push({ index, page, col, y });
    y += h + gap;
  });
  return { placements, pages: heights.length === 0 ? 0 : page - first + 1 };
}

// --- The painter: blocks for one render ----------------------------------------------

interface DrillOpts {
  width: number;
  B: number;
  diagramMaxH: number;
  stripMaxH: number;
  /** Draw the head row (number, time, name, minutes, context): the PDF; the phone image has its own band. */
  head: boolean;
  /** The harjoite's number (1-based) among those with content; undefined for a bare block. */
  number?: number;
}

function createPainter(spec: Spec, opts: RenderOptions) {
  const body = opts.fonts?.body || 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const display = opts.fonts?.display || body;
  const measureCtx = document.createElement('canvas').getContext('2d');
  if (!measureCtx) throw new Error('Canvas is not available');
  const measure: Ctx = measureCtx;
  const lineH = (B: number) => Math.round(B * 1.34);

  // One picture per diagram, frame and size, drawn when first needed and kept for the render.
  const memo = new Map<DrillDiagram, Map<string, DiagramImage | null>>();
  const imageOf = (diagram: DrillDiagram, frame: number, px: number): DiagramImage | null => {
    let m = memo.get(diagram);
    if (!m) {
      m = new Map();
      memo.set(diagram, m);
    }
    const key = `${frame}@${px}`;
    if (!m.has(key)) m.set(key, opts.diagramImage(diagramAtFrame(diagram, frame), px));
    return m.get(key) ?? null;
  };

  const roundRect = (ctx: Ctx, left: number, top: number, w: number, h: number, r: number) => {
    ctx.beginPath();
    ctx.moveTo(left + r, top);
    ctx.arcTo(left + w, top, left + w, top + h, r);
    ctx.arcTo(left + w, top + h, left, top + h, r);
    ctx.arcTo(left, top + h, left, top, r);
    ctx.arcTo(left, top, left + w, top, r);
    ctx.closePath();
  };

  const text = (ctx: Ctx, s: string, x: number, y: number, f: string, color: string, align: CanvasTextAlign = 'left') => {
    ctx.font = f;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillText(s, x, y);
  };

  /** A number in a dark disc. */
  const numberDisc = (ctx: Ctx, n: string, cx: number, cy: number, r: number) => {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = BAND;
    ctx.fill();
    text(ctx, n, cx, cy + 1, font(800, r * (n.length > 1 ? 1.0 : 1.2), body), '#ffffff', 'center');
  };

  /** "→" between the frames, drawn (not a glyph: every font has the lines). */
  const arrowRight = (ctx: Ctx, x1: number, x2: number, y: number, B: number) => {
    const head = B * 0.28;
    ctx.strokeStyle = INK_3;
    ctx.lineWidth = Math.max(2, B * 0.1);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x1, y);
    ctx.lineTo(x2, y);
    ctx.moveTo(x2 - head, y - head);
    ctx.lineTo(x2, y);
    ctx.lineTo(x2 - head, y + head);
    ctx.stroke();
  };

  /** A small pill (the phase badge, the phone's "2/6"). */
  const pill = (ctx: Ctx, s: string, right: number, top: number, size: number, bg: string, fg: string, alignRight = true) => {
    const f = font(800, size, body);
    measure.font = f;
    const padX = size * 0.55;
    const w = measure.measureText(s).width + padX * 2;
    const h = size * 1.6;
    const left = alignRight ? right - w : right;
    roundRect(ctx, left, top, w, h, h / 2);
    ctx.fillStyle = bg;
    ctx.fill();
    text(ctx, s, left + w / 2, top + h / 2 + 1, f, fg, 'center');
    return w;
  };

  /** A diagram's key frame fitted into (left, top, w, h), rounded, with the phase badge. */
  const drawKeyPicture = (ctx: Ctx, diagram: DrillDiagram, left: number, top: number, w: number, h: number, B: number) => {
    const k = keyFrameIndex(diagram);
    const img = imageOf(diagram, k, spec.diagramPx);
    if (!img) return;
    ctx.save();
    roundRect(ctx, left, top, w, h, Math.round(B * 0.35));
    ctx.clip();
    ctx.drawImage(img.image, left, top, w, h);
    ctx.restore();
    const n = frameCount(diagram);
    if (n > 1) pill(ctx, opts.phaseLabel(k + 1, n), left + w - B * 0.4, top + B * 0.4, B * 0.72, 'rgba(15,23,42,0.85)', '#ffffff');
  };

  /** Wrapped lines as a block. */
  const linesBlock = (lines: string[], f: string, color: string, lh: number, { indent = 0, bullet }: { indent?: number; bullet?: string } = {}): Block => ({
    h: lines.length * lh,
    draw: (ctx, x, y) => {
      if (bullet) text(ctx, bullet, x, y + lh / 2, f, color);
      lines.forEach((l, i) => text(ctx, l, x + indent, y + lh * i + lh / 2, f, color));
    },
  });

  const stack = (blocks: Block[], gap = 0): Block => ({
    h: blocks.reduce((s, b) => s + b.h, 0) + gap * Math.max(0, blocks.length - 1),
    draw: (ctx, x, y, w) => {
      let yy = y;
      for (const b of blocks) {
        b.draw(ctx, x, yy, w);
        yy += b.h + gap;
      }
    },
  });

  const space = (h: number): Block => ({ h, draw: () => undefined });

  // --- A harjoite in full (the PDF's details, the phone's per-harjoite image) ---

  const drillHead = (item: ShareItem, width: number, B: number, number?: number): Block => {
    const titleF = font(800, B * 1.3, display);
    const slotF = font(800, B * 0.95, body);
    const minF = font(700, B * 0.95, body);
    const r = Math.round(B * 0.68);
    const discW = number !== undefined ? r * 2 + B * 0.45 : 0;
    const minutes = `${item.minutes} min`;
    measure.font = minF;
    const minW = measure.measureText(minutes).width + B * 0.6;
    measure.font = slotF;
    const slotW = measure.measureText(item.slot).width + B * 0.6;
    measure.font = titleF;
    const titleLh = Math.round(B * 1.5);
    const titleLines = clampTexts(measure, [item.title], width - discW - slotW - minW, 2).flatMap((s) => wrapText(measure, s, width - discW - slotW - minW));
    const ctxF = font(700, B * 0.95, body);
    measure.font = ctxF;
    const ctxLines = item.context ? wrapText(measure, item.context, width).slice(0, 2) : [];
    const top = Math.round(B * 0.5);
    const h = top + titleLines.length * titleLh + ctxLines.length * lineH(B) + Math.round(B * 0.25);
    return {
      h,
      draw: (ctx, x, y, w) => {
        ctx.strokeStyle = RULE;
        ctx.lineWidth = Math.max(2, B / 12);
        ctx.beginPath();
        ctx.moveTo(x, y + top * 0.3);
        ctx.lineTo(x + w, y + top * 0.3);
        ctx.stroke();
        const mid = y + top + titleLh / 2;
        if (number !== undefined) numberDisc(ctx, String(number), x + r, mid, r);
        text(ctx, item.slot, x + discW, mid, slotF, ACCENT);
        titleLines.forEach((l, i) => text(ctx, l, x + discW + slotW, mid + titleLh * i, titleF, INK));
        text(ctx, minutes, x + w, mid, minF, INK_2, 'right');
        ctxLines.forEach((l, i) => text(ctx, l, x, y + top + titleLines.length * titleLh + lineH(B) * i + lineH(B) / 2, ctxF, ACCENT));
      },
    };
  };

  /** The key picture, as big as allowed, centred. */
  const pictureBlock = (diagram: DrillDiagram, width: number, maxH: number, B: number): Block => {
    const { w, h } = fit(diagramAspect(diagram.area), width, maxH);
    return { h: Math.round(h), draw: (ctx, x, y, colW) => drawKeyPicture(ctx, diagram, x + (colW - w) / 2, y, w, h, B) };
  };

  /** A phased drill's frames as a small numbered strip, 1 → 2 → 3. */
  const stripBlock = (diagram: DrillDiagram, width: number, maxH: number, B: number): Block => {
    const n = frameCount(diagram);
    const gap = Math.round(B * 1.1);
    const { w, h, lefts } = framesRowLayout(n, width, diagramAspect(diagram.area), width, maxH, gap);
    const r = Math.round(B * 0.5);
    return {
      h: Math.round(h),
      draw: (ctx, x, y) => {
        for (let i = 0; i < n; i++) {
          const img = imageOf(diagram, i, STRIP_PX);
          const left = x + lefts[i];
          if (img) {
            ctx.save();
            roundRect(ctx, left, y, w, h, Math.round(B * 0.25));
            ctx.clip();
            ctx.drawImage(img.image, left, y, w, h);
            ctx.restore();
          }
          numberDisc(ctx, String(i + 1), left + r + B * 0.15, y + r + B * 0.15, r);
          if (i < n - 1) arrowRight(ctx, left + w + gap * 0.22, left + w + gap * 0.78, y + h / 2, B);
        }
      },
    };
  };

  const drillBlock = (item: ShareItem, o: DrillOpts): Block => {
    const { width, B } = o;
    const lh = lineH(B);
    const bodyF = font(400, B, body);
    const headF = font(800, B * 0.92, body);
    const parts: Block[] = [];
    if (o.head) parts.push(drillHead(item, width, B, o.number), space(Math.round(B * 0.25)));
    if (item.diagram) {
      parts.push(pictureBlock(item.diagram, width, o.diagramMaxH, B));
      if (frameCount(item.diagram) > 1) parts.push(space(Math.round(B * 0.35)), stripBlock(item.diagram, width, o.stripMaxH, B));
      parts.push(space(Math.round(B * 0.5)));
    }
    measure.font = bodyF;
    item.paragraphs.forEach((p, i) => {
      if (i > 0) parts.push(space(Math.round(B * 0.4)));
      parts.push(linesBlock(wrapText(measure, p, width), bodyF, INK, lh));
    });
    if (item.points.length > 0) {
      if (item.paragraphs.length > 0) parts.push(space(Math.round(B * 0.4)));
      measure.font = headF;
      parts.push(linesBlock(wrapText(measure, item.pointsHeading, width), headF, INK_2, lh));
      measure.font = bodyF;
      for (const point of item.points) {
        parts.push(linesBlock(wrapText(measure, point, width - B * 1.1), bodyF, INK, lh, { indent: B * 1.1, bullet: '•' }));
      }
    }
    for (const a of item.adaptations) {
      parts.push(space(Math.round(B * 0.3)));
      measure.font = headF;
      parts.push(linesBlock([a.label], headF, INK_2, lh));
      measure.font = bodyF;
      parts.push(linesBlock(wrapText(measure, a.text, width), bodyF, INK, lh));
    }
    return stack(parts);
  };

  /**
   * A harjoite drawn to fit `maxH`: as drawn when it fits; else the text and
   * the picture a step smaller at a time (to 80 % / 55 %); and only then its
   * longest texts cut with "…" (instructions first, then points, then
   * Helpota / Vaikeuta). Never split.
   */
  const fitDrillBlock = (item: ShareItem, o: DrillOpts, maxH: number): Block => {
    const STEPS = 6;
    let opt = o;
    let block = drillBlock(item, o);
    for (let i = 1; i <= STEPS && block.h > maxH; i++) {
      const f = i / STEPS;
      opt = { ...o, B: o.B * (1 - 0.2 * f), diagramMaxH: o.diagramMaxH * (1 - 0.45 * f), stripMaxH: o.stripMaxH * (1 - 0.3 * f) };
      block = drillBlock(item, opt);
    }
    let it = item;
    const B = opt.B;
    const count = (texts: readonly string[], w: number) => texts.reduce((s, t) => s + wrapText(measure, t, w).length, 0);
    for (let pass = 0; pass < 24 && block.h > maxH; pass++) {
      measure.font = font(400, B, body);
      const need = Math.ceil((block.h - maxH) / lineH(B)) + 1;
      const pl = count(it.paragraphs, opt.width);
      const ptl = count(it.points, opt.width - B * 1.1);
      const al = count(it.adaptations.map((a) => a.text), opt.width);
      if (pl > 2) it = { ...it, paragraphs: clampTexts(measure, it.paragraphs, opt.width, Math.max(2, pl - need)) };
      else if (ptl > 2) it = { ...it, points: clampTexts(measure, it.points, opt.width - B * 1.1, Math.max(2, ptl - need)) };
      else if (al > 1) {
        const texts = clampTexts(measure, it.adaptations.map((a) => a.text), opt.width, Math.max(1, al - need));
        it = { ...it, adaptations: it.adaptations.slice(0, texts.length).map((a, i) => ({ ...a, text: texts[i] })) };
      } else break;
      block = drillBlock(it, opt);
    }
    return block;
  };

  // --- The quick reference: one tile per harjoite ---

  const tileCaptionH = (B: number) => Math.round(B * 1.6 + B * 1.35 + B * 0.35);

  /** A tile: number, name (one line), time and minutes; then the key picture (or the first lines of the text). */
  const tileBlock = (item: ShareItem, number: number, width: number, boxH: number, B: number): Block => {
    const capH = tileCaptionH(B);
    const r = Math.round(B * 0.68);
    const titleF = font(800, B * 1.15, display);
    const subF = font(700, B * 0.9, body);
    measure.font = titleF;
    const title = clampTexts(measure, [item.title], width - r * 2 - B * 0.4, 1)[0] ?? '';
    const pic = item.diagram ? fit(diagramAspect(item.diagram.area), width, boxH) : null;
    const bodyF = font(400, B * 0.9, body);
    measure.font = bodyF;
    const txtLh = lineH(B * 0.9);
    const textLines = pic
      ? []
      : clampTexts(measure, [...item.paragraphs, ...item.points], width - B * 0.8, Math.max(1, Math.floor((Math.min(boxH, B * 8) - B * 0.8) / txtLh))).flatMap((s) =>
          wrapText(measure, s, width - B * 0.8),
        );
    const picH = pic ? pic.h : textLines.length * txtLh + B * 0.8;
    return {
      h: Math.round(capH + picH),
      draw: (ctx, x, y, w) => {
        const row1 = y + B * 0.8;
        numberDisc(ctx, String(number), x + r, row1, r);
        text(ctx, title, x + r * 2 + B * 0.4, row1, titleF, INK);
        text(ctx, `${item.slot} · ${item.minutes} min`, x + r * 2 + B * 0.4, y + B * 1.6 + B * 0.65, subF, ACCENT);
        const top = y + capH;
        if (pic && item.diagram) {
          drawKeyPicture(ctx, item.diagram, x + (w - pic.w) / 2, top, pic.w, pic.h, B);
        } else {
          roundRect(ctx, x, top, w, picH, Math.round(B * 0.35));
          ctx.fillStyle = ZEBRA;
          ctx.fill();
          textLines.forEach((l, i) => text(ctx, l, x + B * 0.4, top + B * 0.4 + txtLh * i + txtLh / 2, bodyF, INK_2));
        }
      },
    };
  };

  /** Tiles in a grid `cols` wide, rows as tall as their tallest tile. */
  const tilesGrid = (tiles: { item: ShareItem; number: number }[], width: number, cols: number, boxH: number, B: number, gap: number): Block => {
    const cellW = (width - gap * (cols - 1)) / cols;
    const blocks = tiles.map((t) => tileBlock(t.item, t.number, cellW, boxH, B));
    const rows: Block[][] = [];
    for (let i = 0; i < blocks.length; i += cols) rows.push(blocks.slice(i, i + cols));
    const rowH = rows.map((r) => Math.max(...r.map((b) => b.h)));
    return {
      h: rowH.reduce((s, h) => s + h, 0) + gap * Math.max(0, rows.length - 1),
      draw: (ctx, x, y) => {
        let yy = y;
        rows.forEach((row, ri) => {
          // A short last row is centred.
          const used = row.length * cellW + (row.length - 1) * gap;
          const left = x + (width - used) / 2;
          row.forEach((b, ci) => b.draw(ctx, left + ci * (cellW + gap), yy, cellW));
          yy += rowH[ri] + gap;
        });
      },
    };
  };

  // --- The header, the timeline, the parts and the groups ---

  /** The dark title band, full width (draw at x = 0): title, then the date line and the meta. */
  const bandBlock = (model: ShareModel, fullW: number, B: number, margin: number): Block => {
    const titleF = font(800, B * 1.7, display);
    const subF = font(600, B * 0.95, body);
    measure.font = titleF;
    const titleLines = wrapText(measure, model.title, fullW - margin * 2);
    measure.font = subF;
    const subLines = wrapText(measure, [model.subtitle, model.meta.join(' · ')].filter(Boolean).join('\n'), fullW - margin * 2);
    const titleLh = Math.round(B * 2.1);
    const pad = Math.round(B * 0.8);
    const lh = lineH(B);
    const stripe = Math.round(B * 0.18);
    return {
      h: pad * 2 + titleLines.length * titleLh + subLines.length * lh + stripe,
      draw: (ctx, x, y) => {
        const h = pad * 2 + titleLines.length * titleLh + subLines.length * lh + stripe;
        ctx.fillStyle = BAND;
        ctx.fillRect(x, y, fullW, h);
        ctx.fillStyle = BAND_ACCENT;
        ctx.fillRect(x, y + h - stripe, fullW, stripe);
        titleLines.forEach((l, i) => text(ctx, l, x + margin, y + pad + titleLh * i + titleLh / 2, titleF, '#ffffff'));
        subLines.forEach((l, i) => text(ctx, l, x + margin, y + pad + titleLines.length * titleLh + lh * i + lh / 2, subF, '#e2e8f0'));
      },
    };
  };

  /** The timeline on as few lines as it takes: "17:00 Lämmittely · 17:15 Rondo · … · 18:15 Loppu". */
  const timelineBlock = (model: ShareModel, width: number, B: number): Block => {
    const clockF = font(800, B * 0.95, body);
    const labelF = font(500, B * 0.95, body);
    const lh = lineH(B);
    const sep = '  ·  ';
    type Seg = { clock: string; label: string; w: number; cw: number };
    const segs: Seg[] = model.timeline.map((e) => {
      measure.font = clockF;
      const cw = measure.measureText(`${e.clock} `).width;
      measure.font = labelF;
      return { clock: e.clock, label: e.label, cw, w: cw + measure.measureText(e.label).width };
    });
    measure.font = labelF;
    const sepW = measure.measureText(sep).width;
    const lines: { seg: Seg; x: number }[][] = [[]];
    let x = 0;
    for (const s of segs) {
      const need = (x > 0 ? sepW : 0) + s.w;
      if (x > 0 && x + need > width) {
        lines.push([]);
        x = 0;
      }
      const at = x + (x > 0 ? sepW : 0);
      lines[lines.length - 1].push({ seg: s, x: at });
      x = at + s.w;
    }
    if (segs.length === 0) return space(0);
    return {
      h: lines.length * lh,
      draw: (ctx, x0, y) => {
        lines.forEach((line, i) => {
          const cy = y + lh * i + lh / 2;
          line.forEach(({ seg, x: sx }, j) => {
            if (j > 0) text(ctx, sep, x0 + sx - sepW, cy, labelF, INK_3);
            text(ctx, seg.clock, x0 + sx, cy, clockF, ACCENT);
            text(ctx, seg.label, x0 + sx + seg.cw, cy, labelF, INK);
          });
        });
      },
    };
  };

  /** A table (who leads where): the header row, then the rows. */
  const tableBlock = (table: ShareTable, width: number, B: number): Block => {
    const n = table.columns.length;
    const first = Math.min(width * 0.22, B * 4.2);
    const colWidths = [first, ...Array.from({ length: n - 1 }, () => (width - first) / Math.max(1, n - 1))];
    const cellPad = Math.round(B * 0.3);
    const fs = n > 4 ? B * 0.82 : B * 0.92;
    const lh = Math.round(fs * 1.3);
    const rows = [table.columns, ...table.rows].map((cells, ri) => {
      const f = font(ri === 0 ? 800 : 500, fs, body);
      measure.font = f;
      const wrapped = cells.map((c, i) => wrapText(measure, c, colWidths[i] - cellPad * 2));
      return { f, wrapped, head: ri === 0, zebra: ri > 0 && ri % 2 === 0, h: Math.max(...wrapped.map((l) => l.length)) * lh + cellPad * 2 };
    });
    return {
      h: rows.reduce((s, r) => s + r.h, 0),
      draw: (ctx, x, y) => {
        let yy = y;
        for (const r of rows) {
          if (r.head || r.zebra) {
            ctx.fillStyle = r.head ? '#e2e8f0' : ZEBRA;
            ctx.fillRect(x, yy, width, r.h);
          }
          let cx = x;
          r.wrapped.forEach((lines, i) => {
            lines.forEach((l, j) => text(ctx, l, cx + cellPad, yy + cellPad + lh * j + lh / 2, r.f, r.head ? INK : INK_2));
            cx += colWidths[i];
          });
          ctx.strokeStyle = RULE;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(x, yy + r.h);
          ctx.lineTo(x + width, yy + r.h);
          ctx.stroke();
          yy += r.h;
        }
      },
    };
  };

  const headingBlock = (s: string, width: number, B: number): Block => {
    const f = font(800, B * 1.15, display);
    measure.font = f;
    return linesBlock(wrapText(measure, s, width), f, INK, Math.round(B * 1.5));
  };

  /** A "Ryhmissä" part's opening: its heading, how it runs and who leads where. */
  const partBlock = (s: Extract<ShareModel['sections'][number], { kind: 'part' }>, width: number, B: number): Block => {
    const f = font(500, B * 0.95, body);
    measure.font = f;
    const parts = [headingBlock(s.heading, width, B), linesBlock(wrapText(measure, s.how, width), f, INK_2, lineH(B))];
    if (s.leads) parts.push(space(Math.round(B * 0.3)), tableBlock(s.leads, width, B));
    return stack(parts);
  };

  /** The groups, one block per set of groups. */
  const groupsBlocks = (model: ShareModel, width: number, B: number): Block[] =>
    model.groupSets.map((set, i) => {
      const parts: Block[] = [];
      if (i === 0) parts.push(headingBlock(model.labels.groups, width, B));
      const lh = lineH(B);
      if (set.title) {
        const f = font(700, B * 0.95, body);
        measure.font = f;
        parts.push(linesBlock(wrapText(measure, set.title, width), f, INK_2, lh));
      }
      for (const g of set.groups) {
        const hf = font(800, B, body);
        const pf = font(400, B * 0.95, body);
        measure.font = hf;
        parts.push(linesBlock(wrapText(measure, g.coaches ? `${g.name} · ${g.coaches}` : g.name, width), hf, INK, lh));
        measure.font = pf;
        parts.push(linesBlock(wrapText(measure, g.players.join(', ') || '–', width - B * 0.6), pf, INK_2, lh, { indent: B * 0.6 }), space(Math.round(B * 0.3)));
      }
      return stack(parts);
    });

  /** The small line on top of a page without the band: the title and as much of the date line as fits. */
  const runningBlock = (model: ShareModel, width: number, B: number, light = false): Block => {
    const f = font(700, B * 0.8, body);
    measure.font = f;
    const lines = clampTexts(measure, [`${model.title} · ${model.subtitle}`], width, 2).flatMap((s) => wrapText(measure, s, width));
    return linesBlock(lines, f, light ? '#cbd5e1' : INK_3, Math.round(B * 1.15));
  };

  const footerH = (B: number) => Math.round(B * 2.2);
  const drawFooter = (ctx: Ctx, w: number, height: number, margin: number, B: number, label: string, right: string | null) => {
    const fy = height - footerH(B) / 2 - margin * 0.3;
    ctx.strokeStyle = RULE;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(margin, fy - footerH(B) / 2 + B * 0.2);
    ctx.lineTo(w - margin, fy - footerH(B) / 2 + B * 0.2);
    ctx.stroke();
    text(ctx, label, margin, fy, font(800, B * 0.85, display), INK_2);
    if (right) text(ctx, right, w - margin, fy, font(600, B * 0.85, body), INK_2, 'right');
  };

  return {
    measure,
    fitDrillBlock,
    drillBlock,
    tileBlock,
    tilesGrid,
    tileCaptionH,
    bandBlock,
    timelineBlock,
    partBlock,
    groupsBlocks,
    runningBlock,
    footerH,
    drawFooter,
    pill,
    text,
    space,
    stack,
    lineH,
    font: (weight: number, size: number, which: 'body' | 'display' = 'body') => font(weight, size, which === 'body' ? body : display),
  };
}

/** The harjoitteet that get a number, a tile and (on the phone) their own image, in order. */
export function numberedDrills(model: ShareModel): { item: ShareItem; number: number }[] {
  return shareItems(model)
    .filter(hasDrillContent)
    .map((item, i) => ({ item, number: i + 1 }));
}

const newCanvas = (w: number, h: number): { canvas: HTMLCanvasElement; ctx: Ctx } => {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = Math.max(1, Math.round(h));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, canvas.height);
  return { canvas, ctx };
};

// --- The PDF's pages -----------------------------------------------------------------

/**
 * The PDF's pages one at a time (release review T12): each A4 page canvas is
 * ~15 MB of pixels, so the caller encodes and releases a page before the next
 * one is drawn. The whole layout (and so the page count) is done first.
 */
export function* sharePageCanvases(model: ShareModel, opts: RenderOptions): Generator<HTMLCanvasElement, void, undefined> {
  const spec = SHARE_SPECS.print;
  const P = createPainter(spec, opts);
  const B = spec.base;
  const m = spec.margin;
  const fullW = spec.w - m * 2;
  const bottom = spec.h - P.footerH(B) - m * 0.5;
  const band = P.bandBlock(model, spec.w, B, m);
  const running = P.runningBlock(model, fullW, B);
  const runTop = m * 0.7;
  const contentTop = runTop + running.h + Math.round(B * 0.8);
  const timeline = P.timelineBlock(model, fullW, B);
  const firstTop = band.h + Math.round(B * 0.7) + (timeline.h > 0 ? timeline.h + Math.round(B * 0.9) : 0);

  type Page = { band: boolean; draw: (ctx: Ctx) => void };
  const pages: Page[] = [];

  // Page 1 (and on): the quick reference.
  const drills = numberedDrills(model);
  const tileGap = Math.round(B * 1.1);
  const capH = P.tileCaptionH(B);
  const aspects = drills.map((d) => (d.item.diagram ? diagramAspect(d.item.diagram.area) : 1.4));
  const area = (page: number) => ({ width: fullW, height: bottom - (page === 0 ? firstTop : contentTop) });
  const counts = drills.length > 0 ? splitTiles(aspects, area, capH, tileGap, spec.tileMin) : [0];
  let at = 0;
  counts.forEach((k, pi) => {
    const tiles = drills.slice(at, at + k);
    at += k;
    const { width, height } = area(pi);
    const grid = chooseTileGrid(aspects.slice(at - k, at), width, height, capH, tileGap);
    const block = tiles.length > 0 ? P.tilesGrid(tiles, width, grid.cols, grid.boxH, B, tileGap) : null;
    pages.push({
      band: pi === 0,
      draw: (ctx) => {
        if (pi === 0) {
          band.draw(ctx, 0, 0, spec.w);
          timeline.draw(ctx, m, band.h + Math.round(B * 0.7), fullW);
        }
        block?.draw(ctx, m, pi === 0 ? firstTop : contentTop, fullW);
      },
    });
  });

  // Then the details: every harjoite whole, two columns.
  const colW = Math.floor((fullW - spec.gap * (spec.cols - 1)) / spec.cols);
  const colH = bottom - contentTop;
  const numberOf = new Map(drills.map((d) => [d.item, d.number]));
  const blocks: Block[] = [];
  const drillOpts = (item: ShareItem): DrillOpts => ({
    width: colW,
    B,
    diagramMaxH: spec.diagramMaxH,
    stripMaxH: spec.stripMaxH,
    head: true,
    number: numberOf.get(item),
  });
  for (const s of model.sections) {
    if (s.kind === 'item') {
      blocks.push(P.fitDrillBlock(s.item, drillOpts(s.item), colH));
      continue;
    }
    blocks.push(P.partBlock(s, colW, B));
    for (const item of s.items) blocks.push(P.fitDrillBlock(item, drillOpts(item), colH));
  }
  blocks.push(...P.groupsBlocks(model, colW, B));
  const first = pages.length;
  const flow = paginateBlocks(
    blocks.map((b) => Math.min(b.h, colH)),
    { cols: spec.cols, colTop: () => contentTop, bottom, gap: Math.round(B * 1.3), firstPage: first },
  );
  for (let p = 0; p < flow.pages; p++) {
    const page = first + p;
    pages.push({
      band: false,
      draw: (ctx) => {
        for (const pl of flow.placements) {
          if (pl.page !== page) continue;
          const x = m + pl.col * (colW + spec.gap);
          ctx.save();
          ctx.beginPath();
          ctx.rect(x - 4, contentTop - 4, colW + 8, colH + 8);
          ctx.clip();
          blocks[pl.index].draw(ctx, x, pl.y, colW);
          ctx.restore();
        }
      },
    });
  }

  for (let p = 0; p < pages.length; p++) {
    const { canvas, ctx } = newCanvas(spec.w, spec.h);
    if (!pages[p].band) running.draw(ctx, m, runTop, fullW);
    pages[p].draw(ctx);
    P.drawFooter(ctx, spec.w, spec.h, m, B, model.labels.footer, pages.length > 1 ? opts.pageLabel(p + 1, pages.length) : null);
    yield canvas;
  }
}

/** Every PDF page at once (tests; the app uses the generator). */
export function renderSharePages(model: ShareModel, opts: RenderOptions): HTMLCanvasElement[] {
  return [...sharePageCanvases(model, opts)];
}

// --- The phone images -------------------------------------------------------------------

export interface PhoneImage {
  canvas: HTMLCanvasElement;
  /** What it shows ("Yleiskuva" / the harjoite's name): the file name is made from it. */
  label: string;
}

/**
 * The phone images one at a time (T12: drawn, encoded and released before
 * the next): the overview first, then one image per harjoite, each as tall
 * as its content (at most SHARE_SPECS.phone.h; a longer harjoite is drawn
 * smaller and its longest texts end with "…", never split).
 */
export function* phoneImageCanvases(model: ShareModel, opts: RenderOptions): Generator<PhoneImage, void, undefined> {
  const spec = SHARE_SPECS.phone;
  const P = createPainter(spec, opts);
  const B = spec.base;
  const m = spec.margin;
  const W = spec.w - m * 2;
  const drills = numberedDrills(model);
  const foot = P.footerH(B) + m * 0.6;

  // The overview: the band, the timeline, the tiles (two to a row), the parts and groups.
  {
    const band = P.bandBlock(model, spec.w, B, m);
    const timeline = P.timelineBlock(model, W, B);
    const gap = Math.round(B * 0.8);
    const cols = drills.length > 1 ? 2 : 1;
    const cellW = (W - gap * (cols - 1)) / cols;
    const boxH = Math.min(cellW / 0.68, cols === 1 ? 1000 : 620);
    const rest: Block[] = [];
    if (drills.length > 0) rest.push(P.tilesGrid(drills, W, cols, boxH, B, gap));
    for (const s of model.sections) if (s.kind === 'part') rest.push(P.partBlock(s, W, B));
    rest.push(...P.groupsBlocks(model, W, B));
    const content = P.stack(
      [timeline, ...rest].filter((b) => b.h > 0),
      Math.round(B * 0.9),
    );
    const height = Math.min(spec.h * 2, band.h + Math.round(B * 0.8) + content.h + Math.round(B * 0.8) + foot);
    const { canvas, ctx } = newCanvas(spec.w, height);
    band.draw(ctx, 0, 0, spec.w);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, band.h, spec.w, height - band.h - foot);
    ctx.clip();
    content.draw(ctx, m, band.h + Math.round(B * 0.8), W);
    ctx.restore();
    P.drawFooter(ctx, spec.w, height, m, B, model.labels.footer, null);
    yield { canvas, label: model.labels.overview };
  }

  // One image per harjoite.
  for (const { item, number } of drills) {
    // The band: the practice (small), "2/6", the time and minutes, the name, where it runs.
    const runF = P.font(600, B * 0.72);
    P.measure.font = runF;
    const runLines = clampTexts(P.measure, [`${model.title} · ${model.subtitle}`], W, 2).flatMap((s) => wrapText(P.measure, s, W));
    const runLh = Math.round(B * 1.05);
    const titleF = P.font(800, B * 1.5, 'display');
    P.measure.font = titleF;
    const titleLines = clampTexts(P.measure, [item.title], W, 3).flatMap((s) => wrapText(P.measure, s, W));
    const titleLh = Math.round(B * 1.8);
    const ctxF = P.font(700, B * 0.9);
    P.measure.font = ctxF;
    const ctxLines = item.context ? wrapText(P.measure, item.context, W).slice(0, 2) : [];
    const pad = Math.round(B * 0.7);
    const rowH = Math.round(B * 1.6);
    const stripe = Math.round(B * 0.18);
    const bandH = pad + runLines.length * runLh + Math.round(B * 0.4) + rowH + Math.round(B * 0.35) + titleLines.length * titleLh + ctxLines.length * P.lineH(B) + pad + stripe;

    const top = bandH + Math.round(B * 0.8);
    const maxBody = spec.h - top - foot - Math.round(B * 0.6);
    const block = P.fitDrillBlock(item, { width: W, B, diagramMaxH: spec.diagramMaxH, stripMaxH: spec.stripMaxH, head: false }, maxBody);
    const bodyH = Math.min(block.h, maxBody);
    const height = top + bodyH + Math.round(B * 0.6) + foot;

    const { canvas, ctx } = newCanvas(spec.w, height);
    ctx.fillStyle = BAND;
    ctx.fillRect(0, 0, spec.w, bandH);
    ctx.fillStyle = BAND_ACCENT;
    ctx.fillRect(0, bandH - stripe, spec.w, stripe);
    let y = pad;
    runLines.forEach((l, i) => P.text(ctx, l, m, y + runLh * i + runLh / 2, runF, '#cbd5e1'));
    y += runLines.length * runLh + Math.round(B * 0.4);
    const pw = P.pill(ctx, `${number}/${drills.length}`, m, y, B * 0.95, BAND_ACCENT, BAND, false);
    P.text(ctx, item.slot, m + pw + B * 0.5, y + rowH * 0.48, P.font(800, B * 1.0), '#ffffff');
    P.text(ctx, `${item.minutes} min`, spec.w - m, y + rowH * 0.48, P.font(700, B * 0.95), '#e2e8f0', 'right');
    y += rowH + Math.round(B * 0.35);
    titleLines.forEach((l, i) => P.text(ctx, l, m, y + titleLh * i + titleLh / 2, titleF, '#ffffff'));
    y += titleLines.length * titleLh;
    ctxLines.forEach((l, i) => P.text(ctx, l, m, y + P.lineH(B) * i + P.lineH(B) / 2, ctxF, BAND_ACCENT));

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, top - 4, spec.w, bodyH + 8);
    ctx.clip();
    block.draw(ctx, m, top, W);
    ctx.restore();
    P.drawFooter(ctx, spec.w, height, m, B, model.labels.footer, `${number}/${drills.length}`);
    yield { canvas, label: item.title };
  }
}
