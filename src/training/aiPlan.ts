/**
 * "Harjoitustapahtuma kuvasta (AI)" (Treenit #35 step 2, owner 2026-12-10): a WHOLE
 * practice from a photo of a written practice plan (a whiteboard, paper, a
 * printed page or a screenshot). The coach's own AI provider reads the cropped
 * photo and returns the practice: a title / theme, the date and start time
 * when the plan shows them, and the blocks in order - each block either a
 * MATCH to a drill the coach already has (their library or the starter
 * drills) or a NEW drill draft (optionally with a diagram when the photo
 * draws one). The result opens in the normal session editor, unsaved.
 *
 * The same Kirjuri BYOK path as the drill sketch (aiSketch.ts): from this
 * device to the coach's provider on the coach's key, the same vision model
 * setting, a hard output cap, the caller's AbortSignal, 180 s.
 *
 * What leaves the device: the cropped photo (photoImage.ts), the coach's idea
 * text, and a compact CATALOGUE of drill names (short aliases, name, category,
 * minutes, fixed focus tags; no descriptions, no own free-text tags, no ids,
 * nothing about players). The aliases are mapped back here; an alias the
 * catalogue does not have is never used as an id.
 */

import {
  DraftingError,
  MAX_SKETCH_COMPLETION_TOKENS,
  completionUsd,
  postChatCompletion,
  resolveAiModel,
  type ChatContentPart,
} from '@/utils/aiDrafting';
import { getAiProviderState } from '@/utils/aiProvider';
import logger from '@/utils/logger';
import type { GameType } from '@/types/game';
import { SKETCH_CUT_OFF, SKETCH_IDEA_MAX, SKETCH_NOTE_MAX, diagramRules, mapSketchAnswer, sketchReasoningEffort, sketchResponseSchema } from './aiSketch';
import { photoImageTokens } from './photoImage';
import { DEFAULT_BLOCK_MINUTES, activityFromDrill, drillCopy } from './sessionBuilder';
import { newTrainingId } from './drillLibrary';
import { DRILL_CATEGORIES, DRILL_FOCUS_TAGS, TRAINING_LIMITS, type ActivityBlock, type Drill } from './types';

/** The practice is the biggest answer the app asks for: the whole budget. */
export const PLAN_MAX_COMPLETION_TOKENS = MAX_SKETCH_COMPLETION_TOKENS;
export const PLAN_TIMEOUT_MS = 180_000;
/** The catalogue's size ceiling, in estimated tokens (~4 characters each). */
export const CATALOGUE_MAX_TOKENS = 6000;
/** A practice from a photo has at most this many blocks (well under the session cap). */
export const PLAN_BLOCKS_MAX = Math.min(16, TRAINING_LIMITS.BLOCKS_MAX);
const NAME_IN_CATALOGUE_MAX = 60;
const CHARS_PER_TOKEN = 4;

// ---------------------------------------------------------------------------
// The catalogue
// ---------------------------------------------------------------------------

export interface CatalogueEntry {
  /** The alias the model sees: o1, o2, ... (own) and s1, s2, ... (starter). */
  alias: string;
  drill: Drill;
}

export interface DrillCatalogue {
  entries: CatalogueEntry[];
  /** What the model reads: one line per drill, "alias | name | category | minutes | tags". */
  text: string;
  /** Own drills left out to keep under CATALOGUE_MAX_TOKENS. */
  omitted: number;
}

const FIXED_TAGS = new Set<string>(DRILL_FOCUS_TAGS);
const oneLine = (s: string) => s.replace(/[\s|]+/g, ' ').trim();

function catalogueLine(alias: string, d: Drill): string {
  // Only the fixed focus tag ids (app vocabulary); a coach's own tags are free text and stay home.
  const tags = (d.focusTags ?? []).filter((tag) => FIXED_TAGS.has(tag)).join(',');
  return [alias, oneLine(d.name).slice(0, NAME_IN_CATALOGUE_MAX), d.category, String(d.durationMinutes || ''), tags].join(' | ');
}

export const estimateTokens = (text: string): number => Math.ceil(text.length / CHARS_PER_TOKEN);

/**
 * The drills the model may match against: every starter drill, then the
 * coach's own (favourites first, then the most recently changed) while the
 * whole stays under CATALOGUE_MAX_TOKENS. Nameless drills are left out.
 */
