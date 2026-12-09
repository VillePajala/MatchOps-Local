/**
 * Make the shared practice's files and hand them on (#8). Loaded only when
 * the coach taps "Jaa" (a dynamic import from the Practice Card), so none of
 * this is in the app's first download.
 *
 * - PDF: A4 landscape pages (shareRender 'print') as JPEG images in a small
 *   PDF (sharePdf) - for printing and for a PDF reader.
 * - Images: phone-portrait PNGs (shareRender 'phone'), one per screen-height
 *   chunk - glanceable on the field without a PDF reader.
 *
 * The diagrams are drawn by the app's own board (DrillDiagramBoard, the v2
 * renderer) and painted onto the pages (shareSvgPaint). Everything happens
 * on the device and works offline; nothing is uploaded and there is no link.
 */

import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { getFieldConfig } from '@/config/fieldConfigs';
import { downloadBlob } from '@/utils/downloadBlob';
import { drawFieldBackground, drawFieldMarkings } from '@/utils/fieldDrawing';
import type { GameType } from '@/types/game';
import DrillDiagramBoard, { boardHeight } from './DrillDiagramBoard';
import { buildPdf, type PdfPage } from './sharePdf';
import { sharePageCanvases, SHARE_SPECS, type DiagramImage, type ShareFormat } from './shareRender';
import { paintSvg } from './shareSvgPaint';
import type { ShareModel } from './shareModel';
import type { DrillDiagram } from './types';

export type ShareKind = 'pdf' | 'images';

export interface ShareFiles {
  kind: ShareKind;
  files: File[];
  /** Total size in bytes. */
  bytes: number;
  pages: number;
}

/** The board is drawn at this CSS width (the Practice Card's full view) and scaled up, so it looks as in the app. */
const BOARD_CSS_WIDTH = 400;

const cssVar = (name: string): string => {
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  } catch {
    return '';
  }
};

/** A diagram as a canvas at `pixelWidth`: the grass, then the board's SVG painted on top. */
function drawDiagram(diagram: DrillDiagram, gameType: GameType, pixelWidth: number): DiagramImage | null {
  const W = BOARD_CSS_WIDTH;
  const H = boardHeight(diagram, W);
  if (H <= 0) return null;
  const scale = pixelWidth / W;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(scale, scale);
  const config = getFieldConfig(gameType);
  const markings = diagram.area === 'full' || diagram.area === 'half';
  const paintH = diagram.area === 'half' ? H * 2 : H;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();
  drawFieldBackground(ctx, W, paintH, config);
  if (markings) drawFieldMarkings(ctx, W, paintH, config);
  ctx.restore();

  // The board's own SVG, rendered off-screen and painted (never shown).
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    flushSync(() => root.render(React.createElement(DrillDiagramBoard, { diagram, width: W, gameType, still: true })));
    const svg = host.querySelector('svg');
    if (svg) paintSvg(ctx, svg);
  } finally {
    root.unmount();
  }
  return { image: canvas, aspect: W / H };
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> =>
  new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not encode the page'))), type, quality),
  );

/** A safe file name stem: "harjoitus-2026-12-08". */
export function fileStem(prefix: string, date: string): string {
  const clean = prefix
    .toLocaleLowerCase('fi')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${clean || 'practice'}-${date}`;
}

/** Wait for the app's web fonts, so the pages use them (offline they come from the cache). */
async function fontsReady(families: string[]): Promise<void> {
  try {
    if (typeof document === 'undefined' || !document.fonts) return;
    await Promise.all(families.filter(Boolean).map((f) => document.fonts.load(`700 32px ${f}`).catch(() => undefined)));
    await document.fonts.ready;
  } catch {
    // The system font is used instead.
  }
}

export async function makeShareFiles(
  model: ShareModel,
  kind: ShareKind,
  {
    gameType = 'soccer',
    date,
    filePrefix,
    pageLabel,
  }: { gameType?: GameType; date: string; filePrefix: string; pageLabel: (n: number, total: number) => string },
): Promise<ShareFiles> {
  const format: ShareFormat = kind === 'pdf' ? 'print' : 'phone';
  const spec = SHARE_SPECS[format];
  const body = cssVar('--font-inter');
  const display = cssVar('--font-barlow-condensed');
  await fontsReady([body, display]);

  const drawn = new Map<DrillDiagram, DiagramImage | null>();
  // Memory (release review T12): one page canvas at a time - drawn, encoded,
  // released - and the diagram pictures released when the files are made (or
  // the making fails). A weak phone never holds every page at once.
  const pageCanvases = sharePageCanvases(model, format, {
    fonts: { body: body ? `${body}, system-ui, sans-serif` : undefined, display: display ? `${display}, ${body || 'system-ui'}, sans-serif` : undefined },
    pageLabel,
    diagramImage: (diagram) => {
      if (!drawn.has(diagram)) drawn.set(diagram, drawDiagram(diagram, gameType, spec.diagramMaxW));
      return drawn.get(diagram) ?? null;
    },
  });
  const release = (canvas: HTMLCanvasElement) => {
    canvas.width = 0;
    canvas.height = 0;
  };

  const stem = fileStem(filePrefix, date);
  try {
    if (kind === 'pdf') {
      const pages: PdfPage[] = [];
      for (const canvas of pageCanvases) {
        try {
          const blob = await toBlob(canvas, 'image/jpeg', 0.9);
          pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), widthPx: canvas.width, heightPx: canvas.height });
        } finally {
          release(canvas);
        }
      }
      const bytes = buildPdf(pages, { title: `${model.title} · ${model.subtitle}` });
      const file = new File([bytes], `${stem}.pdf`, { type: 'application/pdf' });
      return { kind, files: [file], bytes: file.size, pages: pages.length };
    }
    const blobs: Blob[] = [];
    for (const canvas of pageCanvases) {
      try {
        blobs.push(await toBlob(canvas, 'image/png'));
      } finally {
        release(canvas);
      }
    }
    const files = blobs.map((blob, i) => new File([blob], blobs.length > 1 ? `${stem}-${i + 1}.png` : `${stem}.png`, { type: 'image/png' }));
    return { kind, files, bytes: files.reduce((s, f) => s + f.size, 0), pages: files.length };
  } finally {
    for (const img of drawn.values()) {
      if (img && typeof HTMLCanvasElement !== 'undefined' && img.image instanceof HTMLCanvasElement) release(img.image);
    }
    drawn.clear();
  }
}

/** Whether this device can share these files with the share sheet (WhatsApp etc.). */
export function canShareFiles(files: File[]): boolean {
  try {
    return typeof navigator !== 'undefined' && typeof navigator.canShare === 'function' && navigator.canShare({ files });
  } catch {
    return false;
  }
}

/**
 * The share sheet (call from a tap: it needs the user's gesture). 'cancelled'
 * when the coach closed it; throws on any other failure (the caller offers
 * the download instead).
 */
export async function shareFiles(files: File[], title: string): Promise<'shared' | 'cancelled'> {
  try {
    await navigator.share({ files, title });
    return 'shared';
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
    throw error;
  }
}

/** Save the files on the device. */
export function downloadFiles(files: File[]): void {
  for (const f of files) downloadBlob(f, f.name);
}
