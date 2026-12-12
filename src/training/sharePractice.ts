/**
 * Make the shared practice's files and hand them on (#8). Loaded only when
 * the coach taps "Jaa" (a dynamic import from the Practice Card), so none of
 * this is in the app's first download.
 *
 * - PDF: A4 portrait pages (shareRender, the Ottelulehti mock-ups: page 1
 *   the whole practice, then one harjoite a page) as JPEG images in a small
 *   PDF (sharePdf).
 * - Images: phone PNGs - an overview, then one image per harjoite
 *   ("01-yleiskuva.png", "02-rondo-4v1.png" ...) - glanceable on the field
 *   without a PDF reader.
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
import type { GameType } from '@/types/game';
import DrillDiagramBoard, { boardHeight, displayBleed } from './DrillDiagramBoard';
import { A4_PORTRAIT, buildPdf, type PdfPage } from './sharePdf';
import { loadShareFonts } from './shareFonts';
import { phoneImageCanvases, sharePageCanvases, type DiagramImage, type RenderOptions } from './shareRender';
import { paintTrainingPitch } from './trainingPitch';
import { paintSvg } from './shareSvgPaint';
import { displayTurn } from './diagram';
import type { ShareModel } from './shareModel';
import { linesOf, type DrillDiagram } from './types';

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

/**
 * A diagram as a canvas `pixelWidth` wide on the page: the grass, then the
 * board's SVG painted on top - shown the one way every surface shows it
 * (displayTurn, owner round 2: a half pitch turned 90 degrees, goal on the
 * right, what is read upright). The returned aspect is the picture's as shown.
 */
export function drawDiagram(diagram: DrillDiagram, gameType: GameType, pixelWidth: number): DiagramImage | null {
  const turn = displayTurn(diagram.area);
  const W = BOARD_CSS_WIDTH;
  const H = boardHeight(diagram, W);
  if (H <= 0) return null;
  // A run-off frame round the board, as on the screen (DisplayBoard `runoff`): the goal's net and the
  // items on the edge lines stay whole in the picture (owner 2026-12-11).
  const b = displayBleed(diagram, turn ? H : W, true);
  // The board's CSS box as shown (turned, its height runs across the picture), with the frame.
  const boxW = (turn ? H : W) + 2 * b;
  const boxH = (turn ? W : H) + 2 * b;
  const scale = pixelWidth / boxW;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(boxW * scale);
  canvas.height = Math.round(boxH * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(scale, scale);
  ctx.translate(b, b);
  if (turn) {
    // Board (x, y) -> box (H - y, x): the same clockwise turn as the screen (turnedBoardStyle).
    ctx.translate(H, 0);
    ctx.rotate(Math.PI / 2);
  }
  const config = getFieldConfig(gameType);
  // The training pitch, as on the screen (trainingPitch.ts, match style): the grass upright on over the frame.
  paintTrainingPitch(ctx, { W, H, area: diagram.area, config, turn, linesStyle: linesOf(diagram), fill: { x: -b, y: -b, w: W + 2 * b, h: H + 2 * b } });

  // The board's own SVG, rendered off-screen and painted (never shown); the grass
  // is painted above, so the board makes no grass canvas of its own.
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    flushSync(() => root.render(React.createElement(DrillDiagramBoard, { diagram, width: W, gameType, still: true, grass: false, turn })));
    const svg = host.querySelector('svg');
    if (svg) paintSvg(ctx, svg);
  } finally {
    root.unmount();
  }
  return { image: canvas, aspect: boxW / boxH };
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> =>
  new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not encode the page'))), type, quality),
  );

/** Text as a safe file name part: "Rondo 4v1 – ääkköset" -> "rondo-4v1-aakkoset" (at most 40 characters). */
export function slugify(text: string): string {
  return text
    .toLocaleLowerCase('fi')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}

/**
 * A safe file name stem: the date, the start time and the theme
 * ("2026-12-08-1730-syota-ja-liiku"). No word for the practice session (owner
 * 2026-12-10, W): a file name is too tight for "harjoitustapahtuma".
 */
export function fileStem(date: string, time?: string, theme?: string): string {
  return [date, (time ?? '').replace(/[^0-9]/g, ''), slugify(theme ?? '')].filter(Boolean).join('-');
}

/** A phone image's file name: its place in the order and what it shows ("02-rondo-4v1.png"). */
export function imageFileName(index: number, label: string, fallback: string): string {
  return `${String(index + 1).padStart(2, '0')}-${slugify(label) || slugify(fallback) || 'image'}.png`;
}

/**
 * Wait for the app's web fonts (next/font, self-hosted: Inter and Barlow
 * Condensed, both SIL OFL) in the weights the pages use, so the pages use them
 * (offline they come from the cache; when one fails the system font is used).
 */
export async function makeShareFiles(
  model: ShareModel,
  kind: ShareKind,
  {
    gameType = 'soccer',
    date,
    time,
    theme,
    pageLabel,
    phasesLabel,
  }: {
    gameType?: GameType;
    date: string;
    /** The start time (HH:MM) and the theme: with the date, the file names. */
    time?: string;
    theme?: string;
    pageLabel: (n: number, total: number) => string;
    phasesLabel: (total: number) => string;
  },
): Promise<ShareFiles> {
  // The fonts first (shareFonts.ts): a canvas draws only with loaded fonts.
  const fonts = await loadShareFonts();

  const drawn: DiagramImage[] = [];
  // Memory (release review T12): one page / image canvas at a time - drawn,
  // encoded, released - and the diagram pictures (drawn once each by the
  // renderer) released when the files are made (or the making fails).
  const renderOpts: RenderOptions = {
    fonts,
    pageLabel,
    phasesLabel,
    diagramImage: (diagram, pixelWidth) => {
      const img = drawDiagram(diagram, gameType, pixelWidth);
      if (img) drawn.push(img);
      return img;
    },
  };
  const release = (canvas: HTMLCanvasElement) => {
    canvas.width = 0;
    canvas.height = 0;
  };

  const stem = fileStem(date, time, theme);
  try {
    if (kind === 'pdf') {
      const pages: PdfPage[] = [];
      for (const canvas of sharePageCanvases(model, renderOpts)) {
        try {
          const blob = await toBlob(canvas, 'image/jpeg', 0.9);
          pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), widthPx: canvas.width, heightPx: canvas.height });
        } finally {
          release(canvas);
        }
      }
      const bytes = buildPdf(pages, { title: `${model.title} · ${model.subtitle}`, size: A4_PORTRAIT });
      const file = new File([bytes], `${stem}.pdf`, { type: 'application/pdf' });
      return { kind, files: [file], bytes: file.size, pages: pages.length };
    }
    const files: File[] = [];
    for (const { canvas, label } of phoneImageCanvases(model, renderOpts)) {
      try {
        const blob = await toBlob(canvas, 'image/png');
        files.push(new File([blob], imageFileName(files.length, label, stem), { type: 'image/png' }));
      } finally {
        release(canvas);
      }
    }
    return { kind, files, bytes: files.reduce((s, f) => s + f.size, 0), pages: files.length };
  } finally {
    for (const img of drawn) {
      if (typeof HTMLCanvasElement !== 'undefined' && img.image instanceof HTMLCanvasElement) release(img.image);
    }
    drawn.length = 0;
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
