/**
 * The AI funnel of the practice editor (Treenit phase 1 "A", owner 2026-12-10):
 * a row of a practice session with no drill (typically a part of a written
 * plan that "Harjoitustapahtuma kuvasta (AI)" could not match) gets "Luo
 * harjoite (AI)"; with two or more such rows the editor offers "Luo kaikki
 * (AI)". Each request is the drill sketch's own (aiSketch.ts, source 'row'):
 * the same Kirjuri BYOK path, model setting, strict schema, output cap,
 * timeout, labs gating and consent. The result is a drill ONLY for this
 * practice session (a copy in the row, drillId null); "Tallenna kirjastoon"
 * copies it to the coach's library through the editor's existing
 * practice-only -> library path (sessionBuilder.applyPracticeSave 'version').
 *
 * The plan photo: after a from-photo import the editor holds the cropped
 * working photo IN MEMORY (PlanPhotoMemory) so each row's request can carry
 * the part of the photo by that row. The plan model gives an optional bbox per
 * row (aiPlan.PlanRow); the crop around it is padded and has a floor size, as
 * model boxes are rough. Without a sane bbox the whole cropped plan goes, and
 * the request says "the drill for row n". The photo is released when the
 * editor saves or closes; it is never stored.
 */

import type { GameType } from '@/types/game';
import { DraftingError, TIMEOUT_MESSAGE, type DraftingFailure } from '@/utils/aiDrafting';
import { SKETCH_CUT_OFF, SKETCH_TIMEOUT_MS, draftDrillFromSketch, estimateSketchUsd, type SketchInput, type SketchResult } from './aiSketch';
import type { PlanRow } from './aiPlan';
import { clampCrop, croppedOutputSize, exportCroppedPhoto, type CropRect, type WorkingPhoto } from './photoImage';
import { drillCopy, withoutCopy } from './sessionBuilder';
import type { ActivityBlock, Drill, TrainingBlock } from './types';

// ---------------------------------------------------------------------------
// Which rows
// ---------------------------------------------------------------------------

/**
 * A row with no drill: a single harjoite that is not a library drill, has no
 * picture and no instructions of its own (a typed "Pelit"), or a plan row the
 * photo import could not fill (`unfilled`, it carries the text read from the
 * photo as its description). A warm-up plan copy (instructions, no drill) and
 * a break (`phase: 'break'`, or one the photo import named in `breaks`) are not.
 */
export function isNoDrillRow(block: TrainingBlock, unfilled: ReadonlySet<string>, breaks?: ReadonlySet<string>): block is ActivityBlock {
  if (block.type !== 'activity' || block.phase === 'break' || block.drillId || block.diagram || breaks?.has(block.id)) return false;
  return unfilled.has(block.id) || !block.description?.trim();
}

// ---------------------------------------------------------------------------
// The plan photo, in memory only
// ---------------------------------------------------------------------------

/** Padding around a row's bbox, as a fraction of the cropped plan. */
export const ROW_CROP_PAD = 0.05;
/** A row's crop is at least this fraction of the cropped plan on each side. */
export const ROW_CROP_MIN = 0.3;

/**
 * The part of the WORKING photo for a row: the row's bbox (fractions of the
 * cropped plan) padded, grown to the floor size around its centre, kept
 * inside the plan, then mapped onto the working photo.
 */
export function rowCrop(planCrop: CropRect, bbox: NonNullable<PlanRow['bbox']>): CropRect {
  const axis = (start: number, size: number): [number, number] => {
    let lo = start - ROW_CROP_PAD;
    let hi = start + size + ROW_CROP_PAD;
    if (hi - lo < ROW_CROP_MIN) {
      const mid = (lo + hi) / 2;
      lo = mid - ROW_CROP_MIN / 2;
      hi = mid + ROW_CROP_MIN / 2;
    }
    if (lo < 0) [lo, hi] = [0, hi - lo];
    if (hi > 1) [lo, hi] = [Math.max(0, lo - (hi - 1)), 1];
    return [lo, Math.min(1, hi) - lo];
  };
  const [x, w] = axis(bbox.x, bbox.w);
  const [y, h] = axis(bbox.y, bbox.h);
  return clampCrop({ x: planCrop.x + x * planCrop.w, y: planCrop.y + y * planCrop.h, w: w * planCrop.w, h: h * planCrop.h });
}

