/**
 * Draw a shared practice (shareModel.ts) as pages on canvases (#8):
 * - print: A4 landscape (200 dpi), two columns, for the PDF;
 * - phone: portrait 1080 px wide, one column, one image per screen-height
 *   chunk (the last one cut to its content), big type to read at a glance
 *   on the field.
 *
 * One layout engine for both: the content becomes small "atoms" (a heading,
 * a line of text, a diagram, a table row) that flow down the columns and
 * onto the next page; a heading never ends a column (keep-with-next). The
 * first page opens with the title band; every page has the MatchOps footer
 * and its number. Light background and dark ink: readable in sunlight and
 * on paper. No club logos or branding (#8): MatchOps only.
 */

import { diagramAtFrame, frameCount } from './diagram';
import type { DrillDiagram } from './types';
import type { ShareItem, ShareModel, ShareTable } from './shareModel';

export type ShareFormat = 'print' | 'phone';

interface Spec {
  w: number;
  h: number;
  margin: number;
  cols: number;
  gap: number;
  /** Body text size (px). */
  base: number;
  /** A diagram's largest width / height (px). */
  diagramMaxW: number;
  diagramMaxH: number;
}

export const SHARE_SPECS: Record<ShareFormat, Spec> = {
  // A4 landscape at 200 dpi: 297 x 210 mm.
  print: { w: 2339, h: 1654, margin: 100, cols: 2, gap: 90, base: 30, diagramMaxW: 760, diagramMaxH: 560 },
  // A phone screen's shape (9:16) at 1080 px.
  phone: { w: 1080, h: 1920, margin: 56, cols: 1, gap: 0, base: 40, diagramMaxW: 968, diagramMaxH: 900 },
};

const INK = '#0f172a';
const INK_2 = '#334155';
const INK_3 = '#64748b';
const RULE = '#cbd5e1';
const ACCENT = '#b45309';
const BAND = '#0f172a';
const BAND_ACCENT = '#ffb224';
const ZEBRA = '#f1f5f9';

export interface DiagramImage {
  image: CanvasImageSource;
  /** The picture's aspect (width / height). */
  aspect: number;
}

export interface RenderOptions {
  /** A diagram drawn ready (sharePractice renders them with the board). */
  diagramImage: (diagram: DrillDiagram) => DiagramImage | null;
  /** Font families (resolved next/font names); fall back to the system's. */
  fonts?: { body?: string; display?: string };
  /** "Page {{n}} / {{total}}" */
  pageLabel: (n: number, total: number) => string;
}

/** What pagination needs to know of an atom (no drawing). */
export interface LayoutAtom {
  h: number;
  keepWithNext?: boolean;
  /** Only space: dropped at the top or the end of a column. */
  spacer?: boolean;
  /**
   * Atoms of one harjoite share a group: a group that fits in an empty column
   * never breaks across columns or pages (design review S1: the points stay
   * with their drill). A group taller than a whole column still breaks.
   */
  group?: number;
}

interface Atom extends LayoutAtom {
  draw: (ctx: CanvasRenderingContext2D, x: number, y: number, w: number) => void;
}

export interface Placement {
  /** Index into the atoms; dropped spacers are not placed. */
  index: number;
  page: number;
  col: number;
  y: number;
}

/**
 * Flow the atoms into columns and pages. Pure: unit-tested.
 * `colTop(page)` is where a column starts on that page (the first page has
 * the title band); `bottom` is where every column ends.
 */