export function buildDrillCatalogue(own: readonly Drill[], starters: readonly Drill[], maxTokens: number = CATALOGUE_MAX_TOKENS): DrillCatalogue {
  const entries: CatalogueEntry[] = [];
  const lines: string[] = [];
  let tokens = 0;
  const add = (alias: string, drill: Drill): boolean => {
    const line = catalogueLine(alias, drill);
    const cost = estimateTokens(line) + 1;
    if (tokens + cost > maxTokens) return false;
    tokens += cost;
    lines.push(line);
    entries.push({ alias, drill });
    return true;
  };
  let s = 0;
  for (const d of starters) if (d.name.trim()) add(`s${++s}`, d);
  const ownSorted = own
    .filter((d) => d.name.trim())
    .slice()
    .sort((a, b) => Number(b.isFavorite) - Number(a.isFavorite) || (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
  let o = 0;
  let omitted = 0;
  for (const d of ownSorted) {
    if (!add(`o${o + 1}`, d)) {
      omitted += 1;
      continue;
    }
    o += 1;
  }
  return { entries, text: lines.join('\n'), omitted };
}

// ---------------------------------------------------------------------------
// The request
// ---------------------------------------------------------------------------

export interface PlanInput {
  idea: string;
  language: string;
  gameType: GameType;
  photoSize?: { w: number; h: number };
}

const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: 'null' }] });

/** Structured-outputs schema: a practice, its blocks, each a match or a new drill (strict). */
export function planResponseSchema(): Record<string, unknown> {
  const diagram = (sketchResponseSchema() as { properties: Record<string, Record<string, unknown>> }).properties.diagram;
  return {
    type: 'object',
    additionalProperties: false,
    required: ['title', 'date', 'startTime', 'note', 'blocks'],
    properties: {
      title: { type: 'string' },
      date: nullable({ type: 'string' }),
      startTime: nullable({ type: 'string' }),
      note: nullable({ type: 'string' }),
      blocks: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['start', 'minutes', 'name', 'description', 'coachingPoints', 'match', 'newDrill', 'isBreak', 'bbox'],
          properties: {
            isBreak: { type: 'boolean' },
            bbox: nullable({
              type: 'object',
              additionalProperties: false,
              required: ['x', 'y', 'w', 'h'],
              properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } },
            }),
            start: nullable({ type: 'string' }),
            minutes: nullable({ type: 'integer' }),
            name: { type: 'string' },
            description: nullable({ type: 'string' }),
            coachingPoints: { type: 'array', items: { type: 'string' } },
            match: nullable({ type: 'string' }),
            newDrill: nullable({
              type: 'object',
              additionalProperties: false,
              required: ['name', 'category', 'description', 'coachingPoints', 'easier', 'harder', 'diagram'],
              properties: {
                name: { type: 'string' },
                category: { type: 'string', enum: [...DRILL_CATEGORIES] },
                description: { type: 'string' },
                coachingPoints: { type: 'array', items: { type: 'string' } },
                easier: nullable({ type: 'string' }),
                harder: nullable({ type: 'string' }),
                diagram: nullable(diagram),
              },
            }),
          },
        },
      },
    },
  };
}

const isFinnish = (language: string) => language.toLowerCase().startsWith('fi');