export interface RowPicture {
  dataUrl: string;
  w: number;
  h: number;
  /** The whole cropped plan went (no sane bbox for the row). */
  wholePlan: boolean;
}

/**
 * The cropped plan photo, held while the session editor that a from-photo
 * import opened is open. `release()` drops it (and empties the canvas, so the
 * browser frees the pixels at once); after that it gives nothing.
 */
export class PlanPhotoMemory {
  private photo: WorkingPhoto | null;
  private readonly crop: CropRect;
  private readonly rows: Map<string, PlanRow>;

  constructor(photo: WorkingPhoto, crop: CropRect, rows: readonly PlanRow[]) {
    this.photo = photo;
    this.crop = crop;
    this.rows = new Map(rows.map((r) => [r.blockId, r]));
  }

  get held(): boolean {
    return this.photo !== null;
  }

  /** The plan row of a block (its number and bbox), when the import made it. */
  row(blockId: string): PlanRow | undefined {
    return this.rows.get(blockId);
  }

  /** The ids of the rows the import could not fill. */
  unfilledIds(): string[] {
    return [...this.rows.keys()];
  }

  private cropFor(blockId: string): { crop: CropRect; wholePlan: boolean } {
    const bbox = this.rows.get(blockId)?.bbox;
    return bbox ? { crop: rowCrop(this.crop, bbox), wholePlan: false } : { crop: this.crop, wholePlan: true };
  }

  /** The size of the picture a row's request would carry (for the estimate), or null. */
  pictureSize(blockId: string): { w: number; h: number } | null {
    if (!this.photo) return null;
    return croppedOutputSize(this.photo, this.cropFor(blockId).crop);
  }

  /** The picture for a row's request, or null when the photo is gone. Throws PhotoError like exportCroppedPhoto. */
  picture(blockId: string): RowPicture | null {
    if (!this.photo) return null;
    const { crop, wholePlan } = this.cropFor(blockId);
    return { ...exportCroppedPhoto(this.photo, crop), wholePlan };
  }