export function paginateAtoms(
  atoms: readonly LayoutAtom[],
  layout: { cols: number; colTop: (page: number) => number; bottom: number },
): { placements: Placement[]; pages: number; pageBottoms: number[] } {
  const { cols, colTop, bottom } = layout;
  const placements: Placement[] = [];
  const pageBottoms: number[] = [];
  let page = 0;
  let col = 0;
  let y = colTop(0);
  const advance = () => {
    col += 1;
    if (col >= cols) {
      col = 0;
      page += 1;
    }
    y = colTop(page);
  };
  /** The height of a full column after the current one. */
  const nextColumnRoom = () => bottom - colTop(col + 1 >= cols ? page + 1 : page);
  for (let i = 0; i < atoms.length; i++) {
    const atom = atoms[i];
    const columnEmpty = y === colTop(page);
    if (atom.spacer && (columnEmpty || atom.h > bottom - y)) continue;
    // The first atom of a harjoite: move the whole harjoite on when it does not fit here
    // but would fit in a fresh column.
    if (atom.group !== undefined && atoms[i - 1]?.group !== atom.group && !columnEmpty) {
      let groupH = 0;
      for (let j = i; j < atoms.length && atoms[j].group === atom.group; j++) {
        // Trailing space may fall off the column end: it does not have to fit.
        const trailing = atoms.slice(j).every((a) => a.group !== atom.group || a.spacer);
        if (!trailing) groupH += atoms[j].h;
      }
      if (groupH > bottom - y && groupH <= nextColumnRoom()) {
        advance();
        placements.push({ index: i, page, col, y });
        y += atom.h;
        pageBottoms[page] = Math.max(pageBottoms[page] ?? 0, y);
        continue;
      }
    }
    // Keep-with-next: the atom and the chain that follows it must fit together.
    let need = atom.h;
    for (let j = i; atoms[j]?.keepWithNext && atoms[j + 1]; j++) need += atoms[j + 1].h;
    if (need > bottom - y && !columnEmpty) advance();
    placements.push({ index: i, page, col, y });
    y += atom.h;
    pageBottoms[page] = Math.max(pageBottoms[page] ?? 0, y);
  }
  return { placements, pages: page + 1, pageBottoms };
}

const font = (weight: number, size: number, family: string) => `${weight} ${Math.round(size)}px ${family}`;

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

