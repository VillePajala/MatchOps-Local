/**
 * Draw a shared practice (shareModel.ts) on canvases (#8), in the "Ottelulehti"
 * style the owner chose (2026-12-10; mock-ups share-styles ottelulehti-a..d):
 * a navy band with a slanted cut, big italic condensed titles, amber numbers
 * and times on white paper.
 *
 * - Phone images (mock-ups c / d), 1080 px wide, body text 34 px: the
 *   overview (band, running order, a tile with the picture of every harjoite,
 *   "Mukaan kentälle") and then ONE image per harjoite, each as tall as its
 *   content.
 * - PDF (mock-ups a / b), A4 portrait: page 1 the whole practice (band, the
 *   running order as a strip, every picture in a grid sized to fit, the kit
 *   box), more than 6 harjoitteet going on to page 2; then one harjoite a page.
 *
 * A harjoite is never split: one too long for its page / image is drawn
 * smaller (text, then picture) and only then are its longest texts cut with
 * "…". A phased drill (#33) is shown by its key frame (the most arrows) with
 * a "3 vaihetta" badge; its detail adds the frames as numbered steps.
 * No club logos or branding (#8): MatchOps only.
 */

import { diagramAspect, diagramAtFrame, frameCount } from './diagram';
import type { DrillDiagram } from './types';
import { hasDrillContent, shareItems, type ShareItem, type ShareModel, type ShareTable } from './shareModel';

/** The phone images' width and side margin. */
export const SHARE_PAGE = { w: 1080, margin: 56 } as const;
/** A phone image is never taller than this (a harjoite is drawn to fit it). */
export const PHONE_MAX_H = 3200;
/** Body text size on every page and image (px at 1080 wide). */
export const BODY_PX = 34;

const NAVY = '#0d1b36';
const AMBER = '#ffb224';
const AMBER_DARK = '#b45309';
const INK = '#101828';
const INK_2 = '#475067';
const RULE = '#d9dde6';
const MUTED_BG = '#e7eaf0';
const BAND_SOFT = '#c8d0e0';
const ELLIPSIS = '…';

/** Pixel widths the pictures are drawn at: the big one, and tiles / phase steps. */
const BIG_PX = 968;
const SMALL_PX = 480;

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
  /** "3 vaihetta": the badge on a phased drill's picture. */
  phasesLabel: (total: number) => string;
}

type Ctx = CanvasRenderingContext2D;

/** An unbreakable piece of a page: its height and how to draw it at (x, y), `w` wide. */
export interface Block {
  h: number;
  draw: (ctx: Ctx, x: number, y: number, w: number) => void;
}

// --- Pure layout helpers (unit-tested) -----------------------------------------------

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

export interface BlockPlacement {
  index: number;
  page: number;
  y: number;
}

/**
 * Flow whole blocks down pages: a block that does not fit what is left of a
 * page starts the next one (a block is never split; one taller than a page
 * stands alone at a page's top - the caller makes blocks fit first). A block
 * with `newPage` always starts a page. Pure: unit-tested.
 */
export function paginateBlocks(
  blocks: readonly { h: number; newPage?: boolean }[],
  layout: { top: (page: number) => number; bottom: number; gap: number },
): { placements: BlockPlacement[]; pages: number } {
  const placements: BlockPlacement[] = [];
  let page = 0;
  let y = layout.top(0);
  let empty = true;
  blocks.forEach((b, index) => {
    if (!empty && (b.newPage || y + b.h > layout.bottom)) {
      page += 1;
      y = layout.top(page);
    }
    placements.push({ index, page, y });
    y += b.h + layout.gap;
    empty = false;
  });
  return { placements, pages: blocks.length === 0 ? 1 : page + 1 };
}

/** The phase steps under a big picture: as many to a row as fit (3, or 4 for four or more frames). */
export function stepsLayout(n: number, width: number, aspect: number, gap: number): { cols: number; w: number; h: number } {
  // Up to six frames (phase 1): four in one row, five and six in rows of three.
  const cols = n === 4 ? 4 : 3;
  const w = (width - gap * (cols - 1)) / cols;
  return { cols, w, h: w / aspect };
}

// --- The painter --------------------------------------------------------------------

interface Fonts {
  body: string;
  display: string;
}

const fontOf = (f: Fonts) => ({
  /** Inter */
  b: (weight: number, size: number) => `${weight} ${Math.round(size)}px ${f.body}`,
  /** Barlow Condensed */
  d: (weight: number, size: number, italic = false) => `${italic ? 'italic ' : ''}${weight} ${Math.round(size)}px ${f.display}`,
});