/** What the model is told. English; the practice session's texts in the coach's language. */
export function buildPlanInstructions(language: string): string {
  const out = isFinnish(language) ? 'Finnish' : 'English';
  return [
    'You turn a PHOTO of a youth football coach\'s written practice plan (a whiteboard, paper, a printed page or a screenshot) into a practice session for a training-planner app.',
    `Write every text (title, block names, descriptions, key points, note, new drills) in ${out}. Plain words; short sentences. Keep what the plan says; fix only obvious spelling.`,
    '',
    'INPUT: the photo (cropped by the coach), JSON with the coach\'s idea (may be empty) and today\'s date, and a CATALOGUE of drills the coach already has, one per line: "alias | name | category | minutes | themes".',
    '- title: the practice session\'s theme or title as written (e.g. "Syöttöpeli ja vapaaksi juokseminen"); a short summary of the blocks if none is written.',
    '- date (YYYY-MM-DD) and startTime (HH:MM, 24 h) only when the photo shows them; else null. A weekday or date without a year: the next such date from today.',
    `- blocks: the plan's parts IN ORDER (at most ${PLAN_BLOCKS_MAX}). start = its clock time (HH:MM) when written, else null; minutes = its length when written or clear from the times, else null. name, description (one or two sentences) and coachingPoints = key points (0-4) from the plan.`,
    '- match: the catalogue alias (e.g. "s12", "o3") ONLY when the block is clearly that drill or the same exercise under another name; then newDrill is null. Never invent an alias.',
    '- newDrill: when nothing in the catalogue fits - a drill draft (name, category, description, coachingPoints = 2-4 key points, easier / harder or null). diagram only when the photo DRAWS that block (players, arrows, an area); otherwise null. Drawing conventions vary: circles, crosses and triangles are players or cones, a solid arrow = a pass, dashed = a run, wavy = a dribble.',
    '- A break, drinks or a talk is a block with match null, newDrill null and isBreak true; isBreak is false for every other block.',
    '- bbox: where this block is on the photo - its text and the drawing that belongs to it, if any - as fractions of the photo (x, y = the top-left corner, w, h = the size, each 0..1). null when unsure.',
    '- Ignore what is not about the practice session (other notes, logos, people). note: one or two short sentences for the coach (something unreadable, a second plan in the photo) or null. Never names of people.',
    '',
    diagramRules(),
  ].join('\n');
}

/** The data part of the user message. */
export function planPayload(input: PlanInput, today: string): Record<string, unknown> {
  return { idea: input.idea.trim().slice(0, SKETCH_IDEA_MAX), today };
}

export function buildPlanUserContent(input: PlanInput, catalogue: DrillCatalogue, imageDataUrl: string, today: string): ChatContentPart[] {
  const parts: ChatContentPart[] = [
    { type: 'text', text: JSON.stringify(planPayload(input, today)) },
    { type: 'text', text: `CATALOGUE\n${catalogue.text}` },
  ];
  if (/^data:image\/jpeg;base64,/.test(imageDataUrl)) parts.push({ type: 'image_url', image_url: { url: imageDataUrl, detail: 'high' } });
  return parts;
}

/** Rough cost before sending, the whole output budget as the ceiling. */
export function estimatePlanUsd(input: PlanInput, catalogue: DrillCatalogue, model: string): number {
  const inputTokens =
    estimateTokens(buildPlanInstructions(input.language)) +
    estimateTokens(catalogue.text) +
    100 +
    photoImageTokens(input.photoSize?.w ?? 1600, input.photoSize?.h ?? 1600);
  return Math.ceil(completionUsd(inputTokens, PLAN_MAX_COMPLETION_TOKENS, model) * 100) / 100;
}

// ---------------------------------------------------------------------------
// The answer -> the practice's blocks
// ---------------------------------------------------------------------------

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