/** Break text into lines that fit `width` (words; a word longer than the line is cut by characters). */
export function wrapText(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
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

/**
 * Lay out and draw the pages. Returns one canvas per page (the phone's last
 * page cut to its content).
 */
export function renderSharePages(model: ShareModel, format: ShareFormat, opts: RenderOptions): HTMLCanvasElement[] {
  return [...sharePageCanvases(model, format, opts)];
}

/**
 * The pages one at a time (release review T12): each A4 page canvas is ~15 MB
 * of pixels, so the caller encodes and releases a page before the next one is
 * drawn instead of holding them all. Layout (and so the page count) is done
 * before the first page is yielded.
 */
export function* sharePageCanvases(model: ShareModel, format: ShareFormat, opts: RenderOptions): Generator<HTMLCanvasElement, void, undefined> {
  const spec = SHARE_SPECS[format];
  const body = opts.fonts?.body || 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const display = opts.fonts?.display || body;
  const B = spec.base;
  const line = Math.round(B * 1.34);
  const colW = Math.floor((spec.w - spec.margin * 2 - spec.gap * (spec.cols - 1)) / spec.cols);
  const fullW = spec.w - spec.margin * 2;

  const measure = document.createElement('canvas').getContext('2d');
  if (!measure) throw new Error('Canvas is not available');

  // --- Atoms -----------------------------------------------------------------

  const spacer = (h: number): Atom => ({ h, spacer: true, draw: () => undefined });

  /** A paragraph up to this many lines moves on whole rather than end a page mid-sentence (S2). */
  const WHOLE_LINES_MAX = 8;

  /**
   * Wrapped text, one atom per line (so a long text can continue in the next
   * column). `whole`: a short paragraph's lines stay together - a phone image
   * used to end in the middle of a sentence (S2).
   */
  const textAtoms = (
    text: string,
    f: string,
    color: string,
    lh: number,
    width: number,
    { indent = 0, bullet, keep = false, whole = false }: { indent?: number; bullet?: string; keep?: boolean; whole?: boolean } = {},
  ): Atom[] => {
    measure.font = f;
    const lines = wrapText(measure, text, width - indent);
    const together = whole && lines.length <= WHOLE_LINES_MAX;
    return lines.map((l, i) => ({
      h: lh,
      keepWithNext: keep || (together && i < lines.length - 1),
      draw: (ctx, x, y) => {
        ctx.font = f;
        ctx.fillStyle = color;
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        if (bullet && i === 0) ctx.fillText(bullet, x, y + lh / 2);
        ctx.fillText(l, x + indent, y + lh / 2);
      },
    }));
  };

  /** A harjoite's head: clock, title (wrapped) and minutes; a rule above. */
  const itemHead = (item: ShareItem, width: number): Atom[] => {
    const clockF = font(800, B * 1.05, display);
    const titleF = font(800, B * 1.3, display);
    measure.font = clockF;
    const clockW = measure.measureText(item.clock).width + B * 0.7;
    const minutesText = `${item.minutes} min`;
    const minF = font(700, B * 0.95, body);
    measure.font = minF;
    const minW = measure.measureText(minutesText).width + B * 0.6;
    measure.font = titleF;
    const titleLines = wrapText(measure, item.title, width - clockW - minW);
    const titleLh = Math.round(B * 1.5);
    const top = Math.round(B * 0.6);
    const h = top + titleLines.length * titleLh + Math.round(B * 0.2);
    return [
      {
        h,
        keepWithNext: true,
        draw: (ctx, x, y, w) => {
          ctx.strokeStyle = RULE;
          ctx.lineWidth = Math.max(2, B / 12);
          ctx.beginPath();
          ctx.moveTo(x, y + top * 0.35);
          ctx.lineTo(x + w, y + top * 0.35);
          ctx.stroke();
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          ctx.font = clockF;
          ctx.fillStyle = ACCENT;
          ctx.fillText(item.clock, x, y + top + titleLh / 2);
          ctx.font = titleF;
          ctx.fillStyle = INK;
          titleLines.forEach((l, i) => ctx.fillText(l, x + clockW, y + top + titleLh * i + titleLh / 2));
          ctx.font = minF;
          ctx.fillStyle = INK_2;
          ctx.textAlign = 'right';
          ctx.fillText(minutesText, x + w, y + top + titleLh / 2);
        },
      },
    ];
  };

  /** A picture's rounded corners (clip). */
  const roundRect = (ctx: CanvasRenderingContext2D, left: number, top: number, w: number, h: number, r: number) => {
    ctx.beginPath();
    ctx.moveTo(left + r, top);
    ctx.arcTo(left + w, top, left + w, top + h, r);
    ctx.arcTo(left + w, top + h, left, top + h, r);
    ctx.arcTo(left, top + h, left, top, r);
    ctx.arcTo(left, top, left + w, top, r);
    ctx.closePath();
  };

  /** A phased drill (#33): its frames as small numbered pictures in a row, 1 → 2 → 3. */
  const framesAtom = (diagram: DrillDiagram, width: number): Atom | null => {
    const n = frameCount(diagram);
    const images = Array.from({ length: n }, (_, k) => opts.diagramImage(diagramAtFrame(diagram, k)));
    if (images.some((img) => !img)) return null;
    const imgs = images as DiagramImage[];
    const gap = Math.round(B * 1.2);
    const { w, h, lefts } = framesRowLayout(n, width, imgs[0].aspect, spec.diagramMaxW * 1.25, spec.diagramMaxH, gap);
    const pad = Math.round(B * 0.35);
    const badge = Math.round(B * 0.62);
    return {
      h: Math.round(h) + pad * 2,
      draw: (ctx, x, y) => {
        const top = y + pad;
        imgs.forEach((img, i) => {
          const left = x + lefts[i];
          ctx.save();
          roundRect(ctx, left, top, w, h, Math.round(B * 0.3));
          ctx.clip();
          ctx.drawImage(img.image, left, top, w, h);
          ctx.restore();
          // The frame's number on the picture's corner.
          const cx = left + badge + Math.round(B * 0.2);
          const cy = top + badge + Math.round(B * 0.2);
          ctx.beginPath();
          ctx.arc(cx, cy, badge, 0, Math.PI * 2);
          ctx.fillStyle = BAND;
          ctx.fill();
          ctx.lineWidth = Math.max(2, B * 0.08);
          ctx.strokeStyle = '#ffffff';
          ctx.stroke();
          ctx.font = font(800, badge * 1.15, body);
          ctx.fillStyle = '#ffffff';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(i + 1), cx, cy + 1);
          if (i < n - 1) {
            ctx.font = font(800, B * 1.1, body);
            ctx.fillStyle = INK_3;
            ctx.fillText('→', left + w + gap / 2, top + h / 2);
          }
        });
      },
    };
  };

  const diagramAtom = (diagram: DrillDiagram, width: number): Atom | null => {
    if (frameCount(diagram) > 1) {
      const row = framesAtom(diagram, width);
      if (row) return row;
    }
    const img = opts.diagramImage(diagramAtFrame(diagram, 0));
    if (!img) return null;
    let w = Math.min(width, spec.diagramMaxW);
    let h = w / img.aspect;
    if (h > spec.diagramMaxH) {
      h = spec.diagramMaxH;
      w = h * img.aspect;
    }
    const pad = Math.round(B * 0.35);
    return {
      h: Math.round(h) + pad * 2,
      draw: (ctx, x, y, colWidth) => {
        const left = x + (colWidth - w) / 2;
        ctx.save();
        const r = Math.round(B * 0.4);
        ctx.beginPath();
        ctx.moveTo(left + r, y + pad);
        ctx.arcTo(left + w, y + pad, left + w, y + pad + h, r);
        ctx.arcTo(left + w, y + pad + h, left, y + pad + h, r);
        ctx.arcTo(left, y + pad + h, left, y + pad, r);
        ctx.arcTo(left, y + pad, left + w, y + pad, r);
        ctx.closePath();
        ctx.clip();
        ctx.drawImage(img.image, left, y + pad, w, h);
        ctx.restore();
      },
    };
  };

  const itemAtoms = (item: ShareItem, width: number): Atom[] => {
    const atoms: Atom[] = [...itemHead(item, width)];
    if (item.context) atoms.push(...textAtoms(item.context, font(700, B * 0.95, body), ACCENT, line, width, { keep: true }));
    if (item.diagram) {
      const d = diagramAtom(item.diagram, width);
      if (d) atoms.push(d);
    }
    for (const p of item.paragraphs) {
      atoms.push(...textAtoms(p, font(400, B, body), INK, line, width, { whole: true }));
      atoms.push(spacer(Math.round(B * 0.45)));
    }
    if (item.points.length > 0) {
      atoms.push(...textAtoms(item.pointsHeading, font(800, B * 0.92, body), INK_2, line, width, { keep: true }));
      for (const point of item.points) {
        atoms.push(...textAtoms(point, font(400, B, body), INK, line, width, { indent: B * 1.1, bullet: '•', whole: true }));
      }
    }
    // Helpota / Vaikeuta (#31): a small heading kept with its text.
    for (const adapt of item.adaptations) {
      atoms.push(spacer(Math.round(B * 0.3)));
      atoms.push(...textAtoms(adapt.label, font(800, B * 0.92, body), INK_2, line, width, { keep: true }));
      atoms.push(...textAtoms(adapt.text, font(400, B, body), INK, line, width, { whole: true }));
    }
    atoms.push(spacer(Math.round(B * 0.8)));
    return atoms;
  };

  /** A table, one atom per row; the header row stays with the first row. */
  const tableAtoms = (table: ShareTable, width: number): Atom[] => {
    const n = table.columns.length;
    const first = Math.min(width * 0.22, B * 4.2);
    const colWidths = [first, ...Array.from({ length: n - 1 }, () => (width - first) / Math.max(1, n - 1))];
    const cellPad = Math.round(B * 0.3);
    const fs = n > 4 ? B * 0.82 : B * 0.92;
    const lh = Math.round(fs * 1.3);
    const rowAtom = (cells: string[], head: boolean, zebra: boolean): Atom => {
      const f = font(head ? 800 : 500, fs, body);
      measure.font = f;
      const wrapped = cells.map((c, i) => wrapText(measure, c, colWidths[i] - cellPad * 2));
      const h = Math.max(...wrapped.map((l) => l.length)) * lh + cellPad * 2;
      return {
        h,
        keepWithNext: head,
        draw: (ctx, x, y) => {
          if (head || zebra) {
            ctx.fillStyle = head ? '#e2e8f0' : ZEBRA;
            ctx.fillRect(x, y, width, h);
          }
          ctx.font = f;
          ctx.fillStyle = head ? INK : INK_2;
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          let cx = x;
          wrapped.forEach((lines, i) => {
            lines.forEach((l, j) => ctx.fillText(l, cx + cellPad, y + cellPad + lh * j + lh / 2));
            cx += colWidths[i];
          });
          ctx.strokeStyle = RULE;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(x, y + h);
          ctx.lineTo(x + width, y + h);
          ctx.stroke();
        },
      };
    };
    return [rowAtom(table.columns, true, false), ...table.rows.map((r, i) => rowAtom(r, false, i % 2 === 1)), spacer(Math.round(B * 0.6))];
  };

  const sectionHeading = (text: string, width: number): Atom[] => [
    spacer(Math.round(B * 0.4)),
    ...textAtoms(text, font(800, B * 1.15, display), INK, Math.round(B * 1.5), width, { keep: true }),
  ];

  const atoms: Atom[] = [];
  let groupId = 0;
  /** One harjoite's atoms, kept together on the page (S1). */
  const pushItem = (list: Atom[]) => {
    groupId += 1;
    const group = groupId;
    atoms.push(...list.map((a) => ({ ...a, group })));
  };
  // Timeline
  if (model.timeline.length > 0) {
    atoms.push(...sectionHeading(model.labels.timeline, colW));
    const clockF = font(800, B, body);
    measure.font = clockF;
    const clockW = Math.max(...model.timeline.map((x) => measure.measureText(x.clock).width)) + B * 0.8;
    for (const row of model.timeline) {
      const labelF = font(500, B, body);
      measure.font = labelF;
      const lines = wrapText(measure, row.label, colW - clockW);
      atoms.push({
        h: lines.length * line,
        draw: (ctx, x, y) => {
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          ctx.font = clockF;
          ctx.fillStyle = ACCENT;
          ctx.fillText(row.clock, x, y + line / 2);
          ctx.font = labelF;
          ctx.fillStyle = INK;
          lines.forEach((l, i) => ctx.fillText(l, x + clockW, y + line * i + line / 2));
        },
      });
    }
    atoms.push(spacer(Math.round(B * 0.8)));
  }
  // The harjoitteet in order
  for (const s of model.sections) {
    if (s.kind === 'item') {
      pushItem(itemAtoms(s.item, colW));
      continue;
    }
    atoms.push(...sectionHeading(s.heading, colW));
    atoms.push(...textAtoms(s.how, font(500, B * 0.95, body), INK_2, line, colW, { keep: true }));
    atoms.push(spacer(Math.round(B * 0.3)));
    if (s.leads) atoms.push(...tableAtoms(s.leads, colW));
    for (const item of s.items) pushItem(itemAtoms(item, colW));
  }
  // The groups
  if (model.groupSets.length > 0) {
    atoms.push(...sectionHeading(model.labels.groups, colW));
    for (const set of model.groupSets) {
      if (set.title) atoms.push(...textAtoms(set.title, font(700, B * 0.95, body), INK_2, line, colW, { keep: true }));
      for (const g of set.groups) {
        const head = g.coaches ? `${g.name} · ${g.coaches}` : g.name;
        atoms.push(...textAtoms(head, font(800, B, body), INK, line, colW, { keep: true }));
        atoms.push(...textAtoms(g.players.join(', ') || '–', font(400, B * 0.95, body), INK_2, line, colW, { indent: B * 0.6 }));
        atoms.push(spacer(Math.round(B * 0.4)));
      }
    }
  }

  // --- The first page's title band ---------------------------------------------

  const bandTitleF = font(800, B * (format === 'phone' ? 1.6 : 1.9), display);
  const bandSubF = font(600, B * 0.95, body);
  measure.font = bandTitleF;
  const titleLines = wrapText(measure, model.title, fullW);
  measure.font = bandSubF;
  const subLines = wrapText(measure, [model.subtitle, ...model.meta].join('\n'), fullW);
  const titleLh = Math.round(B * (format === 'phone' ? 2 : 2.3));
  const bandPad = Math.round(B * 0.9);
  const bandH = bandPad * 2 + titleLines.length * titleLh + subLines.length * line;

  const footerH = Math.round(B * 2);
  const top = spec.margin;
  const bottom = spec.h - spec.margin * 0.6 - footerH;
  const runningH = Math.round(B * 1.6);

  // --- Pagination ----------------------------------------------------------------

  const colTop = (p: number) => (p === 0 ? bandH + Math.round(B * 0.8) : top + runningH);
  const flow = paginateAtoms(atoms, { cols: spec.cols, colTop, bottom });
  const placed = flow.placements.map((p) => ({ ...p, atom: atoms[p.index] }));
  const pageBottoms = flow.pageBottoms;
  const pages = flow.pages;

  // --- Drawing -----------------------------------------------------------------------

  for (let p = 0; p < pages; p++) {
    const canvas = document.createElement('canvas');
    canvas.width = spec.w;
    const contentBottom = (pageBottoms[p] ?? colTop(p)) + Math.round(B * 0.6);
    // The phone's last page ends with its content (no screen of white below).
    const height = format === 'phone' && p === pages - 1 ? Math.min(spec.h, Math.max(Math.round(spec.h * 0.35), contentBottom + footerH + spec.margin * 0.6)) : spec.h;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is not available');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, spec.w, height);

    if (p === 0) {
      ctx.fillStyle = BAND;
      ctx.fillRect(0, 0, spec.w, bandH);
      ctx.fillStyle = BAND_ACCENT;
      ctx.fillRect(0, bandH - Math.round(B * 0.18), spec.w, Math.round(B * 0.18));
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.font = bandTitleF;
      ctx.fillStyle = '#ffffff';
      titleLines.forEach((l, i) => ctx.fillText(l, spec.margin, bandPad + titleLh * i + titleLh / 2));
      ctx.font = bandSubF;
      ctx.fillStyle = '#e2e8f0';
      subLines.forEach((l, i) => ctx.fillText(l, spec.margin, bandPad + titleLines.length * titleLh + line * i + line / 2));
    } else {
      ctx.font = font(700, B * 0.85, body);
      ctx.fillStyle = INK_3;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      measure.font = ctx.font;
      // The title and as much of the date line as fits, whole parts only.
      let running = model.title;
      for (const part of model.subtitle.split(' · ')) {
        const next = `${running} · ${part}`;
        if (measure.measureText(next).width > fullW) break;
        running = next;
      }
      ctx.fillText(running, spec.margin, top + runningH * 0.35);
    }

    for (const item of placed) {
      if (item.page !== p) continue;
      const x = spec.margin + item.col * (colW + spec.gap);
      item.atom.draw(ctx, x, item.y, colW);
    }

    // Footer: MatchOps and the page number.
    const fy = height - spec.margin * 0.6 - footerH / 2;
    ctx.strokeStyle = RULE;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(spec.margin, fy - footerH / 2);
    ctx.lineTo(spec.w - spec.margin, fy - footerH / 2);
    ctx.stroke();
    ctx.textBaseline = 'middle';
    ctx.font = font(800, B * 0.85, display);
    ctx.fillStyle = INK_2;
    ctx.textAlign = 'left';
    ctx.fillText(model.labels.footer, spec.margin, fy);
    if (pages > 1) {
      ctx.font = font(600, B * 0.85, body);
      ctx.textAlign = 'right';
      ctx.fillText(opts.pageLabel(p + 1, pages), spec.w - spec.margin, fy);
    }
    yield canvas;
  }
}