function createPainter(opts: RenderOptions) {
  const fonts: Fonts = {
    body: opts.fonts?.body || 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    display: opts.fonts?.display || '"Arial Narrow", "Roboto Condensed", system-ui, sans-serif',
  };
  const F = fontOf(fonts);
  const measureCtx = document.createElement('canvas').getContext('2d');
  if (!measureCtx) throw new Error('Canvas is not available');
  const measure: Ctx = measureCtx;
  const widthOf = (s: string, f: string) => {
    measure.font = f;
    return measure.measureText(s).width;
  };
  /** How far a text's ink reaches right: more than its width for a slanted (italic, or a fallback's synthetic oblique) glyph. */
  const inkRight = (s: string, f: string) => {
    measure.font = f;
    const m = measure.measureText(s);
    return Math.max(m.width, Number.isFinite(m.actualBoundingBoxRight) ? m.actualBoundingBoxRight : 0);
  };
  const wrap = (s: string, f: string, w: number) => {
    measure.font = f;
    return wrapText(measure, s, w);
  };
  const clampLines = (s: string, f: string, w: number, max: number) => {
    measure.font = f;
    return clampTexts(measure, [s], w, max).flatMap((x) => wrapText(measure, x, w));
  };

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

  const text = (ctx: Ctx, s: string, x: number, y: number, f: string, color: string, align: CanvasTextAlign = 'left') => {
    ctx.font = f;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(s, x, y);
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

  // The pitch has straight corners (owner 2026-12-10): the picture is drawn whole, unclipped.
  const picture = (ctx: Ctx, img: DiagramImage | null, left: number, top: number, w: number, h: number, _r: number) => {
    if (!img) return;
    ctx.drawImage(img.image, left, top, w, h);
  };

  const stack = (blocks: Block[]): Block => ({
    h: blocks.reduce((s, b) => s + b.h, 0),
    draw: (ctx, x, y, w) => {
      let yy = y;
      for (const b of blocks) {
        b.draw(ctx, x, yy, w);
        yy += b.h;
      }
    },
  });
  const space = (h: number): Block => ({ h, draw: () => undefined });

  /** Lines of text as a block (`asc`: the baseline sits at this share of the line). */
  const lines = (ls: string[], f: string, color: string, lh: number, indent = 0, asc = 0.74): Block => ({
    h: ls.length * lh,
    draw: (ctx, x, y) => ls.forEach((l, i) => text(ctx, l, x + indent, y + lh * i + lh * asc, f, color)),
  });

  // --- The band (overview) ---

  /** The navy band with the slanted cut: age group, title, the day and time, the place and coaches. Full width (x = 0). */
  const band = (model: ShareModel, W: number, m: number): Block => {
    const inner = W - m * 2;
    const teamF = F.d(700, 28);
    let titleSize = 150;
    const longest = model.title.split(/\s+/).reduce((a, w) => (w.length > a.length ? w : a), '');
    while (titleSize > 84 && widthOf(longest, F.d(800, titleSize, true)) > inner) titleSize -= 6;
    const titleF = F.d(800, titleSize, true);
    const titleLines = clampLines(model.title, titleF, inner, 3);
    const titleLh = Math.round(titleSize * 0.9);
    const wdF = F.d(700, 30);
    const bigF = F.d(800, 84, true);
    const timeF = F.d(700, 44);
    const placeF = F.b(500, 28);
    // The place, then the coaches (the length is in the footer).
    const extra = [model.when.place, ...model.meta.filter((x) => x !== model.lengthText)].filter((x): x is string => !!x);
    const placeLines = extra.flatMap((x) => clampLines(x, placeF, inner, 2));
    const top = 52;
    const teamH = model.when.team ? 40 : 0;
    const whenH = 92;
    const bottomPad = 78;
    const h = top + teamH + titleLines.length * titleLh + 22 + whenH + placeLines.length * 40 + bottomPad;
    return {
      h,
      draw: (ctx, x, y) => {
        ctx.fillStyle = NAVY;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + W, y);
        ctx.lineTo(x + W, y + h * 0.82);
        ctx.lineTo(x, y + h);
        ctx.closePath();
        ctx.fill();
        let yy = y + top;
        if (model.when.team) {
          text(ctx, model.when.team, x + m, yy + 26, teamF, AMBER);
          yy += teamH;
        }
        titleLines.forEach((l, i) => text(ctx, l, x + m - 4, yy + titleLh * i + titleSize * 0.8, titleF, '#ffffff'));
        yy += titleLines.length * titleLh + 22;
        const base = yy + 74;
        let cx = x + m;
        text(ctx, model.when.weekday, cx, base, wdF, BAND_SOFT);
        cx += widthOf(model.when.weekday, wdF) + 20;
        text(ctx, model.when.dayMonth, cx, base, bigF, AMBER);
        cx += widthOf(model.when.dayMonth, bigF) + 20;
        if (model.when.time) text(ctx, model.when.time, cx, base, timeF, '#ffffff');
        yy += whenH;
        placeLines.forEach((l, i) => text(ctx, l, x + m, yy + 40 * i + 30, placeF, BAND_SOFT));
      },
    };
  };

  /** One running-order row: the time, the name and the harjoite's number (a bare block is light, without a number). */
  const orderRow = (row: ShareModel['timeline'][number], number: number | undefined, W: number): Block => {
    const clockF = F.d(700, 40);
    const nameF = F.b(600, 32);
    const numF = F.d(800, 52, true);
    const numW = number !== undefined ? widthOf(String(number), numF) + 24 : 0;
    const nameX = 24 + 100 + 24;
    const nameLines = clampLines(row.label, nameF, W - nameX - 24 - numW, 2);
    const h = Math.max(84, nameLines.length * 40 + 44);
    return {
      h: h + 4,
      draw: (ctx, x, y) => {
        ctx.fillStyle = row.muted ? MUTED_BG : NAVY;
        ctx.fillRect(x, y, W, h);
        const fg = row.muted ? INK_2 : '#ffffff';
        text(ctx, row.clock, x + 24, y + h / 2 + 14, clockF, fg);
        const top = y + (h - nameLines.length * 40) / 2;
        nameLines.forEach((l, i) => text(ctx, l, x + nameX, top + 40 * i + 30, nameF, fg));
        if (number !== undefined) text(ctx, String(number), x + W - 24, y + h / 2 + 19, numF, AMBER, 'right');
      },
    };
  };

  /** The amber number tag on a tile's top-left corner (a parallelogram). */
  const numberTag = (ctx: Ctx, n: number, x: number, y: number, size: number) => {
    const f = F.d(800, size, true);
    const w = widthOf(String(n), f) + size * 0.5;
    const h = size * 1.08;
    ctx.fillStyle = AMBER;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w * 0.86, y + h);
    ctx.lineTo(x, y + h);
    ctx.closePath();
    ctx.fill();
    text(ctx, String(n), x + size * 0.16, y + size * 0.9, f, NAVY);
  };

  /** "3 vaihetta" on a picture's top-right corner. */
  const phasesBadge = (ctx: Ctx, label: string, right: number, top: number, size: number) => {
    const f = F.b(600, size);
    const w = widthOf(label, f) + size * 1.2;
    const h = size * 1.8;
    roundRect(ctx, right - w, top, w, h, h / 2);
    ctx.fillStyle = 'rgba(13,27,54,0.85)';
    ctx.fill();
    text(ctx, label, right - w / 2, top + h * 0.68, f, '#ffffff', 'center');
  };

  const TILE_PIC_H = 340;

  /** A tile: the key picture on navy with the number tag (and the phase badge), then the name and the time. */
  const tile = (item: ShareItem, number: number, cellW: number): Block => {
    const nameF = F.d(700, 38);
    const tmF = F.d(700, 28);
    const tmW = widthOf(`${item.clock} ${item.minutes} min`, tmF);
    const nameLines = clampLines(item.title, nameF, cellW - tmW - 12, 2);
    const capH = 8 + nameLines.length * 40 + 6;
    const descF = F.b(400, 26);
    const desc = item.diagram ? [] : clampTexts(measure, [...item.paragraphs, ...item.points], cellW - 40, 7);
    return {
      h: TILE_PIC_H + capH,
      draw: (ctx, x, y) => {
        ctx.fillStyle = NAVY;
        roundRect(ctx, x, y, cellW, TILE_PIC_H, 4);
        ctx.fill();
        if (item.diagram) {
          const k = keyFrameIndex(item.diagram);
          const p = fit(diagramAspect(item.diagram.area), cellW, TILE_PIC_H);
          picture(ctx, imageOf(item.diagram, k, SMALL_PX), x + (cellW - p.w) / 2, y + (TILE_PIC_H - p.h) / 2, p.w, p.h, 4);
          const n = frameCount(item.diagram);
          if (n > 1) phasesBadge(ctx, opts.phasesLabel(n), x + cellW - 10, y + 10, 20);
        } else {
          const ls = desc.flatMap((d) => wrap(d, descF, cellW - 40)).slice(0, 7);
          ls.forEach((l, i) => text(ctx, l, x + 20, y + 100 + 36 * i, descF, '#e2e8f0'));
        }
        numberTag(ctx, number, x, y, 64);
        const base = y + TILE_PIC_H + 8 + 32;
        nameLines.forEach((l, i) => text(ctx, l, x, base + 40 * i, nameF, INK));
        const tmMin = ` ${item.minutes} min`;
        text(ctx, tmMin, x + cellW, base, tmF, INK_2, 'right');
        text(ctx, item.clock, x + cellW - widthOf(tmMin, tmF), base, tmF, AMBER_DARK, 'right');
      },
    };
  };

  /** "Mukaan kentälle": every drill's equipment, one tick box a line. */
  const kitCard = (model: ShareModel, cellW: number, cols = 1): Block => {
    const pad = 26;
    const inner = cellW - pad * 2;
    const colGap = 36;
    const colW = (inner - colGap * (cols - 1)) / cols;
    const titleF = F.d(800, 46, true);
    const bodyF = F.b(500, 22);
    const itemF = F.b(500, 26);
    const itemLh = 32;
    const titleLines = wrap(model.labels.kitTitle, titleF, inner);
    const bodyLines = wrap(model.labels.kitBody, bodyF, inner);
    const items = model.equipment.map((e) => wrap(e, itemF, colW - 42));
    // Row by row, `cols` things to a row.
    const rows: string[][][] = [];
    for (let i = 0; i < items.length; i += cols) rows.push(items.slice(i, i + cols));
    const rowH = (r: string[][]) => Math.max(...r.map((l) => l.length)) * itemLh + 22;
    const itemsH = rows.reduce((sum, r) => sum + rowH(r), 0);
    const h = pad + titleLines.length * 50 + 8 + bodyLines.length * 30 + 14 + itemsH + pad;
    return {
      h,
      draw: (ctx, x, y) => {
        ctx.strokeStyle = NAVY;
        ctx.lineWidth = 3;
        roundRect(ctx, x + 1.5, y + 1.5, cellW - 3, h - 3, 4);
        ctx.stroke();
        let yy = y + pad;
        titleLines.forEach((l) => {
          text(ctx, l, x + pad, yy + 42, titleF, NAVY);
          yy += 50;
        });
        yy += 8;
        bodyLines.forEach((l) => {
          text(ctx, l, x + pad, yy + 23, bodyF, INK_2);
          yy += 30;
        });
        yy += 14;
        for (const r of rows) {
          r.forEach((ls, c) => {
            const cx = x + pad + c * (colW + colGap);
            ctx.strokeStyle = RULE;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(cx, yy);
            ctx.lineTo(cx + colW, yy);
            ctx.stroke();
            ctx.strokeStyle = NAVY;
            ctx.lineWidth = 2.5;
            roundRect(ctx, cx, yy + 12, 26, 26, 3);
            ctx.stroke();
            ls.forEach((l, i) => text(ctx, l, cx + 42, yy + 11 + itemLh * i + 24, itemF, INK));
          });
          yy += rowH(r);
        }
      },
    };
  };

  /** Two tiles (or a tile and the kit card) side by side. */
  const tileRow = (cells: Block[], W: number, gap: number): Block => {
    const cellW = (W - gap) / 2;
    const h = Math.max(...cells.map((c) => c.h));
    return { h, draw: (ctx, x, y) => cells.forEach((c, i) => c.draw(ctx, x + i * (cellW + gap), y, cellW)) };
  };

  /** The tiles two to a row, with the kit card in the next free cell. */
  const tileRows = (model: ShareModel, drills: { item: ShareItem; number: number }[], W: number): Block[] => {
    const gapX = 26;
    const cellW = (W - gapX) / 2;
    const cells: Block[] = drills.map((d) => tile(d.item, d.number, cellW));
    const rows: Block[] = [];
    if (model.equipment.length > 0) cells.push(kitCard(model, cellW));
    for (let i = 0; i < cells.length; i += 2) rows.push(tileRow(cells.slice(i, i + 2), W, gapX));
    return rows;
  };

  /** The heading of a section ("Painopisteet"): a thick navy rule above, italic condensed. */
  const sectionHead = (s: string, W: number, k: number): Block => {
    const f = F.d(800, 44 * k, true);
    const ls = wrap(s, f, W);
    const lh = 50 * k;
    return {
      h: 30 * k + 5 * k + 14 * k + ls.length * lh + 6 * k,
      draw: (ctx, x, y) => {
        ctx.fillStyle = NAVY;
        ctx.fillRect(x, y + 30 * k, W, 5 * k);
        ls.forEach((l, i) => text(ctx, l, x, y + 30 * k + 5 * k + 14 * k + lh * i + 40 * k, f, NAVY));
      },
    };
  };

  /** A "Ryhmissä" part's opening (hidden for now, #20): its heading, how it runs and who leads where. */
  const partBlock = (s: Extract<ShareModel['sections'][number], { kind: 'part' }>, W: number): Block => {
    const f = F.b(500, 30);
    const parts = [sectionHead(s.heading, W, 1), lines(wrap(s.how, f, W), f, INK_2, 42)];
    if (s.leads) parts.push(space(12), tableBlock(s.leads, W));
    return stack(parts);
  };

  const tableBlock = (table: ShareTable, W: number): Block => {
    const n = table.columns.length;
    const first = Math.min(W * 0.22, 140);
    const colWidths = [first, ...Array.from({ length: n - 1 }, () => (W - first) / Math.max(1, n - 1))];
    const fs = n > 4 ? 24 : 28;
    const lh = Math.round(fs * 1.3);
    const rows = [table.columns, ...table.rows].map((cells, ri) => {
      const f = F.b(ri === 0 ? 700 : 500, fs);
      const wrapped = cells.map((c, i) => wrap(c, f, colWidths[i] - 20));
      return { f, wrapped, head: ri === 0, h: Math.max(...wrapped.map((l) => l.length)) * lh + 20 };
    });
    return {
      h: rows.reduce((s, r) => s + r.h, 0),
      draw: (ctx, x, y) => {
        let yy = y;
        for (const r of rows) {
          if (r.head) {
            ctx.fillStyle = NAVY;
            ctx.fillRect(x, yy, W, r.h);
          }
          let cx = x;
          r.wrapped.forEach((ls, i) => {
            ls.forEach((l, j) => text(ctx, l, cx + 10, yy + 10 + lh * j + fs, r.f, r.head ? '#ffffff' : INK));
            cx += colWidths[i];
          });
          ctx.fillStyle = RULE;
          ctx.fillRect(x, yy + r.h - 1.5, W, 1.5);
          yy += r.h;
        }
      },
    };
  };

  const groupsBlocks = (model: ShareModel, W: number): Block[] =>
    model.groupSets.map((set, i) => {
      const parts: Block[] = [];
      if (i === 0) parts.push(sectionHead(model.labels.groups, W, 1));
      if (set.title) parts.push(lines(wrap(set.title, F.b(700, 28), W), F.b(700, 28), INK_2, 40));
      for (const g of set.groups) {
        const hf = F.b(700, 30);
        const pf = F.b(400, 28);
        parts.push(lines(wrap(g.coaches ? `${g.name} · ${g.coaches}` : g.name, hf, W), hf, INK, 42));
        parts.push(lines(wrap(g.players.join(', ') || '–', pf, W - 20), pf, INK_2, 40, 20), space(10));
      }
      return stack(parts);
    });

  // --- A harjoite in full ---

  interface DetailOpts {
    W: number;
    /** Text scale (1 = the phone sizes). */
    k: number;
    heroMaxH: number;
    number: number;
    total: number;
    /** The navy strip on top: "Laukominen 10.12." and "2 / 5". */
    strip: string | null;
  }

  /** The navy strip on top of a harjoite's page: the practice and day on the left, `right` on the right. Full width (x = 0). */
  const detailStrip = (model: ShareModel, right: string, fullW: number, m: number): Block => {
    const f = F.d(700, 28);
    const h = 24 + 34 + 40;
    return {
      h,
      draw: (ctx, x, y) => {
        ctx.fillStyle = NAVY;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + fullW, y);
        ctx.lineTo(x + fullW, y + h * 0.7);
        ctx.lineTo(x, y + h);
        ctx.closePath();
        ctx.fill();
        const base = y + 24 + 26;
        const room = fullW - m * 2 - widthOf(right, f) - 30 - widthOf(` ${model.when.dayMonth}`, f);
        measure.font = f;
        const title = widthOf(model.title, f) > room ? ellipsize(measure, model.title, room) : model.title;
        text(ctx, title, x + m, base, f, '#ffffff');
        text(ctx, ` ${model.when.dayMonth}`, x + m + widthOf(title, f), base, f, AMBER);
        text(ctx, right, x + fullW - m, base, f, '#ffffff', 'right');
      },
    };
  };

  const detail = (model: ShareModel, item: ShareItem, o: DetailOpts): Block & { heroH: number } => {
    let heroH = 0;
    const { W, k } = o;
    const parts: Block[] = [];
    // The big number, the type, the name, the time / minutes / players.
    const bigF = F.d(800, 250 * k, true);
    const numW = inkRight(String(o.number), bigF) + 4 * k + 26 * k;
    const textW = W - numW;
    const catF = F.d(700, 28 * k);
    const h1F = F.d(800, 96 * k, true);
    const metaF = F.d(700, 36 * k);
    const titleLines = clampLines(item.title, h1F, textW, 3);
    const metaParts = [item.slot, `${item.minutes} min`, item.players, item.context].filter((x): x is string => !!x);
    const metaLines: string[][] = [[]];
    let mw = 0;
    for (const p of metaParts) {
      const w = widthOf(p, metaF) + 30 * k;
      if (mw > 0 && mw + w > textW) {
        metaLines.push([]);
        mw = 0;
      }
      metaLines[metaLines.length - 1].push(p);
      mw += w;
    }
    const titleLh = 96 * k * 0.92;
    const rightH = (item.category ? 34 * k : 0) + titleLines.length * titleLh + 10 * k + metaLines.length * 44 * k;
    const numH = 250 * k * 0.78;
    const headH = Math.max(rightH, numH);
    parts.push({
      h: 22 * k + headH,
      draw: (ctx, x, y) => {
        const bottom = y + 22 * k + headH;
        // The number: amber with a navy outline, its foot on the block's foot.
        ctx.font = bigF;
        ctx.lineWidth = 5 * k;
        ctx.strokeStyle = NAVY;
        ctx.lineJoin = 'round';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.strokeText(String(o.number), x + 4 * k, bottom - 4 * k);
        ctx.fillStyle = AMBER;
        ctx.fillText(String(o.number), x + 4 * k, bottom - 4 * k);
        let yy = bottom - rightH;
        const tx = x + numW;
        if (item.category) {
          text(ctx, item.category, tx, yy + 26 * k, catF, AMBER_DARK);
          yy += 34 * k;
        }
        titleLines.forEach((l, i) => text(ctx, l, tx, yy + titleLh * i + 80 * k, h1F, NAVY));
        yy += titleLines.length * titleLh + 10 * k;
        metaLines.forEach((row, ri) => {
          let mx = tx;
          row.forEach((p, i) => {
            text(ctx, p, mx, yy + 44 * k * ri + 34 * k, metaF, i === 0 && ri === 0 ? INK : INK_2);
            mx += widthOf(p, metaF) + 30 * k;
          });
        });
      },
    });
    // The key picture, then the phase steps.
    if (item.diagram) {
      const diagram = item.diagram;
      const aspect = diagramAspect(diagram.area);
      const p = fit(aspect, W, o.heroMaxH);
      heroH = p.h;
      parts.push(space(34 * k), {
        h: p.h,
        draw: (ctx, x, y) => picture(ctx, imageOf(diagram, keyFrameIndex(diagram), BIG_PX), x + (W - p.w) / 2, y, p.w, p.h, 6),
      });
      const n = frameCount(diagram);
      if (n > 1) {
        const gap = 18 * k;
        const s = stepsLayout(n, W, aspect, gap);
        const capF = F.d(700, 26 * k);
        const numF = F.d(800, 32 * k, true);
        const rows = Math.ceil(n / s.cols);
        const rowH = s.h + 42 * k;
        parts.push(space(18 * k), {
          h: rows * rowH + (rows - 1) * gap,
          draw: (ctx, x, y) => {
            for (let i = 0; i < n; i++) {
              const cx = x + (i % s.cols) * (s.w + gap);
              const cy = y + Math.floor(i / s.cols) * (rowH + gap);
              picture(ctx, imageOf(diagram, i, SMALL_PX), cx, cy, s.w, s.h, 4);
              text(ctx, `${i + 1}.`, cx, cy + s.h + 34 * k, numF, NAVY);
              text(ctx, model.labels.phase, cx + widthOf(`${i + 1}.`, numF) + 8 * k, cy + s.h + 34 * k, capF, INK_2);
            }
          },
        });
      }
    }
    // The instructions, the points, Helpota / Vaikeuta, the equipment.
    const bodyF = F.b(400, BODY_PX * k);
    const lh = BODY_PX * k * 1.45;
    item.paragraphs.forEach((para, i) => parts.push(space((i === 0 ? 30 : 16) * k), lines(wrap(para, bodyF, W), bodyF, INK, lh)));
    if (item.points.length > 0) {
      parts.push(sectionHead(item.pointsHeading, W, k));
      const liF = F.b(500, 33 * k);
      const liLh = 33 * k * 1.4;
      for (const point of item.points) {
        const ls = wrap(point, liF, W - 34 * k);
        parts.push({
          h: ls.length * liLh + 10 * k,
          draw: (ctx, x, y) => {
            // The amber marker: a slanted square.
            ctx.fillStyle = AMBER;
            ctx.beginPath();
            const s = 16 * k;
            const top = y + liLh / 2 - s / 2;
            ctx.moveTo(x + s * 0.2, top);
            ctx.lineTo(x + s * 1.2, top);
            ctx.lineTo(x + s, top + s);
            ctx.lineTo(x, top + s);
            ctx.closePath();
            ctx.fill();
            ls.forEach((l, i) => text(ctx, l, x + 34 * k, y + liLh * i + liLh * 0.72, liF, INK));
          },
        });
      }
    }
    for (const a of item.adaptations) {
      parts.push(sectionHead(a.label, W, k), lines(wrap(a.text, bodyF, W), bodyF, INK, lh));
    }
    if (item.equipment.length > 0) {
      parts.push(sectionHead(model.labels.equipment, W, k), lines(wrap(item.equipment.join(', '), bodyF, W), bodyF, INK, lh));
    }
    return { ...stack(parts), heroH };
  };

  /**
   * A harjoite drawn to fit `maxH`: as drawn when it fits; else the picture
   * smaller (to half), then the text a step smaller at a time (to 80 %); and only then its
   * longest texts cut with "…" (instructions, then points, then Helpota /
   * Vaikeuta). Never split.
   */
  const fitDetail = (model: ShareModel, item: ShareItem, o: DetailOpts, maxH: number): Block => {
    const STEPS = 6;
    const minHero = o.heroMaxH * 0.5;
    let opt = o;
    let block = detail(model, item, o);
    if (block.h > maxH && block.heroH > 0) {
      // First the picture gives up what the text needs (down to half its size).
      opt = { ...o, heroMaxH: Math.max(minHero, block.heroH - (block.h - maxH)) };
      block = detail(model, item, opt);
    }
    for (let i = 1; i <= STEPS && block.h > maxH; i++) {
      // Then the text a step smaller at a time (to 80 %), the picture at its smallest.
      opt = { ...o, k: o.k * (1 - (0.2 * i) / STEPS), heroMaxH: Math.min(opt.heroMaxH, minHero) };
      block = detail(model, item, opt);
    }
    let it = item;
    const lh = BODY_PX * opt.k * 1.45;
    measure.font = F.b(400, BODY_PX * opt.k);
    const count = (texts: readonly string[], w: number) => texts.reduce((s, t) => s + wrapText(measure, t, w).length, 0);
    for (let pass = 0; pass < 24 && block.h > maxH; pass++) {
      measure.font = F.b(400, BODY_PX * opt.k);
      const need = Math.ceil((block.h - maxH) / lh) + 1;
      const pl = count(it.paragraphs, opt.W);
      const ptl = count(it.points, opt.W - 34 * opt.k);
      const al = count(
        it.adaptations.map((a) => a.text),
        opt.W,
      );
      if (pl > 2) it = { ...it, paragraphs: clampTexts(measure, it.paragraphs, opt.W, Math.max(2, pl - need)) };
      else if (ptl > 2) it = { ...it, points: clampTexts(measure, it.points, opt.W - 34 * opt.k, Math.max(2, ptl - need)) };
      else if (al > 1) {
        const texts = clampTexts(
          measure,
          it.adaptations.map((a) => a.text),
          opt.W,
          Math.max(1, al - need),
        );
        it = { ...it, adaptations: it.adaptations.slice(0, texts.length).map((a, i) => ({ ...a, text: texts[i] })) };
      } else break;
      block = detail(model, it, opt);
    }
    return block;
  };

  const FOOTER_H = 2 + 24 + 30 + 44;
  /** The footer: a rule, "Tehty MatchOpsilla" and `right`, at the foot of a page / image of `height`. */
  const drawFooter = (ctx: Ctx, model: ShareModel, W: number, height: number, m: number, right: string | null) => {
    const y = height - FOOTER_H;
    ctx.fillStyle = RULE;
    ctx.fillRect(m, y, W - m * 2, 2);
    const f = F.b(600, 26);
    const base = y + 2 + 24 + 22;
    // The MatchOps mark: a small amber ball.
    ctx.beginPath();
    ctx.arc(m + 16, base - 9, 16, 0, Math.PI * 2);
    ctx.fillStyle = AMBER;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(m + 16, base - 9, 7, 0, Math.PI * 2);
    ctx.fillStyle = NAVY;
    ctx.fill();
    text(ctx, model.labels.footer, m + 44, base, f, INK_2);
    if (right) text(ctx, right, W - m, base, f, INK_2, 'right');
  };

  const helpers = { F, measure, widthOf, inkRight, wrap, clampLines, imageOf, text, roundRect, picture, stack, space, lines, numberTag, phasesBadge };
  return { band, orderRow, tileRows, partBlock, groupsBlocks, detailStrip, fitDetail, drawFooter, FOOTER_H, space, helpers };
}

