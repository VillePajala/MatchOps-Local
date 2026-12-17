/**
 * "Jaa" on a drill's read view (r5 design 5): the drill as the phone's share
 * sheet takes it - the picture as a PNG (drawn on the device the way the share
 * PDF draws it) with the name, the minutes / players / ages, the numbered
 * Painopisteet (and Tekninen / Taktinen sisältö) and the instructions as the text. Where files cannot be
 * shared the text goes alone; with no share sheet at all the picture is saved
 * (or, with no picture, the text copied). The heavy drawing code loads only
 * when the coach taps "Jaa".
 */

import { downloadBlob } from '@/utils/downloadBlob';
import logger from '@/utils/logger';
import { pointListsOf, type Drill, type PointListKind } from './types';

export type DrillShareResult = 'shared' | 'cancelled' | 'downloaded' | 'copied';

/** The share text: name, facts, each filled list numbered under its heading (O10), the instructions. */
export function drillShareText(drill: Drill, facts: readonly string[], listLabel: (kind: PointListKind) => string): string {
  const parts: string[] = [drill.name.trim()];
  if (facts.length > 0) parts.push(facts.join(' · '));
  for (const { kind, points } of pointListsOf(drill)) {
    parts.push([listLabel(kind), ...points.map((p, i) => `${i + 1}. ${p}`)].join('\n'));
  }
  if (drill.description.trim()) parts.push(drill.description.trim());
  return parts.join('\n\n');
}

const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError';

async function drillPicture(drill: Drill): Promise<File | null> {
  if (!drill.diagram) return null;
  try {
    const [{ drawDiagram, slugify }, { loadShareFonts }] = await Promise.all([import('./sharePractice'), import('./shareFonts')]);
    await loadShareFonts();
    const img = drawDiagram(drill.diagram, 1080);
    if (!img || typeof HTMLCanvasElement === 'undefined' || !(img.image instanceof HTMLCanvasElement)) return null;
    const canvas = img.image;
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) return null;
      return new File([blob], `${slugify(drill.name) || 'drill'}.png`, { type: 'image/png' });
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } catch (error) {
    logger.warn('[Training] Could not draw the drill picture for sharing', error);
    return null;
  }
}

/** Whether "Jaa" can do anything on this device (a share sheet, a download or the clipboard). */
export function canShareDrill(drill: Pick<Drill, 'diagram'>): boolean {
  if (typeof navigator === 'undefined') return false;
  return typeof navigator.share === 'function' || !!drill.diagram || typeof navigator.clipboard?.writeText === 'function';
}

/** Share the drill (call from a tap). Throws only when nothing worked; the caller says so. */
export async function shareDrill(drill: Drill, text: string): Promise<DrillShareResult> {
  const picture = await drillPicture(drill);
  const title = drill.name.trim();
  if (typeof navigator.share === 'function') {
    const withFile = picture && typeof navigator.canShare === 'function' && safeCanShare({ files: [picture] });
    try {
      await navigator.share(withFile ? { title, text, files: [picture] } : { title, text });
      return 'shared';
    } catch (error) {
      if (isAbort(error)) return 'cancelled';
      logger.warn('[Training] The share sheet failed for a drill', error);
    }
  }
  if (picture) {
    downloadBlob(picture, picture.name);
    return 'downloaded';
  }
  await navigator.clipboard.writeText(text);
  return 'copied';
}

function safeCanShare(data: ShareData): boolean {
  try {
    return navigator.canShare(data);
  } catch {
    return false;
  }
}