  release(): void {
    const canvas = this.photo?.canvas;
    this.photo = null;
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

// ---------------------------------------------------------------------------
// One row's request
// ---------------------------------------------------------------------------

export interface RowContext {
  /** The row's number: its plan row when it came from the photo, else its place in the session. */
  n: number;
  theme: string;
  /** The team's age (years), when the practice's age group tells it. */
  age?: number;
  language: string;
  gameType: GameType;
  /** The picture's size, when a picture goes (photoImage). */
  photoSize?: { w: number; h: number };
  wholePlan: boolean;
}

/** The text a row carries: its instructions and key points (what the import read from the photo). */
export function rowText(block: ActivityBlock): string {
  return [block.description?.trim() ?? '', ...(block.coachingPoints ?? []).map((p) => `- ${p}`)].filter(Boolean).join('\n');
}

/** The sketch request's input for a row. */
export function rowSketchInput(block: ActivityBlock, ctx: RowContext): SketchInput {
  return {
    source: 'row',
    area: 'half',
    strokes: [],
    idea: '',
    minutes: block.minutes > 0 ? block.minutes : undefined,
    ...(ctx.age !== undefined ? { age: ctx.age } : {}),
    ...(ctx.photoSize ? { photoSize: ctx.photoSize } : {}),
    language: ctx.language,
    gameType: ctx.gameType,
    row: { n: ctx.n, name: block.title?.trim() ?? '', text: rowText(block), theme: ctx.theme, wholePlan: ctx.wholePlan },
  };
}

/** "Luo kaikki" before starting: the rows' estimates added up, rounded up to a cent. */
export function estimateRowsUsd(inputs: readonly SketchInput[], model: string): number {
  const sum = inputs.reduce((acc, input) => acc + estimateSketchUsd(input, model), 0);
  return Math.ceil(sum * 100 - 1e-9) / 100;
}

/** The generated drill into its row: a copy only for this practice (drillId null); the row keeps its minutes and its level variants. */
export function applyRowDrill(block: ActivityBlock, drill: Drill): ActivityBlock {
  const copy = drillCopy(drill);
  return {
    ...withoutCopy(block),
    ...copy,
    drillId: null,
    title: drill.name.trim() || block.title,
    phase: drill.category === 'warmup' ? 'warmup' : drill.category === 'cooldown' ? 'cooldown' : block.phase,
  };
}

/** What "Tallenna kirjastoon" saves: the generated drill with the row's copy on top (the coach may have edited it here). */
export function rowLibraryDrill(block: ActivityBlock, generated: Drill): Drill {
  return {
    ...generated,
    name: block.title?.trim() || generated.name,
    durationMinutes: block.minutes > 0 ? block.minutes : generated.durationMinutes,
    description: block.description ?? '',
    coachingPoints: block.coachingPoints ? [...block.coachingPoints] : [],
    diagram: block.diagram ?? null,
    technicalPoints: block.technicalPoints ? [...block.technicalPoints] : undefined,
    tacticalPoints: block.tacticalPoints ? [...block.tacticalPoints] : undefined,
    easier: block.easier,
    harder: block.harder,
  };
}

/** Why a row failed, for the row's line. */
export type RowFailure = DraftingFailure | 'timeout' | 'cutOff';

export function rowFailureOf(error: unknown, started: number, now: number = Date.now()): RowFailure {
  const kind = error instanceof DraftingError ? error.kind : 'network';
  if (kind === 'network' && ((error instanceof DraftingError && error.message === TIMEOUT_MESSAGE) || now - started >= SKETCH_TIMEOUT_MS * 0.95)) {
    return 'timeout';
  }
  if (kind === 'noOutput' && error instanceof DraftingError && error.message === SKETCH_CUT_OFF) return 'cutOff';
  return kind;
}

/** One row's request (the drill sketch's). Throws DraftingError. */
export function draftDrillForRow(args: { input: SketchInput; imageDataUrl: string | null; model: string; signal?: AbortSignal }): Promise<SketchResult> {
  return draftDrillFromSketch(args);
}

// ---------------------------------------------------------------------------
// "Luo kaikki": one after another
// ---------------------------------------------------------------------------

export type RowOutcome = { id: string; ok: true; result: SketchResult } | { id: string; ok: false; failure: RowFailure; billedUsd?: number };

/**
 * The rows one at a time, in order (one request at a time: a provider's rate
 * limit, and the coach sees each finish). A failed row does not stop the
 * others. Cancel (the signal) stops before the next row; the row in flight
 * is aborted by the same signal and is not reported. `generate` resolving
 * null skips the row (it was removed or filled meanwhile): nothing is sent.
 */
export async function runRowsInOrder(
  ids: readonly string[],
  generate: (id: string, signal: AbortSignal) => Promise<SketchResult | null>,
  {
    signal,
    onStart,
    onDone,
    now = Date.now,
  }: { signal: AbortSignal; onStart?: (id: string, index: number) => void; onDone?: (outcome: RowOutcome, index: number) => void; now?: () => number },
): Promise<RowOutcome[]> {
  const outcomes: RowOutcome[] = [];
  for (let i = 0; i < ids.length; i++) {
    if (signal.aborted) break;
    const id = ids[i];
    onStart?.(id, i);
    if (signal.aborted) break;
    const started = now();
    let outcome: RowOutcome;
    try {
      const result = await generate(id, signal);
      if (!result) continue;
      outcome = { id, ok: true, result };
    } catch (error) {
      if (signal.aborted) break;
      outcome = {
        id,
        ok: false,
        failure: rowFailureOf(error, started, now()),
        ...(error instanceof DraftingError && error.billedUsd ? { billedUsd: error.billedUsd } : {}),
      };
    }
    if (signal.aborted) break;
    outcomes.push(outcome);
    onDone?.(outcome, i);
  }
  return outcomes;
}