/** The harjoitteet that get a number, a tile and (on the phone) their own image, in order. */
export function numberedDrills(model: ShareModel): { item: ShareItem; number: number }[] {
  return shareItems(model)
    .filter(hasDrillContent)
    .map((item, i) => ({ item, number: i + 1 }));
}

/** The running order: every timeline row but the end, with the number of its harjoite (when it has one). */
function orderRows(model: ShareModel): { row: ShareModel['timeline'][number]; number?: number }[] {
  const drills = numberedDrills(model);
  const byTitle = new Map<string, number[]>();
  for (const d of drills) byTitle.set(d.item.title, [...(byTitle.get(d.item.title) ?? []), d.number]);
  let next = 0;
  return model.timeline
    .filter((r) => !r.end)
    .map((row) => {
      if (row.muted) return { row };
      // Single harjoitteet are numbered in order; a part's row carries its first drill's number.
      const number = drills[next]?.number;
      const partCount = model.sections.find((s) => s.kind === 'part' && row.label.startsWith(s.heading.split(' · ').pop() ?? '\u0000'));
      next += partCount && partCount.kind === 'part' ? partCount.items.filter(hasDrillContent).length : 1;
      return { row, number };
    });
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

/** The overview's blocks under the band: the running order, the tiles with the kit card, the parts and groups. */
function overviewBlocks(P: ReturnType<typeof createPainter>, model: ShareModel, W: number): { block: Block; gapBefore: number }[] {
  const out: { block: Block; gapBefore: number }[] = [];
  orderRows(model).forEach(({ row, number }, i) => out.push({ block: P.orderRow(row, number, W), gapBefore: i === 0 ? 34 : 0 }));
  P.tileRows(model, numberedDrills(model), W).forEach((b, i) => out.push({ block: b, gapBefore: i === 0 ? 34 : 30 }));
  for (const s of model.sections) if (s.kind === 'part') out.push({ block: P.partBlock(s, W), gapBefore: 20 });
  for (const g of P.groupsBlocks(model, W)) out.push({ block: g, gapBefore: 20 });
  return out;
}

// --- The PDF's pages ---------------------------------------------------------------------
//
// The PDF follows the owner's "Ottelulehti" mock-ups (share-styles ottelulehti-a / -b) on A4
// portrait: they were designed on a 794 x 1123 CSS px page, drawn here at 1654 x 2339 px
// (200 dpi), so every mock-up size is multiplied by PDF_SCALE.

/** The PDF's page in pixels (A4 portrait at 200 dpi) and the mock-up's page width it is scaled from. */
export const PDF_PAGE = { w: 1654, h: 2339 } as const;
const PDF_SCALE = PDF_PAGE.w / 794;
/** Page 1 shows at most this many harjoitteet; more go on to the next page(s), in the same grid. */
export const PDF_FIRST_PAGE_DRILLS = 6;
/** A later grid page: at most this many. */
export const PDF_GRID_PAGE_DRILLS = 8;
/** The tile pictures' height (mock-up px): as drawn, and the smallest the grid shrinks them to. */
export const PDF_TILE_PIC = { max: 204, min: 104 } as const;

/**
 * The running order's tile widths: shared by minutes, none narrower than its
 * `minW` (one for all, or one each: room for the name's longest word) (pure:
 * unit-tested). Returns null when even the narrowest do not fit in one row.
 */
export function stripWidths(minutes: readonly number[], width: number, gap: number, minW: number | readonly number[]): number[] | null {
  const n = minutes.length;
  const room = width - gap * (n - 1);
  if (n === 0) return [];
  const mins = minutes.map((_, i) => (typeof minW === 'number' ? minW : minW[i]));
  if (mins.reduce((s, m) => s + m, 0) > room) return null;
  const weights = minutes.map((m) => Math.max(1, m));
  const fixed = new Set<number>();
  for (;;) {
    const freeRoom = room - [...fixed].reduce((s, i) => s + mins[i], 0);
    const freeWeight = weights.reduce((s, w, i) => (fixed.has(i) ? s : s + w), 0);
    const widths = weights.map((w, i) => (fixed.has(i) ? mins[i] : (w / freeWeight) * freeRoom));
    const tooNarrow = widths.findIndex((w, i) => !fixed.has(i) && w < mins[i]);
    if (tooNarrow === -1) return widths;
    fixed.add(tooNarrow);
  }
}

/**
 * The PDF's grid pages: how many harjoitteet each holds (page 1 at most
 * PDF_FIRST_PAGE_DRILLS, later ones PDF_GRID_PAGE_DRILLS) and on which the
 * kit card goes (the last, when it fits; else a page of its own). `fits` tells
 * whether `count` tiles (+ the kit card) fit on grid page `page` (pure: unit-tested).
 */
export function gridPages(
  drills: number,
  kit: boolean,
  fits: (page: number, count: number, withKit: boolean) => boolean,
): { counts: number[]; kitPage: number | null } {
  const counts: number[] = [];
  let left = drills;
  while (left > 0 || counts.length === 0) {
    const cap = counts.length === 0 ? PDF_FIRST_PAGE_DRILLS : PDF_GRID_PAGE_DRILLS;
    const take = Math.min(cap, left);
    counts.push(take);
    left -= take;
  }
  if (!kit) return { counts, kitPage: null };
  const last = counts.length - 1;
  if (fits(last, counts[last], true)) return { counts, kitPage: last };
  counts.push(0);
  return { counts, kitPage: counts.length - 1 };
}

/** One piece of a PDF detail page's two text columns. */
export type DetailPart =
  | { kind: 'paragraph'; text: string }
  | { kind: 'head'; label: string; rule: boolean }
  | { kind: 'point'; text: string }
  | { kind: 'text'; text: string };

/**
 * A PDF detail page's two text columns (phase 1 P): left the instructions and
 * the points, right Helpota / Vaikeuta / Välineet. A heading has a navy rule
 * above it to part it from what is above - never at a column's top: a column
 * starts with its first paragraph or its first heading, not a divider. Pure:
 * unit-tested.
 */
export function detailColumns(
  item: Pick<ShareItem, 'paragraphs' | 'points' | 'pointsHeading' | 'adaptations' | 'equipment'>,
  equipmentLabel: string,
): { left: DetailPart[]; right: DetailPart[] } {
  const left: DetailPart[] = item.paragraphs.map((text) => ({ kind: 'paragraph' as const, text }));
  if (item.points.length > 0) {
    left.push({ kind: 'head', label: item.pointsHeading, rule: left.length > 0 });
    left.push(...item.points.map((text) => ({ kind: 'point' as const, text })));
  }
  const right: DetailPart[] = [];
  const adds = [...item.adaptations, ...(item.equipment.length > 0 ? [{ label: equipmentLabel, text: item.equipment.join(', ') }] : [])];
  for (const a of adds) {
    right.push({ kind: 'head', label: a.label, rule: right.length > 0 }, { kind: 'text', text: a.text });
  }
  return { left, right };
}

function createPdfPainter(P: ReturnType<typeof createPainter>, model: ShareModel, opts: RenderOptions) {
  const { F, widthOf, inkRight, wrap, clampLines, imageOf, text, roundRect, picture, numberTag, phasesBadge, measure } = P.helpers;
  const u = (n: number) => n * PDF_SCALE;
  const PW = PDF_PAGE.w;
  const PH = PDF_PAGE.h;
  const M = u(44);
  const W = PW - M * 2;

  /**
   * `s` in at most `maxLines` lines of `width`, at the largest size from `max`
   * down to `min` (mock px) at which it fits whole; at `min` its last line and
   * any word wider than the box end with "…". Measured with the font actually
   * drawn, so a fallback font (when the share fonts did not load) still never
   * overlaps its neighbours.
   */
  const fitText = (s: string, font: (size: number) => string, width: number, maxLines: number, max: number, min: number, step = 0.5) => {
    const fits = (size: number) => {
      const f = font(u(size));
      return s.split(/\s+/).every((w) => widthOf(w, f) <= width) && wrap(s, f, width).length <= maxLines;
    };
    let size = max;
    while (size > min && !fits(size)) size = Math.max(min, size - step);
    const f = font(u(size));
    measure.font = f;
    const words = s.split(/\s+/).map((w) => (widthOf(w, f) > width ? ellipsize(measure, w, width) : w));
    return { size, font: f, lines: clampLines(words.join(' '), f, width, maxLines) };
  };

  /** The navy band: the team on the left in amber, the big title; on the right the weekday, big date, time and place. */
  const band = (): Block => {
    const wdF = F.d(700, u(18));
    const bigF = F.d(800, u(74), true);
    const tF = F.d(700, u(26));
    const plF = F.b(500, u(14));
    const extra = [model.when.place, ...model.meta.filter((x) => x !== model.lengthText)].filter((x): x is string => !!x);
    const rightW = Math.max(
      widthOf(model.when.weekday, wdF),
      widthOf(model.when.dayMonth, bigF),
      model.when.time ? widthOf(model.when.time, tF) : 0,
      ...extra.map((x) => Math.min(u(260), widthOf(x, plF))),
    );
    const plLines = extra.flatMap((x) => clampLines(x, plF, Math.max(rightW, u(200)), 2));
    const titleW = W - rightW - u(30);
    let size = 104;
    const longest = model.title.split(/\s+/).reduce((a, w) => (w.length > a.length ? w : a), '');
    // As big as the mock-up's, smaller until the longest word fits and the title takes at most two lines.
    while (size > 52 && (widthOf(longest, F.d(800, u(size), true)) > titleW || wrap(model.title, F.d(800, u(size), true), titleW).length > 2)) size -= 4;
    const titleF = F.d(800, u(size), true);
    const titleLines = clampLines(model.title, titleF, titleW, 2);
    const titleLh = u(size * 0.86);
    const teamF = F.d(700, u(17));
    const leftH = u(34) + (model.when.team ? u(17) + u(10) : 0) + titleLines.length * titleLh;
    const rightH = u(30) + u(18) + u(74 * 0.95) + (model.when.time ? u(26 * 1.1) : 0) + u(4) + plLines.length * u(14 * 1.3);
    const h = Math.max(leftH, rightH) + u(46);
    return {
      h,
      draw: (ctx, x, y) => {
        ctx.fillStyle = NAVY;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + PW, y);
        ctx.lineTo(x + PW, y + h * 0.82);
        ctx.lineTo(x, y + h);
        ctx.closePath();
        ctx.fill();
        let yy = y + u(34);
        if (model.when.team) {
          text(ctx, model.when.team, x + M, yy + u(14), teamF, AMBER);
          yy += u(17) + u(10);
        }
        titleLines.forEach((l, i) => text(ctx, l, x + M - u(2), yy + titleLh * i + u(size * 0.78), titleF, '#ffffff'));
        const rx = x + PW - M;
        let ry = y + u(30);
        text(ctx, model.when.weekday, rx, ry + u(15), wdF, BAND_SOFT, 'right');
        ry += u(18);
        text(ctx, model.when.dayMonth, rx, ry + u(62), bigF, AMBER, 'right');
        ry += u(74 * 0.95);
        if (model.when.time) {
          text(ctx, model.when.time, rx, ry + u(23), tF, '#ffffff', 'right');
          ry += u(26 * 1.1);
        }
        ry += u(4);
        plLines.forEach((l, i) => text(ctx, l, rx, ry + u(14 * 1.3) * i + u(14), plF, BAND_SOFT, 'right'));
      },
    };
  };

  /** The running order as a strip of tiles (widths by minutes): time, name and the big number; a bare block pale. */
  const strip = (): Block => {
    const rows = orderRows(model);
    const gap = u(3);
    const clockF = F.d(700, u(18));
    const numF = F.d(800, u(34), true);
    const numRoom = (number: number | undefined) => (number !== undefined ? inkRight(String(number), numF) + u(10) : 0);
    // Each tile at least as wide as its clock time beside its number, and as its name's
    // longest word (at 9.5 px) - measured, so a wider fallback font gets wider tiles.
    const minOf = (r: (typeof rows)[number]) => {
      // Room for the name in two lines at 9.5 px: its longest word, and about half of it.
      const f = F.b(500, u(9.5));
      const words = r.row.label.split(/\s+/).map((x) => widthOf(x, f));
      const half = widthOf(r.row.label, f) * 0.55;
      const forName = Math.min(u(130), Math.max(...words, half)) + u(18) + (r.number !== undefined ? u(22) : 0);
      const forClock = widthOf(r.row.clock, clockF) + u(9) + u(6) + numRoom(r.number);
      return Math.max(u(62), forName, forClock);
    };
    const minW = rows.map(minOf);
    let lines: (typeof rows)[] = [rows];
    const widths = stripWidths(rows.map((r) => r.row.minutes ?? 0), W, gap, minW);
    if (!widths && rows.length > 1) {
      // Too many for one row: two rows.
      const half = Math.ceil(rows.length / 2);
      lines = [rows.slice(0, half), rows.slice(half)];
    }
    const widthsOf = (line: typeof rows) =>
      widths && lines.length === 1
        ? widths
        : (stripWidths(line.map((r) => r.row.minutes ?? 0), W, gap, line.map(minOf)) ??
          line.map(() => (W - gap * (line.length - 1)) / line.length));
    const H = u(72);
    return {
      h: lines.length * H + (lines.length - 1) * gap,
      draw: (ctx, x, y) => {
        lines.forEach((line, li) => {
          const ws = widthsOf(line);
          let cx = x;
          const top = y + li * (H + gap);
          line.forEach(({ row, number }, i) => {
            const w = ws[i];
            ctx.fillStyle = row.muted ? MUTED_BG : NAVY;
            ctx.fillRect(cx, top, w, H);
            const fg = row.muted ? INK_2 : '#ffffff';
            // The clock never runs into the number: smaller when the tile is narrow.
            const numW = numRoom(number);
            const clock = fitText(row.clock, (px) => F.d(700, px), w - u(9) - u(6) - numW, 1, 18, 11);
            text(ctx, clock.lines[0] ?? '', cx + u(9), top + u(7) + u(15), clock.font, fg);
            const nameW = Math.max(u(20), w - u(18) - (number !== undefined ? Math.max(u(22), numW - u(8)) : 0));
            // The name in at most two lines, a little smaller in a narrow tile; no word is broken.
            const name = fitText(row.label, (px) => F.b(500, px), nameW, 2, 11.5, 8.5);
            name.lines.forEach((l, j) =>
              text(ctx, l, cx + u(9), top + u(7) + u(18) + u(5) + u(name.size * 1.2) * j + u(name.size * 0.82), name.font, fg),
            );
            if (number !== undefined) text(ctx, String(number), cx + w - u(7), top + u(4) + u(29), numF, AMBER, 'right');
            cx += w + gap;
          });
        });
      },
    };
  };

  const cellW = (W - u(22)) / 2;

  /** A grid tile at picture height `picH`: the key picture on navy, the number tab, the phase badge, the name and time. */
  const tmF = F.d(700, u(18));
  /** The caption's time column: as wide as the widest "18:40 15 min" on the page, so every name wraps in the same width. */
  const timeColOf = (items: ShareItem[]) => Math.max(0, ...items.map((it) => widthOf(`${it.clock} ${it.minutes} min`, tmF))) + u(14);

  const tile = (item: ShareItem, number: number, picH: number, timeCol = timeColOf([item])): Block => {
    const tmMin = ` ${item.minutes} min`;
    // The name wraps within its own column (never under the time), smaller when it would not fit two lines.
    const name = fitText(item.title, (px) => F.d(700, px), cellW - timeCol, 2, 25, 17);
    const nameLines = name.lines;
    const nameF = name.font;
    const nameLh = u(name.size * 1.05);
    const capH = u(7) + Math.max(u(25 * 1.05), nameLines.length * nameLh) + u(4);
    const descF = F.b(400, u(12));
    return {
      h: picH + capH,
      draw: (ctx, x, y) => {
        ctx.fillStyle = NAVY;
        roundRect(ctx, x, y, cellW, picH, u(4));
        ctx.fill();
        if (item.diagram) {
          const p = fit(diagramAspect(item.diagram.area), cellW, picH);
          picture(ctx, imageOf(item.diagram, keyFrameIndex(item.diagram), SMALL_PX), x + (cellW - p.w) / 2, y + (picH - p.h) / 2, p.w, p.h, u(3));
          const n = frameCount(item.diagram);
          if (n > 1) phasesBadge(ctx, opts.phasesLabel(n), x + cellW - u(8), y + u(8), u(12));
        } else {
          measure.font = descF;
          const ls = clampTexts(measure, [...item.paragraphs, ...item.points], cellW - u(80), Math.max(1, Math.floor((picH - u(20)) / u(16))))
            .flatMap((d) => wrap(d, descF, cellW - u(80)));
          ls.forEach((l, i) => text(ctx, l, x + u(64), y + u(22) + u(16) * i, descF, '#e2e8f0'));
        }
        numberTag(ctx, number, x, y, u(46));
        const base = y + picH + u(7) + u(21);
        nameLines.forEach((l, i) => text(ctx, l, x, base + nameLh * i, nameF, INK));
        text(ctx, tmMin, x + cellW, base, tmF, INK_2, 'right');
        text(ctx, item.clock, x + cellW - widthOf(tmMin, tmF), base, tmF, AMBER_DARK, 'right');
      },
    };
  };

  /** "Mukaan kentälle": a navy-edged box with a tick box per thing. */
  const kit = (): Block => {
    const padX = u(18);
    const padY = u(14);
    const inner = cellW - padX * 2;
    const h3F = F.d(800, u(32), true);
    const pF = F.b(500, u(13));
    const liF = F.b(500, u(14));
    const h3 = wrap(model.labels.kitTitle, h3F, inner);
    const body = wrap(model.labels.kitBody, pF, inner);
    const items = model.equipment.map((e) => wrap(e, liF, inner - u(30)));
    const liLh = u(14 * 1.2);
    const itemsH = items.reduce((sum, l) => sum + l.length * liLh + u(10) + u(1), 0);
    const h = padY + h3.length * u(32) + u(4) + body.length * u(13 * 1.4) + u(12) + itemsH + padY + u(3);
    return {
      h,
      draw: (ctx, x, y) => {
        ctx.strokeStyle = NAVY;
        ctx.lineWidth = u(3);
        roundRect(ctx, x + u(1.5), y + u(1.5), cellW - u(3), h - u(3), u(4));
        ctx.stroke();
        let yy = y + u(3) + padY;
        h3.forEach((l) => {
          text(ctx, l, x + padX + u(3), yy + u(27), h3F, NAVY);
          yy += u(32);
        });
        yy += u(4);
        body.forEach((l) => {
          text(ctx, l, x + padX + u(3), yy + u(13), pF, INK_2);
          yy += u(13 * 1.4);
        });
        yy += u(12);
        for (const ls of items) {
          ctx.fillStyle = RULE;
          ctx.fillRect(x + padX + u(3), yy, inner - u(6), u(1));
          yy += u(1);
          ctx.strokeStyle = NAVY;
          ctx.lineWidth = u(2);
          roundRect(ctx, x + padX + u(4), yy + u(4), u(17), u(17), u(3));
          ctx.stroke();
          ls.forEach((l, i) => text(ctx, l, x + padX + u(33), yy + u(5) + liLh * i + u(12.5), liF, INK));
          yy += ls.length * liLh + u(10);
        }
      },
    };
  };

  /** Tiles two to a row (the kit box in the next free cell), at picture height `picH`. */
  const grid = (drills: { item: ShareItem; number: number }[], withKit: boolean, picH: number): Block => {
    const timeCol = timeColOf(drills.map((d) => d.item));
    const cells: Block[] = drills.map((d) => tile(d.item, d.number, picH, timeCol));
    if (withKit) cells.push(kit());
    const rows: Block[][] = [];
    for (let i = 0; i < cells.length; i += 2) rows.push(cells.slice(i, i + 2));
    const rowGap = u(14);
    const heights = rows.map((r) => Math.max(...r.map((c) => c.h)));
    return {
      h: heights.reduce((sum, h) => sum + h, 0) + Math.max(0, rows.length - 1) * rowGap,
      draw: (ctx, x, y) => {
        let yy = y;
        rows.forEach((r, ri) => {
          r.forEach((c, ci) => c.draw(ctx, x + ci * (cellW + u(22)), yy, cellW));
          yy += heights[ri] + rowGap;
        });
      },
    };
  };

  /** The tallest picture height (mock px) at which the grid fits `room`; null when not even at the smallest. */
  const fitGrid = (drills: { item: ShareItem; number: number }[], withKit: boolean, room: number): number | null => {
    for (let h = PDF_TILE_PIC.max; h >= PDF_TILE_PIC.min; h -= 4) if (grid(drills, withKit, u(h)).h <= room) return u(h);
    return null;
  };

  /** A later page's navy strip: the practice and the day on the left, the team on the right. */
  const dhead = (): Block => {
    const f = F.d(700, u(17));
    const h = u(14 + 17 + 22);
    return {
      h,
      draw: (ctx, x, y) => {
        ctx.fillStyle = NAVY;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + PW, y);
        ctx.lineTo(x + PW, y + h * 0.7);
        ctx.lineTo(x, y + h);
        ctx.closePath();
        ctx.fill();
        const base = y + u(14) + u(14);
        const day = ` ${model.when.weekday} ${model.when.dayMonth}`;
        const right = model.when.team ?? '';
        const room = W - widthOf(right, f) - u(30) - widthOf(day, f);
        measure.font = f;
        const title = widthOf(model.title, f) > room ? ellipsize(measure, model.title, room) : model.title;
        text(ctx, title, x + M, base, f, '#ffffff');
        text(ctx, day, x + M + widthOf(title, f), base, f, AMBER);
        if (right) text(ctx, right, x + PW - M, base, f, '#ffffff', 'right');
      },
    };
  };

  /** A harjoite's page body (mock-up b) at text scale `k` and largest picture height `heroMaxH`. */
  const detail = (item: ShareItem, number: number, k: number, heroMaxH: number): Block & { heroH: number } => {
    const parts: Block[] = [];
    const bigF = F.d(800, u(150 * k), true);
    const numW = inkRight(String(number), bigF) + u(3) + u(18 * k);
    const textW = W - numW;
    const catF = F.d(700, u(16 * k));
    const h1F = F.d(800, u(60 * k), true);
    const metaF = F.d(700, u(22 * k));
    const h1Lines = clampLines(item.title, h1F, textW, 3);
    const metaParts = [item.slot, `${item.minutes} min`, item.players, item.context].filter((x): x is string => !!x);
    const metaRows: string[][] = [[]];
    let mw = 0;
    for (const p of metaParts) {
      const w = widthOf(p, metaF) + u(22 * k);
      if (mw > 0 && mw + w > textW) {
        metaRows.push([]);
        mw = 0;
      }
      metaRows[metaRows.length - 1].push(p);
      mw += w;
    }
    const h1Lh = u(60 * 0.92 * k);
    const rightH = (item.category ? u(16 * k) : 0) + u(6 * k) + h1Lines.length * h1Lh + u(8 * k) + metaRows.length * u(26 * k);
    const numH = u(150 * 0.78 * k);
    const headH = Math.max(rightH, numH);
    parts.push({
      h: u(14) + headH,
      draw: (ctx, x, y) => {
        const bottom = y + u(14) + headH;
        ctx.font = bigF;
        ctx.lineWidth = u(3 * k) * 2;
        ctx.strokeStyle = NAVY;
        ctx.lineJoin = 'round';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.strokeText(String(number), x + u(3), bottom - u(2));
        ctx.fillStyle = AMBER;
        ctx.fillText(String(number), x + u(3), bottom - u(2));
        let yy = bottom - rightH;
        const tx = x + numW;
        if (item.category) {
          text(ctx, item.category, tx, yy + u(13 * k), catF, AMBER_DARK);
          yy += u(16 * k);
        }
        yy += u(6 * k);
        h1Lines.forEach((l, i) => text(ctx, l, tx, yy + h1Lh * i + u(50 * k), h1F, NAVY));
        yy += h1Lines.length * h1Lh + u(8 * k);
        metaRows.forEach((row, ri) => {
          let mx = tx;
          row.forEach((p, i) => {
            text(ctx, p, mx, yy + u(26 * k) * ri + u(19 * k), metaF, i === 0 && ri === 0 ? INK : INK_2);
            mx += widthOf(p, metaF) + u(22 * k);
          });
        });
      },
    });
    let heroH = 0;
    if (item.diagram) {
      const diagram = item.diagram;
      const aspect = diagramAspect(diagram.area);
      // The mock-up: the picture 60 % and the steps 80 % of the page's width.
      const p = fit(aspect, PW * 0.6, heroMaxH);
      heroH = p.h;
      parts.push({ h: u(20), draw: () => undefined }, {
        h: p.h,
        draw: (ctx, x, y) => picture(ctx, imageOf(diagram, keyFrameIndex(diagram), BIG_PX), x + (W - p.w) / 2, y, p.w, p.h, u(4)),
      });
      const n = frameCount(diagram);
      if (n > 1) {
        const stepsW = Math.min(W, PW * 0.8);
        const gap = u(12);
        const s = stepsLayout(n, stepsW, aspect, gap);
        const capF = F.d(700, u(15 * k));
        const numF = F.d(800, u(19 * k), true);
        const rowsN = Math.ceil(n / s.cols);
        const rowH = s.h + u(5) + u(19 * k);
        parts.push({ h: u(12), draw: () => undefined }, {
          h: rowsN * rowH + (rowsN - 1) * gap,
          draw: (ctx, x, y) => {
            const left = x + (W - stepsW) / 2;
            for (let i = 0; i < n; i++) {
              const cx = left + (i % s.cols) * (s.w + gap);
              const cy = y + Math.floor(i / s.cols) * (rowH + gap);
              picture(ctx, imageOf(diagram, i, SMALL_PX), cx, cy, s.w, s.h, u(3));
              text(ctx, `${i + 1}.`, cx, cy + s.h + u(5) + u(16 * k), numF, NAVY);
              text(ctx, model.labels.phase, cx + widthOf(`${i + 1}.`, numF) + u(4), cy + s.h + u(5) + u(16 * k), capF, INK_2);
            }
          },
        });
      }
    }
    // Two columns: the instructions and the points; Helpota / Vaikeuta / Välineet.
    const colGap = u(26);
    const leftW = ((W - colGap) * 1.25) / 2.25;
    const rightW = W - colGap - leftW;
    /** A section heading in a column: a navy rule above it, except at the column's top (P: a column starts with its heading). */
    const head = (label: string, w: number, rule: boolean): Block => {
      const f = F.d(800, u(22 * k), true);
      const top = rule ? u(14 * k) : 0;
      const ruleH = rule ? u(3) + u(8 * k) : 0;
      const ls = wrap(label, f, w);
      return {
        h: top + ruleH + ls.length * u(22 * k) + u(6 * k),
        draw: (ctx, x, y) => {
          if (rule) {
            ctx.fillStyle = NAVY;
            ctx.fillRect(x, y + top, w, u(3));
          }
          ls.forEach((l, i) => text(ctx, l, x, y + top + ruleH + u(22 * k) * i + u(18 * k), f, NAVY));
        },
      };
    };
    const descF = F.b(400, u(14.5 * k));
    const descLh = u(14.5 * 1.5 * k);
    const liF = F.b(500, u(14 * k));
    const liLh = u(14 * 1.4 * k);
    const adjF = F.b(400, u(14 * k));
    const adjLh = u(14 * 1.45 * k);
    const cols = detailColumns(item, model.labels.equipment);
    const columnBlocks = (parts: readonly DetailPart[], w: number): Block[] =>
      parts.map((part, i): Block => {
        switch (part.kind) {
          case 'head':
            return head(part.label, w, part.rule);
          case 'paragraph':
            return P.helpers.stack([
              ...(i > 0 && parts[i - 1].kind === 'paragraph' ? [{ h: u(8 * k), draw: () => undefined }] : []),
              P.helpers.lines(wrap(part.text, descF, w), descF, INK, descLh),
            ]);
          case 'text':
            return P.helpers.lines(wrap(part.text, adjF, w), adjF, INK, adjLh);
          case 'point': {
            const ls = wrap(part.text, liF, w - u(18));
            return {
              h: ls.length * liLh + u(4 * k),
              draw: (ctx, x, y) => {
                ctx.fillStyle = AMBER;
                const s = u(9 * k);
                const top = y + u(5 * k);
                ctx.beginPath();
                ctx.moveTo(x + s * 0.2, top);
                ctx.lineTo(x + s * 1.2, top);
                ctx.lineTo(x + s, top + s);
                ctx.lineTo(x, top + s);
                ctx.closePath();
                ctx.fill();
                ls.forEach((l, j) => text(ctx, l, x + u(18), y + liLh * j + liLh * 0.72, liF, INK));
              },
            };
          }
        }
      });
    const left = columnBlocks(cols.left, leftW);
    const right = columnBlocks(cols.right, rightW);
    const L = P.helpers.stack(left);
    const R = P.helpers.stack(right);
    if (left.length || right.length) {
      parts.push({ h: u(14), draw: () => undefined }, {
        h: Math.max(L.h, R.h),
        draw: (ctx, x, y) => {
          L.draw(ctx, x, y, leftW);
          R.draw(ctx, x + leftW + colGap, y, rightW);
        },
      });
    }
    return { ...P.helpers.stack(parts), heroH };
  };

  /** A harjoite drawn to fit `room`: a smaller picture (to half), then smaller text (to 80 %), then its longest texts cut with "…". */
  const fitDetail = (item: ShareItem, number: number, room: number): Block => {
    const heroMax = u(420);
    let k = 1;
    let heroMaxH = heroMax;
    let block = detail(item, number, k, heroMaxH);
    if (block.h > room && block.heroH > 0) {
      heroMaxH = Math.max(heroMax / 2, block.heroH - (block.h - room));
      block = detail(item, number, k, heroMaxH);
    }
    for (let i = 1; i <= 6 && block.h > room; i++) {
      k = 1 - (0.2 * i) / 6;
      heroMaxH = Math.min(heroMaxH, heroMax / 2);
      block = detail(item, number, k, heroMaxH);
    }
    let it = item;
    for (let pass = 0; pass < 24 && block.h > room; pass++) {
      measure.font = F.b(400, u(14.5 * k));
      const lw = ((W - u(26)) * 1.25) / 2.25;
      const count = (texts: readonly string[], w: number) => texts.reduce((s, t) => s + wrapText(measure, t, w).length, 0);
      const need = Math.ceil((block.h - room) / u(14.5 * 1.5 * k)) + 1;
      const pl = count(it.paragraphs, lw);
      const ptl = count(it.points, lw - u(18));
      const al = count(
        it.adaptations.map((a) => a.text),
        W - u(26) - lw,
      );
      if (pl > 2) it = { ...it, paragraphs: clampTexts(measure, it.paragraphs, lw, Math.max(2, pl - need)) };
      else if (ptl > 2) it = { ...it, points: clampTexts(measure, it.points, lw - u(18), Math.max(2, ptl - need)) };
      else if (al > 1) {
        const texts = clampTexts(
          measure,
          it.adaptations.map((a) => a.text),
          W - u(26) - lw,
          Math.max(1, al - need),
        );
        it = { ...it, adaptations: it.adaptations.slice(0, texts.length).map((a, i) => ({ ...a, text: texts[i] })) };
      } else break;
      block = detail(it, number, k, heroMaxH);
    }
    return block;
  };

  /** The footer (mock-up): the MatchOps mark and "Tehty MatchOpsilla" left, the page right. */
  const footer = (ctx: Ctx, right: string | null) => {
    const f = F.b(600, u(13));
    const base = PH - u(22) - u(4);
    ctx.beginPath();
    ctx.arc(M + u(11), base - u(4.5), u(11), 0, Math.PI * 2);
    ctx.fillStyle = AMBER;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(M + u(11), base - u(4.5), u(5), 0, Math.PI * 2);
    ctx.fillStyle = NAVY;
    ctx.fill();
    text(ctx, model.labels.footer, M + u(30), base, f, INK_2);
    if (right) text(ctx, right, PW - M, base, f, INK_2, 'right');
  };
  const FOOT_TOP = PH - u(22 + 13 + 16);

  return { u, M, W, band, strip, grid, fitGrid, dhead, fitDetail, footer, FOOT_TOP };
}