const TIME = /^([01]?\d|2[0-3])[:.]([0-5]\d)$/;
/** "17:30" / "7.30" -> minutes since midnight, else null. */
export function clockMinutes(v: unknown): number | null {
  const m = typeof v === 'string' ? TIME.exec(v.trim()) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
const hhmm = (mins: number) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;

/** A real calendar date YYYY-MM-DD, else null. */
export function validDate(v: unknown): string | null {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : null;
}

/**
 * A block the plan names but has no drill for (no match, no new drill, not a
 * break): the practice editor offers "Luo harjoite (AI)" for it (aiFunnel.ts).
 * Kept in memory with the editor only; never stored.
 */
export interface PlanRow {
  blockId: string;
  /** The block's number in the practice session, from 1. */
  row: number;
  /** Where the block is on the cropped plan photo (fractions), when the model gave a sane one. */
  bbox?: { x: number; y: number; w: number; h: number };
}

/** A bbox in 0..1 that is big enough to hold something, else undefined. */
export function validBbox(v: unknown): PlanRow['bbox'] {
  if (!isObject(v)) return undefined;
  const n = (k: string) => (typeof v[k] === 'number' && Number.isFinite(v[k]) ? (v[k] as number) : NaN);
  const x = n('x');
  const y = n('y');
  const w = n('w');
  const h = n('h');
  if ([x, y, w, h].some(Number.isNaN)) return undefined;
  if (x < -0.02 || y < -0.02 || w <= 0.02 || h <= 0.02 || x + w > 1.02 || y + h > 1.02) return undefined;
  const cx = Math.max(0, x);
  const cy = Math.max(0, y);
  return { x: cx, y: cy, w: Math.min(1 - cx, w), h: Math.min(1 - cy, h) };
}

export interface PlanDraft {
  title: string;
  /** YYYY-MM-DD when the photo showed it, else undefined (the coach picks in the form). */
  date?: string;
  /** HH:MM, else undefined. */
  startTime?: string;
  blocks: ActivityBlock[];
  note?: string;
  /** Blocks matched to a drill the coach has (library or starter). */
  matched: number;
  /** New practice-only drills. */
  created: number;
  /** Aliases the model gave that the catalogue does not have (never used as ids). */
  unknownIds: number;
  /** Blocks left out (no name and nothing usable, or over the cap). */
  dropped: number;
  /** The blocks with no drill (see PlanRow). */
  unfilledRows: PlanRow[];
  /** The breaks (drinks, a talk): no drill wanted, so the editor's funnel leaves them alone. */
  breakIds: string[];
}

/**
 * The provider's answer as the practice's blocks, or null when nothing in it
 * is usable. Never throws. Minutes: as written, else from the next block's
 * start time, else the matched drill's, else the default.
 */
export function mapPlanAnswer(
  raw: unknown,
  options: { catalogue: DrillCatalogue; gameType: GameType; now?: string },
): PlanDraft | null {
  if (!isObject(raw)) return null;
  const byAlias = new Map(options.catalogue.entries.map((e) => [e.alias.toLowerCase(), e.drill]));
  const rawBlocks = Array.isArray(raw.blocks) ? raw.blocks : [];
  const starts = rawBlocks.map((b) => (isObject(b) ? clockMinutes(b.start) : null));
  let matched = 0;
  let created = 0;
  let unknownIds = 0;
  let dropped = 0;
  const blocks: ActivityBlock[] = [];
  const unfilledRows: PlanRow[] = [];
  const breakIds: string[] = [];

  rawBlocks.forEach((b, i) => {
    if (blocks.length >= PLAN_BLOCKS_MAX || !isObject(b)) {
      dropped += 1;
      return;
    }
    const name = text(b.name, TRAINING_LIMITS.NAME_MAX);
    const description = text(b.description, TRAINING_LIMITS.TEXT_MAX);
    const points = (Array.isArray(b.coachingPoints) ? b.coachingPoints : [])
      .map((p) => text(p, TRAINING_LIMITS.SHORT_TEXT_MAX))
      .filter(Boolean)
      .slice(0, 6);

    // Minutes as written, else up to the NEXT block's start time (a gap with unknown parts in it is not guessed).
    let minutes = typeof b.minutes === 'number' && Number.isFinite(b.minutes) && b.minutes > 0 ? Math.round(b.minutes) : null;
    const here = starts[i];
    const next = starts[i + 1];
    if (minutes === null && here != null && next != null && next > here) minutes = next - here;

    let block: ActivityBlock | null = null;
    let unfilled = false;
    const alias = typeof b.match === 'string' ? b.match.trim().toLowerCase() : '';
    const drill = alias ? byAlias.get(alias) : undefined;
    if (alias && !drill) unknownIds += 1;
    if (drill) {
      // The same snapshot the theme flow and the picker take: library and starter drills alike.
      block = activityFromDrill(drill);
      matched += 1;
    } else if (isObject(b.newDrill)) {
      const nd = b.newDrill;
      const draft = mapSketchAnswer(
        { ...nd, durationMinutes: minutes ?? DEFAULT_BLOCK_MINUTES, pointsHeading: 'goals', equipment: [] },
        { area: 'half', gameType: options.gameType, now: options.now },
      );
      if (draft) {
        // A harjoite only for this practice: the editor's own "Tallenna kirjastoon" saves it later.
        block = {
          id: newTrainingId('blk'),
          type: 'activity',
          phase: draft.drill.category === 'warmup' ? 'warmup' : draft.drill.category === 'cooldown' ? 'cooldown' : 'main',
          minutes: DEFAULT_BLOCK_MINUTES,
          ...drillCopy({ ...draft.drill, name: draft.drill.name || name }),
          drillId: null,
        };
        created += 1;
      }
    }
    if (!block) {
      // A break, a talk, or a block the model gave only words for: a plain harjoite with its text.
      if (!name && !description) {
        dropped += 1;
        return;
      }
      unfilled = b.isBreak !== true;
      block = {
        id: newTrainingId('blk'),
        type: 'activity',
        phase: 'main',
        minutes: DEFAULT_BLOCK_MINUTES,
        drillId: null,
        ...(name ? { title: name } : {}),
        ...(description ? { description } : {}),
        ...(points.length > 0 ? { coachingPoints: points } : {}),
      };
      created += 1;
    }
    const finalMinutes = Math.min(TRAINING_LIMITS.MINUTES_MAX, minutes ?? block.minutes ?? DEFAULT_BLOCK_MINUTES);
    // The plan's own block name shows when the drill is a match under another name.
    const focus = drill && name && name.toLocaleLowerCase() !== drill.name.toLocaleLowerCase() ? name.slice(0, TRAINING_LIMITS.SHORT_TEXT_MAX) : undefined;
    blocks.push({ ...block, minutes: finalMinutes, ...(focus ? { focus } : {}) });
    if (b.isBreak === true && !drill && !isObject(b.newDrill)) breakIds.push(block.id);
    if (unfilled) {
      const bbox = validBbox(b.bbox);
      unfilledRows.push({ blockId: block.id, row: blocks.length, ...(bbox ? { bbox } : {}) });
    }
  });

  if (blocks.length === 0) return null;
  const title = text(raw.title, TRAINING_LIMITS.NAME_MAX);
  const startTime = clockMinutes(raw.startTime) ?? starts.find((s) => s !== null) ?? null;
  const note = text(raw.note, SKETCH_NOTE_MAX);
  return {
    title,
    ...(validDate(raw.date) ? { date: validDate(raw.date)! } : {}),
    ...(startTime !== null ? { startTime: hhmm(startTime) } : {}),
    blocks,
    ...(note ? { note } : {}),
    matched,
    created,
    unknownIds,
    dropped,
    unfilledRows,
    breakIds,
  };
}

export interface PlanResult extends PlanDraft {
  model: string;
  usd: number;
}

/**
 * Ask the coach's provider for a practice from the cropped photo. Only called
 * from the coach's "Luo harjoitustapahtuma". Throws DraftingError like the sketch.
 */
export async function draftPracticeFromPhoto({
  input,
  imageDataUrl,
  catalogue,
  today,
  model: shownModel,
  signal,
}: {
  input: PlanInput;
  imageDataUrl: string;
  catalogue: DrillCatalogue;
  today: string;
  model?: string;
  signal?: AbortSignal;
}): Promise<PlanResult> {
  const state = getAiProviderState();
  if (!state.connected) throw new DraftingError('unauthorized', 'No AI provider is connected on this device');
  const model = shownModel ?? (await resolveAiModel('sketch')).model;
  const { content, ranOut, billed, inputTokens, outputTokens, shape } = await postChatCompletion({
    model,
    messages: [
      { role: 'system', content: buildPlanInstructions(input.language) },
      { role: 'user', content: buildPlanUserContent(input, catalogue, imageDataUrl, today) },
    ],
    responseFormat: { type: 'json_schema', json_schema: { name: 'practice_from_photo', strict: true, schema: planResponseSchema() } },
    maxCompletionTokens: PLAN_MAX_COMPLETION_TOKENS,
    timeoutMs: PLAN_TIMEOUT_MS,
    reasoningEffort: sketchReasoningEffort(model),
    signal,
  });
  if (ranOut) {
    logger.warn('[aiPlan] answer was cut off at the token budget', shape);
    throw new DraftingError('noOutput', SKETCH_CUT_OFF, billed);
  }
  if (!content) {
    logger.warn('[aiPlan] provider returned no content', shape);
    throw new DraftingError('noOutput', 'No practice came back', billed);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    logger.warn('[aiPlan] answer was not JSON', shape);
    throw new DraftingError('invalidResponse', 'The practice was not valid JSON', billed);
  }
  const draft = mapPlanAnswer(parsed, { catalogue, gameType: input.gameType });
  if (!draft) {
    logger.warn('[aiPlan] answer had nothing usable', shape);
    throw new DraftingError('invalidResponse', 'The practice had nothing usable', billed);
  }
  if (draft.unknownIds > 0 || draft.dropped > 0) logger.warn('[aiPlan] left out parts of the answer', { unknownIds: draft.unknownIds, dropped: draft.dropped });
  const usd = inputTokens || outputTokens ? billed : estimatePlanUsd(input, catalogue, model);
  return { ...draft, model, usd };
}