/**
 * The PDF's pages one at a time (release review T12): each page is drawn,
 * encoded and released by the caller before the next. The whole layout (and
 * so the page count) is done first.
 *
 * Page 1 (mock-up ottelulehti-a) holds the whole practice: the band, the
 * running order as a strip, every harjoite's picture in a two-column grid
 * (sized to fit) and "Mukaan kentälle" in the free cell. More than
 * PDF_FIRST_PAGE_DRILLS harjoitteet continue in the same grid on the next
 * page. Then (with Ryhmissä) who leads where and the groups; then one
 * harjoite a page (mock-up ottelulehti-b).
 */
export function* sharePageCanvases(model: ShareModel, opts: RenderOptions): Generator<HTMLCanvasElement, void, undefined> {
  const P = createPainter(opts);
  const D = createPdfPainter(P, model, opts);
  const { u, M, W } = D;
  const PW = PDF_PAGE.w;
  const PH = PDF_PAGE.h;
  const drills = numberedDrills(model);
  const band = D.band();
  const strip = D.strip();
  const dhead = D.dhead();
  const topOf = (page: number) => (page === 0 ? band.h + u(20) + strip.h + u(18) : dhead.h + u(18));
  const room = (page: number) => D.FOOT_TOP - topOf(page);

  // The grid pages: page 1 up to 6 harjoitteet, then up to 8 a page; the kit box last.
  const withKit = model.equipment.length > 0;
  const slice = (page: number, counts: number[]) => {
    const start = counts.slice(0, page).reduce((s, n) => s + n, 0);
    return drills.slice(start, start + counts[page]);
  };
  const plan = gridPages(drills.length, withKit, (page, count, kit) => {
    const start = page === 0 ? 0 : PDF_FIRST_PAGE_DRILLS + (page - 1) * PDF_GRID_PAGE_DRILLS;
    return D.fitGrid(drills.slice(start, start + count), kit, room(page)) !== null;
  });
  const counts = plan.counts;

  type Page = (ctx: CanvasRenderingContext2D) => void;
  const pages: Page[] = [];
  counts.forEach((_, page) => {
    const these = slice(page, counts);
    const kit = plan.kitPage === page;
    const picH = D.fitGrid(these, kit, room(page)) ?? u(PDF_TILE_PIC.min);
    const grid = D.grid(these, kit, picH);
    pages.push((ctx) => {
      if (page === 0) {
        band.draw(ctx, 0, 0, PW);
        strip.draw(ctx, M, band.h + u(20), W);
      } else dhead.draw(ctx, 0, 0, PW);
      grid.draw(ctx, M, topOf(page), W);
    });
  });

  // Ryhmissä (hidden for now, #20): who leads where and the groups, flowed whole onto pages.
  const extra: Block[] = [];
  for (const s of model.sections) if (s.kind === 'part') extra.push(P.partBlock(s, W));
  extra.push(...P.groupsBlocks(model, W));
  if (extra.length) {
    const flow = paginateBlocks(extra, { top: () => dhead.h + u(18), bottom: D.FOOT_TOP, gap: u(14) });
    for (let p = 0; p < flow.pages; p++) {
      pages.push((ctx) => {
        dhead.draw(ctx, 0, 0, PW);
        for (const pl of flow.placements) if (pl.page === p) extra[pl.index].draw(ctx, M, pl.y, W);
      });
    }
  }

  // Then one harjoite a page.
  for (const { item, number } of drills) {
    pages.push((ctx) => {
      dhead.draw(ctx, 0, 0, PW);
      const top = dhead.h;
      const r = D.FOOT_TOP - top - u(10);
      const block = D.fitDetail(item, number, r);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, top, PW, r);
      ctx.clip();
      block.draw(ctx, M, top, W);
      ctx.restore();
    });
  }

  for (let p = 0; p < pages.length; p++) {
    const { canvas, ctx } = newCanvas(PW, PH);
    pages[p](ctx);
    D.footer(ctx, pages.length > 1 ? opts.pageLabel(p + 1, pages.length) : null);
    yield canvas;
  }
}

/** Every PDF page at once (tests; the app uses the generator). */
export function renderSharePages(model: ShareModel, opts: RenderOptions): HTMLCanvasElement[] {
  return [...sharePageCanvases(model, opts)];
}

// --- The phone images -----------------------------------------------------------------------

export interface PhoneImage {
  canvas: HTMLCanvasElement;
  /** What it shows ("Yleiskuva" / the harjoite's name): the file name is made from it. */
  label: string;
}

/**
 * The phone images one at a time (T12: drawn, encoded and released before
 * the next): the overview first, then one image per harjoite, each as tall
 * as its content (at most PHONE_MAX_H; a longer harjoite is drawn smaller and
 * its longest texts end with "…", never split).
 */
export function* phoneImageCanvases(model: ShareModel, opts: RenderOptions): Generator<PhoneImage, void, undefined> {
  const { w: PW, margin: m } = SHARE_PAGE;
  const W = PW - m * 2;
  const P = createPainter(opts);
  const drills = numberedDrills(model);
  const right = model.when.team;

  {
    const band = P.band(model, PW, m);
    const blocks = overviewBlocks(P, model, W);
    const contentH = blocks.reduce((s, b) => s + b.gapBefore + b.block.h, 0);
    const height = band.h + contentH + 40 + P.FOOTER_H;
    const { canvas, ctx } = newCanvas(PW, height);
    band.draw(ctx, 0, 0, PW);
    let y = band.h;
    for (const b of blocks) {
      y += b.gapBefore;
      b.block.draw(ctx, m, y, W);
      y += b.block.h;
    }
    P.drawFooter(ctx, model, PW, height, m, model.when.team ?? model.lengthText);
    yield { canvas, label: model.labels.overview };
  }

  for (const { item, number } of drills) {
    const strip = P.detailStrip(model, `${number} / ${drills.length}`, PW, m);
    const maxBody = PHONE_MAX_H - strip.h - 40 - P.FOOTER_H;
    const block = P.fitDetail(model, item, { W, k: 1, heroMaxH: 1150, number, total: drills.length, strip: null }, maxBody);
    const bodyH = Math.min(block.h, maxBody);
    const height = strip.h + bodyH + 40 + P.FOOTER_H;
    const { canvas, ctx } = newCanvas(PW, height);
    strip.draw(ctx, 0, 0, PW);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, strip.h, PW, bodyH + 4);
    ctx.clip();
    block.draw(ctx, m, strip.h, W);
    ctx.restore();
    P.drawFooter(ctx, model, PW, height, m, right);
    yield { canvas, label: item.title };
  }
}
