/**
 * "Luonnostele (AI)" (Treenit #35, owner 2026-12-08): the coach sketches a
 * drill with the pen and says the idea in words; their own AI provider turns
 * it into a drill in the app's own format, which opens in the drill editor as
 * an UNSAVED draft. Nothing here saves anything.
 *
 * The Kirjuri BYOK path, unchanged (docs/03-active-plans/kirjuri-ai-plan.md):
 * - The request goes from this device to the coach's provider on the coach's
 *   key (aiDrafting.postChatCompletion: key in the Authorization header only,
 *   never logged; timeout; the caller's AbortSignal; a hard output cap).
 *   MatchOps is never in the data path.
 * - Only the sketch (a PNG of the pen strokes on the pitch), the strokes as
 *   coordinates and the coach's idea text (plus the optional players /
 *   minutes / age hints) are sent. No roster, no names, no team data.
 * - "Kuva" (owner 2026-12-10): instead of the pen, a photo (whiteboard, paper,
 *   printed page, screenshot) CROPPED on the device (photoImage.ts) goes as a
 *   high-detail JPEG; no strokes. The answer may carry a short `note` for the
 *   coach (e.g. "the photo has two more drills").
 * - The sketch has its own model setting (a drawing job, not the drafting
 *   model). Its default is the first of SKETCH_MODEL_PREFERENCES that the
 *   coach's account lists (aiDrafting.resolveModelFrom). No silent fallback:
 *   the sheet names the model before sending and sends that one; a saved
 *   choice that is gone from the account, or cannot read pictures, is named
 *   as replaced.
 * - Speed (the first real try ran out of time at 90 s): a reasoning model is
 *   asked to think little (`reasoning_effort: 'low'`), the timeout is 180 s
 *   and the sheet counts the seconds with Cancel next to them.
 *
 * The answer is mapped tolerantly: the schema makes the shape likely, not
 * certain, so every item goes through the app's own normalizer (bounds,
 * counts, unknown ids, frames, waypoints) and anything invalid is dropped and
 * counted - a partly bad answer opens what is valid instead of failing.
 */

import {
  DRILL_SKETCH_MODEL,
  DraftingError,
  MAX_SKETCH_COMPLETION_TOKENS,
  completionUsd,
  postChatCompletion,
  resolveAiModel,
  type ChatContentPart,
  type ReasoningEffort,
} from '@/utils/aiDrafting';
import { getAiProviderState } from '@/utils/aiProvider';
import { photoImageTokens } from './photoImage';

import logger from '@/utils/logger';
import type { GameType } from '@/types/game';
import { withObjectIds } from './diagram';
import { newTrainingId } from './drillLibrary';
import { getStarterDrills } from './starterDrills';
import {
  DIAGRAM_COLORS,
  DRILL_ARROW_KINDS,
  DRILL_CATEGORIES,
  DIAGRAM_SIZES_CURRENT,
  DRILL_DIAGRAM_VERSION,
  DRILL_OBJECT_TYPES,
  POINTS_HEADINGS,
  TRAINING_LIMITS,
  ZONE_SHADES,
  areaPartField,
  normalizeDrill,
  type Drill,
  type DrillDiagram,
  type DrillDiagramArea,
  type DrillDiagramArrow,
  type DrillDiagramDrawing,
} from './types';

// The sketch model's settings live next to the drafting model's (Settings reads them without the drill code).
export { DRILL_SKETCH_MODEL, SKETCH_MODEL_PREFERENCES, isVisionModel } from '@/utils/aiDrafting';

/** A whole diagram as JSON after looking at a picture, thinking included: more room than a report. */
export const SKETCH_MAX_COMPLETION_TOKENS = MAX_SKETCH_COMPLETION_TOKENS;
/** Looking at a picture and writing a diagram takes longer than a report. */
export const SKETCH_TIMEOUT_MS = 180_000;
/** The message a sketch fails with when the answer was cut off at its token budget. */
export const SKETCH_CUT_OFF = 'cut off';

/**
 * Image input tokens for the pre-flight estimate: a "low" detail image is a
 * small fixed count (under a hundred at the GPT-4o tiers, a few hundred at
 * most); rounded up. The picture itself is a plain-background sketch of a few
 * tens of KB (sketchImage.ts).
 */
const SKETCH_IMAGE_TOKENS = 300;
/** The idea text's cap: a few spoken sentences, not an essay. */
export const SKETCH_IDEA_MAX = 2000;
/** One spoken take of the idea: two minutes is a long description; the recorder stops itself there. */
export const SKETCH_DICTATION_MAX_MS = 120_000;

/**
 * The transcription hint for dictating a drill idea: one or two sentences of
 * context, in the audio's language, that name the coaching words the
 * recognizer otherwise mishears. Only these words - a drill has no players, so
 * unlike match dictation no names or roster go with the audio.
 *
 * Prose, not a word list: OpenAI's guide shows a transcription prompt as a
 * sentence of context ("A customer support call about ...") and says the
 * prompt should match the audio language
 * (developers.openai.com/api/docs/guides/speech-to-text, "Prompting"). The
 * earlier bare "Jalkapalloharjoite: rondo, kartio, ..." list was what the
 * model handed back as the transcript of a quiet take; anything it still
 * echoes is caught by isPromptEcho in the engine.
 */
const SKETCH_DICTATION_HINT: Record<'fi' | 'en', string> = {
  fi:
    'Valmentaja kuvailee jalkapalloharjoitetta. Siinä voi olla rondoja, kartioita, tötsiä, jalkapohjalla ' +
    'kuljetusta, laitureita, keskityksiä, seinäsyöttöjä, pujottelua, pienpeliä, maalivahteja, harhautuksia, ' +
    'puolustajia, hyökkääjiä, pikkumaaleja, ylivoimaa ja prässiä.',
  en:
    'A coach describes a football drill. It may have rondos, cones, sole-of-the-foot touches, wingers, crosses, ' +
    'one-twos, a dribbling slalom, a small-sided game, goalkeepers, feints, defenders, attackers, small goals, ' +
    'an overload and a press.',
};

/** The transcription language for the coach's UI language (fi or en). */
export function sketchDictationLanguage(language: string): 'fi' | 'en' {
  return language.toLowerCase().startsWith('en') ? 'en' : 'fi';
}

export function sketchDictationPrompt(language: string): string {
  return SKETCH_DICTATION_HINT[sketchDictationLanguage(language)];
}

/** Appends a transcribed take to the idea text (on its own line), within the idea's cap. */
export function appendDictatedIdea(idea: string, spoken: string): string {
  const words = spoken.trim();
  if (!words) return idea;
  const kept = idea.replace(/\s+$/, '');
  return (kept ? `${kept}\n${words}` : words).slice(0, SKETCH_IDEA_MAX);
}

/** The areas a sketch can be drawn on, in the editor's order (the quarter too, owner 2026-12-12; the eighth, r17). */
export const SKETCH_AREAS: DrillDiagramArea[] = ['full', 'half', 'quarter', 'eighth', 'grid'];

/**
 * The thinking budget to send, or undefined for a model that must not get the
 * parameter. Only reasoning models take it (gpt-5 / gpt-6 families, o1 / o3 /
 * o4); gpt-4o / 4.1 and the `-chat` ids reject it. 'low' is the one value every
 * one of them accepts: the gpt-6 models do not take 'minimal', the o-series
 * takes neither 'minimal' nor 'none' (OpenAI reasoning guide and model pages).
 */
export function sketchReasoningEffort(model: string): ReasoningEffort | undefined {
  if (/-chat(\b|-|$)/.test(model)) return undefined;
  return /^(gpt-5|gpt-6|o[134])(\b|-|$)/.test(model) ? 'low' : undefined;
}

/**
 * Where the drill comes from: the pen ('sketch'), a cropped photo ('photo'), or
 * one ROW of a practice session read from a photo of a written plan ('row',
 * "Luo harjoite (AI)", aiFunnel.ts): the row's name and text, the session's
 * theme and the team's age, and maybe the part of the plan photo by that row.
 */
export type SketchSource = 'sketch' | 'photo' | 'row';

/** The row a 'row' drill is for (aiFunnel.ts). */
export interface SketchRow {
  /** The row's number in the practice session, from 1. */
  n: number;
  name: string;
  /** The text read from the plan photo for this row (may be empty). */
  text: string;
  theme: string;
  /** The picture is the WHOLE plan, not a crop by the row: the model finds row n itself. */
  wholePlan: boolean;
}

/** The note's cap: one or two sentences for the coach. */
export const SKETCH_NOTE_MAX = 400;

export interface SketchInput {
  /** Default 'sketch'. */
  source?: SketchSource;
  /** The size of the cropped photo that will be sent (for the estimate). */
  photoSize?: { w: number; h: number };
  area: DrillDiagramArea;
  strokes: DrillDiagramDrawing[];
  idea: string;
  players?: number;
  minutes?: number;
  age?: number;
  /** The coach's language: the drill's text is written in it. */
  language: string;
  gameType: GameType;
  /** source 'row' only. */
  row?: SketchRow;
}

const isFinnish = (language: string | undefined): boolean => !!language && language.toLowerCase().startsWith('fi');

const round1 = (n: number) => Math.round(n * 10) / 10;

/** A futsal drill tells the model so (owner r18); a football one sends nothing new (the payload as before). */
const sportField = (gameType: GameType | undefined): { sport?: 'futsal' } => (gameType === 'futsal' ? { sport: 'futsal' } : {});

/** What the model reads as data: the idea, the hints and the strokes in pitch coordinates. */
export function sketchPayload(input: SketchInput): Record<string, unknown> {
  if (input.source === 'row') {
    const row = input.row;
    return {
      source: 'row',
      ...sportField(input.gameType),
      row: {
        n: row?.n ?? 1,
        name: (row?.name ?? '').trim().slice(0, TRAINING_LIMITS.NAME_MAX),
        text: (row?.text ?? '').trim().slice(0, SKETCH_IDEA_MAX),
        picture: row?.wholePlan ? 'whole plan' : 'by this row',
      },
      theme: (row?.theme ?? '').trim().slice(0, TRAINING_LIMITS.SHORT_TEXT_MAX),
      hints: { players: input.players ?? null, minutes: input.minutes ?? null, age: input.age ?? null },
    };
  }
  if (input.source === 'photo') {
    // A photo has no strokes and no drawn area: the model picks the area.
    return {
      source: 'photo',
      ...sportField(input.gameType),
      idea: input.idea.trim().slice(0, SKETCH_IDEA_MAX),
      hints: { players: input.players ?? null, minutes: input.minutes ?? null, age: input.age ?? null },
    };
  }
  return {
    area: input.area,
    ...sportField(input.gameType),
    idea: input.idea.trim().slice(0, SKETCH_IDEA_MAX),
    hints: {
      players: input.players ?? null,
      minutes: input.minutes ?? null,
      age: input.age ?? null,
    },
    strokes: input.strokes.slice(0, TRAINING_LIMITS.DIAGRAM_DRAWINGS_MAX).map((s) => ({
      color: s.color,
      points: s.points.map(([x, y]) => [round1(x), round1(y)]),
    })),
  };
}

// ---------------------------------------------------------------------------
// The answer's shape (structured outputs, strict)
// ---------------------------------------------------------------------------

const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: 'null' }] });
const POINT = {
  type: 'object',
  additionalProperties: false,
  required: ['x', 'y'],
  properties: { x: { type: 'number' }, y: { type: 'number' } },
};
const ARROW = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'from', 'to', 'via', 'bend', 'n'],
  properties: {
    kind: { type: 'string', enum: [...DRILL_ARROW_KINDS] },
    from: POINT,
    to: POINT,
    via: { type: 'array', items: POINT },
    bend: nullable({ type: 'number' }),
    n: nullable({ type: 'integer' }),
  },
};
const COLOR = nullable({ type: 'string', enum: [...DIAGRAM_COLORS] });

/** Structured-outputs schema: what one drill looks like in the app's own format. */
export function sketchResponseSchema(): Record<string, unknown> {
  return {
    type: 'object',
    additionalProperties: false,
    required: [
      'name', 'category', 'durationMinutes', 'description', 'pointsHeading', 'coachingPoints',
      'playersMin', 'playersMax', 'ageMin', 'ageMax', 'easier', 'harder', 'equipment', 'diagram', 'note',
    ],
    properties: {
      name: { type: 'string' },
      category: { type: 'string', enum: [...DRILL_CATEGORIES] },
      durationMinutes: { type: 'integer' },
      description: { type: 'string' },
      pointsHeading: { type: 'string', enum: [...POINTS_HEADINGS] },
      coachingPoints: { type: 'array', items: { type: 'string' } },
      playersMin: nullable({ type: 'integer' }),
      playersMax: nullable({ type: 'integer' }),
      ageMin: nullable({ type: 'integer' }),
      ageMax: nullable({ type: 'integer' }),
      easier: nullable({ type: 'string' }),
      harder: nullable({ type: 'string' }),
      note: nullable({ type: 'string' }),
      equipment: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['type', 'quantity'],
          properties: { type: { type: 'string' }, quantity: { type: 'integer' } },
        },
      },
      diagram: {
        type: 'object',
        additionalProperties: false,
        required: ['area', 'gridSize', 'teams', 'players', 'objects', 'arrows', 'zones', 'texts', 'phases'],
        properties: {
          area: { type: 'string', enum: [...SKETCH_AREAS] },
          // Ruutu's size in metres (owner r16: the starter example is a 12 x 12 m Ruutu); null = 20 x 20 m.
          gridSize: nullable({
            type: 'object',
            additionalProperties: false,
            required: ['w', 'h'],
            properties: { w: { type: 'integer' }, h: { type: 'integer' } },
          }),
          teams: {
            type: 'object',
            additionalProperties: false,
            required: ['A', 'B'],
            properties: { A: COLOR, B: COLOR },
          },
          players: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'x', 'y', 'side', 'label', 'gk'],
              properties: {
                id: { type: 'string' },
                x: { type: 'number' },
                y: { type: 'number' },
                side: { type: 'string', enum: ['A', 'B', 'N'] },
                label: nullable({ type: 'string' }),
                gk: { type: 'boolean' },
              },
            },
          },
          objects: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'type', 'x', 'y', 'color', 'rot', 'label'],
              properties: {
                id: { type: 'string' },
                type: { type: 'string', enum: [...DRILL_OBJECT_TYPES] },
                x: { type: 'number' },
                y: { type: 'number' },
                color: COLOR,
                rot: nullable({ type: 'integer' }),
                label: nullable({ type: 'string' }),
              },
            },
          },
          arrows: { type: 'array', items: ARROW },
          zones: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['kind', 'x', 'y', 'w', 'h', 'x2', 'y2', 'shade', 'color'],
              properties: {
                kind: { type: 'string', enum: ['rect', 'circle', 'line'] },
                x: { type: 'number' },
                y: { type: 'number' },
                w: nullable({ type: 'number' }),
                h: nullable({ type: 'number' }),
                x2: nullable({ type: 'number' }),
                y2: nullable({ type: 'number' }),
                shade: nullable({ type: 'string', enum: [...ZONE_SHADES] }),
                color: COLOR,
              },
            },
          },
          texts: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['x', 'y', 'text'],
              properties: { x: { type: 'number' }, y: { type: 'number' }, text: { type: 'string' } },
            },
          },
          phases: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['at', 'arrows'],
              properties: {
                at: {
                  type: 'array',
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['id', 'x', 'y'],
                    properties: { id: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' } },
                  },
                },
                arrows: { type: 'array', items: ARROW },
              },
            },
          },
        },
      },
    },
  };
}

// ---------------------------------------------------------------------------
// The prompt
// ---------------------------------------------------------------------------

const pt = ([x, y]: [number, number]) => ({ x, y });
const arrowOut = (a: DrillDiagramArrow) => ({
  kind: a.kind,
  from: pt(a.from),
  to: pt(a.to),
  via: (a.via ?? []).map(pt),
  bend: a.bend ?? null,
  n: a.n ?? null,
});

/** A drill in the answer's own shape: the prompt's example (and a round-trip test seam). */
export function drillToSketchAnswer(drill: Drill): Record<string, unknown> {
  const d: DrillDiagram | null = drill.diagram;
  return {
    name: drill.name,
    category: drill.category,
    durationMinutes: drill.durationMinutes,
    description: drill.description,
    pointsHeading: drill.pointsHeading ?? 'goals',
    coachingPoints: drill.coachingPoints,
    playersMin: drill.playersMin ?? null,
    playersMax: drill.playersMax ?? null,
    ageMin: drill.ageMin ?? null,
    ageMax: drill.ageMax ?? null,
    easier: drill.easier ?? null,
    harder: drill.harder ?? null,
    note: null,
    equipment: drill.equipment.map((e) => ({ type: e.type, quantity: e.quantity })),
    diagram: d
      ? {
          area: d.area,
          gridSize: d.area === 'grid' && d.gridSize ? { w: d.gridSize.w, h: d.gridSize.h } : null,
          teams: { A: d.teams?.A ?? null, B: d.teams?.B ?? null },
          players: d.players.map((p) => ({ id: p.id, x: p.x, y: p.y, side: p.side, label: p.label ?? null, gk: p.gk === true })),
          objects: d.objects.map((o, i) => ({ id: o.id ?? `o${i + 1}`, type: o.type, x: o.x, y: o.y, color: o.color ?? null, rot: o.rot ?? null, label: o.label ?? null })),
          arrows: d.arrows.map(arrowOut),
          zones: d.zones.map((z) =>
            z.kind === 'line'
              ? { kind: 'line', x: z.x, y: z.y, w: null, h: null, x2: z.x2, y2: z.y2, shade: null, color: z.color ?? null }
              : { kind: z.kind, x: z.x, y: z.y, w: z.w, h: z.h, x2: null, y2: null, shade: z.shade ?? null, color: z.color ?? null },
          ),
          texts: (d.texts ?? []).map((t) => ({ x: t.x, y: t.y, text: t.text })),
          phases: (d.phases ?? []).map((f) => ({
            at: Object.entries(f.at).map(([id, p]) => ({ id, x: p.x, y: p.y })),
            arrows: f.arrows.map(arrowOut),
          })),
        }
      : null,
  };
}

/** The few-shot example: a starter drill (a rondo with three frames), in the coach's language. */
const EXAMPLE_ID = 'starter_rondo_4v1';
function exampleAnswer(language: string): string {
  const drill = getStarterDrills(language).find((d) => d.id === EXAMPLE_ID);
  return drill ? JSON.stringify(drillToSketchAnswer(drill)) : '';
}

const instructionsCache = new Map<string, string>();

/** What the model is told before it sees the sketch. English; the drill's text in the coach's language. */
export function buildSketchInstructions(language: string, source: SketchSource = 'sketch'): string {
  const key = `${isFinnish(language) ? 'fi' : 'en'}:${source}`;
  const hit = instructionsCache.get(key);
  if (hit) return hit;
  const text = composeInstructions(language, source);
  instructionsCache.set(key, text);
  return text;
}

/** The coordinate system and the diagram's rules: shared by a drill sketch and a practice from a photo (aiPlan.ts). */
export function diagramRules(): string {
  return [
    'COORDINATES: x 0..68 across the drawn area (left to right), y 0..100 along it (top to bottom), whatever the area. "half" = half a pitch, the goal at the top (y 0), the halfway line at the bottom (y 100). "full" = a whole pitch, goals at y 0 and y 100. "quarter" = a true quarter of a full pitch (34 m across x 52.5 m along; x 2 units a metre): the touchline on the left (x 0), the goal line at the top (y 0) with the corner at the top left, the goal cut in half at the top right (x 61..68, y 0) with half the penalty area (x 28..68, y 0..31) and half the goal area (x 50..68, y 0..10), the penalty spot at x 68, y 21, the halfway line at the bottom (y 100) with a quarter of the centre circle at the bottom right; the right edge (x 68) is the long centre line of the pitch. "eighth" = the lower half of that quarter, the half next to the halfway line (34 m across x 26.25 m along; x 2 units a metre, y 3.8 units a metre): the touchline on the left (x 0), the halfway line at the bottom (y 100) with a quarter of the centre circle at the bottom right; no goal and no penalty area; the right edge (x 68, the pitch\'s long centre line) and the top edge (y 0) are where it was cut from the pitch. "grid" = a practice area without pitch markings, gridSize w (across) x h (along) metres (null = 20 x 20 m; a 30 x 20 grid is wider than long), the coordinates still 0..68 x 0..100. Keep the sketch\'s area and put things where the sketch has them. Every x, y must be inside these ranges.',
    '',
    'DIAGRAM:',
    '- players: side A / B are the two teams (A = attackers / the team with the ball, B = defenders), N = neutral (joker). gk true for a goalkeeper. label = a shirt number or letter (max 3 characters) or null. ids p1, p2, ... unique.',
    `- objects: ${DRILL_OBJECT_TYPES.join(', ')}. A ball is an object of type "ball". Goals stand on the goal line, rot in degrees (0 = facing the top). coach = where the coach stands (outside the playing area, seeing everyone); balls = a pile of balls where balls are served or restarted. ids o1, o2, ... unique and different from player ids. color only for cones / markers / poles (${DIAGRAM_COLORS.join(', ')}) or null.`,
    `- arrows: pass = the ball travels, run = a player runs without the ball, drib = a player dribbles. from / to as points; via = waypoints of a curved route (a slalom, at most ${TRAINING_LIMITS.DIAGRAM_VIA_MAX}), otherwise empty; bend = a sideways curve -1..1 (fraction of the length) or null for straight, never together with via; n = the order number (1, 2, 3 ...) when the order matters, else null.`,
    '- zones: rect / circle with x, y = the top-left corner and w, h the size; line with x, y, x2, y2. shade light / dark or null.',
    '- texts: short labels on the field ("10 m", "Start"), max 40 characters.',
    `- phases: only when the drill has a sequence worth animating (2-${TRAINING_LIMITS.DIAGRAM_FRAMES_MAX} frames in all, so at most ${TRAINING_LIMITS.DIAGRAM_FRAMES_MAX - 1} entries). Frame 1 is the diagram itself; each phase lists in "at" only the players / objects (by id) that MOVE, and its own arrows. Otherwise an empty list.`,
    `- Keep it readable: at most ${TRAINING_LIMITS.DIAGRAM_ITEMS_MAX} items per list, typically 4-16 players.`,
  ].join('\n');
}

/** The INPUT part for a photo instead of a pen sketch. */
const PHOTO_INPUT = [
  'INPUT: a PHOTO the coach took or picked and cropped, and JSON with: source "photo", idea (the coach\'s own words, maybe dictated with typos, maybe empty) and hints (players / minutes / age, null when not given).',
  'The photo may be a whiteboard, a paper sketch, a printed page or book, or a screenshot. It may be tilted, blurry or partly cut off.',
  '- Read the handwritten or printed text (Finnish or English) and use it for the description, key points, easier / harder and equipment. Keep what it says; fix only obvious spelling.',
  '- Drawn symbols, common conventions (they vary between coaches and books, so prefer a legend or the text when the picture has one): circles, crosses (X) and triangles are players (two shapes or colours = two teams) or cones; small filled dots are cones or balls; a solid arrow = a pass, a dashed arrow = a run without the ball, a wavy / zigzag arrow = a dribble; rectangles are areas or small goals.',
  '- Choose the area that fits: "half" when a goal and a penalty box are drawn, "full" for a whole pitch, "quarter" for one corner-to-centre quarter of a pitch (one half of a goal end: a touchline, half a penalty box), "eighth" for half of such a quarter at the halfway line (a touchline, the halfway line and a quarter of the centre circle, about 34 x 26 m), otherwise "grid". Place things where the photo has them, mapped onto the coordinates below.',
  '- Ignore what is not about the drill (other notes, logos, page numbers, people, the room).',
  '- If the photo has SEVERAL drills, build only the most prominent / central one and name the others in note.',
  '- note: one or two short sentences for the coach in the output language - other drills in the photo, or text you could not read - else null. Never put names of people in it.',
].join('\n');

/** The INPUT part for one row of a practice session read from a plan photo (aiFunnel.ts). */
const ROW_INPUT = [
  'INPUT: JSON with: source "row", row (n = the row\'s number in the practice session, name = the row\'s name, text = what the coach\'s written plan says for that row, maybe empty, picture = what the picture shows), theme (the practice session\'s theme, maybe empty) and hints (players / minutes / age in years, null when not known). Maybe a PHOTO of the coach\'s written plan.',
  '- Build the drill for THIS row only: its name, what the text says, fitting the theme, the age and the minutes. Keep the row\'s name as the drill name unless it is empty.',
  '- picture "by this row": the photo is the part of the plan next to this row; use its drawing (players, arrows, an area) for the diagram when it has one. picture "whole plan": the photo is the whole plan; use only the drawing that belongs to row n (the n-th part of the plan, or the one by the row\'s name).',
  '- No photo, or no drawing for this row: design a simple, typical diagram that fits the text.',
  '- Drawn symbols, common conventions (they vary): circles, crosses (X) and triangles are players or cones; a solid arrow = a pass, a dashed arrow = a run without the ball, a wavy / zigzag arrow = a dribble.',
  '- Choose the area that fits: "half" when a goal and a penalty box are drawn, "full" for a whole pitch, "quarter" for one corner-to-centre quarter of a pitch (one half of a goal end: a touchline, half a penalty box), "eighth" for half of such a quarter at the halfway line (a touchline, the halfway line and a quarter of the centre circle, about 34 x 26 m), otherwise "grid".',
  '- note: null, or one short sentence for the coach (the drawing could not be read). Never names of people.',
].join('\n');

/** When the JSON has sport "futsal" (owner r18): the futsal court, its areas and its kit. */
const FUTSAL_RULES =
  'FUTSAL: when the JSON has sport "futsal", the drill is for futsal (indoors, a 25 x 38 m court, 3 x 2 m goals, a futsal ball, kick-ins instead of throw-ins). Use only area "full" (the whole court: x 0..68 is 25 m across, y 0..100 is 38 m along, goals at y 0 and y 100, the halfway line at y 50, a 6 m penalty area round each goal), "half" (half the court, 25 m across x 19 m along, the goal at the top, the halfway line at the bottom) or "grid". No corner flags. Equipment says futsal balls.';

function composeInstructions(language: string, source: SketchSource): string {
  const outLanguage = isFinnish(language) ? 'Finnish' : 'English';
  const example = exampleAnswer(language);
  const input =
    source === 'row'
      ? ROW_INPUT
      : source === 'photo'
      ? PHOTO_INPUT
      : [
          'INPUT: a picture of the sketch (pen strokes on the pitch) and JSON with: area, idea (the coach\'s own words, maybe dictated with typos), hints (players / minutes / age, null when not given) and strokes (the pen strokes as points in pitch coordinates - use these for exact positions; the picture shows the whole).',
          'Strokes are freehand: dots or small circles are usually players or cones, long lines with a head are movements, boxes are areas. Colours mean nothing fixed; the idea text wins over your reading of the picture. note: null (or one short sentence if something in the sketch was unclear).',
        ].join('\n');
  return [
    source === 'row'
      ? 'You turn one row of a youth football coach\'s practice plan (its name, its text and maybe the drawing by it on a photo of the plan) into one clear, practical drill for a training-planner app.'
      : source === 'photo'
      ? 'You turn a photo of a drill (a youth football coach\'s whiteboard, paper or a printed page) and the coach\'s idea into one clear, practical drill for a training-planner app.'
      : 'You turn a youth football coach\'s rough drill sketch and spoken idea into one clear, practical drill for a training-planner app.',
    `Write every text field (name, description, key points, easier, harder, equipment, diagram texts, note) in ${outLanguage}. Plain words a volunteer coach of 6-15 year olds understands; short sentences.`,
    '',
    input,
    '',
    diagramRules(),
    '',
    FUTSAL_RULES,
    '',
    `DRILL: category one of ${DRILL_CATEGORIES.join(', ')}. durationMinutes a whole number (use the hint when given). pointsHeading goals / technical / tactical. coachingPoints = 2-4 key points (what the coach watches for). easier / harder one short line each. equipment with quantities. playersMin / playersMax and ageMin / ageMax (years) from the hints and the idea, else null.`,
    'Do not invent player names. Never include real people.',
    '',
    `EXAMPLE of a complete answer (a 4v1 rondo with three frames, area "grid"):\n${example}`,
  ].join('\n');
}

/**
 * The user message: the data as text, and ONE picture - the sketch (PNG / JPEG,
 * low detail: flat strokes) or the cropped photo (JPEG, high detail: the model
 * has to read handwriting).
 */
export function buildSketchUserContent(input: SketchInput, imageDataUrl: string | null): ChatContentPart[] {
  const parts: ChatContentPart[] = [{ type: 'text', text: JSON.stringify(sketchPayload(input)) }];
  if (imageDataUrl && /^data:image\/(png|jpeg);base64,/.test(imageDataUrl)) {
    parts.push({ type: 'image_url', image_url: { url: imageDataUrl, detail: input.source === 'sketch' || !input.source ? 'low' : 'high' } });
  }
  return parts;
}

const CHARS_PER_TOKEN = 4;

/**
 * Rough cost before sending, at the model's list price: the whole output budget
 * (thinking included) as the ceiling, so the figure is an upper bound.
 */
export function estimateSketchUsd(input: SketchInput, model: string = DRILL_SKETCH_MODEL): number {
  // A row without a photo sends no picture at all.
  const imageTokens =
    input.source === 'photo' || (input.source === 'row' && input.photoSize)
      ? photoImageTokens(input.photoSize?.w ?? 1600, input.photoSize?.h ?? 1600)
      : input.source === 'row'
        ? 0
        : SKETCH_IMAGE_TOKENS;
  const inputTokens =
    (buildSketchInstructions(input.language, input.source).length + JSON.stringify(sketchPayload(input)).length) / CHARS_PER_TOKEN + imageTokens;
  return Math.ceil(completionUsd(inputTokens, SKETCH_MAX_COMPLETION_TOKENS, model) * 100) / 100;
}

// ---------------------------------------------------------------------------
// The answer -> a Drill
// ---------------------------------------------------------------------------

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** How far off the board a point may be and still be pulled onto it (rounding); beyond that it is invalid. */
const EDGE_TOLERANCE = 2;

/** A point on the board ([x, y]), pulled in from just outside; null when it is not one or far outside. */
function boardPoint(x: unknown, y: unknown): [number, number] | null {
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (x < -EDGE_TOLERANCE || x > 68 + EDGE_TOLERANCE || y < -EDGE_TOLERANCE || y > 100 + EDGE_TOLERANCE) return null;
  return [Math.min(68, Math.max(0, x)), Math.min(100, Math.max(0, y))];
}
const pointOf = (p: unknown): [number, number] | null => (isObject(p) ? boardPoint(p.x, p.y) : null);

const nonNull = <T>(v: T | null | undefined): v is T => v !== null && v !== undefined;
const orUndefined = <T>(v: T | null | undefined): T | undefined => (v === null ? undefined : v);

export interface SketchDraft {
  /** The draft drill: a new own drill, never saved here. */
  drill: Drill;
  /** Items of the answer left out because they were invalid (off the board, unknown kind or id, over a cap). */
  dropped: number;
  /** The model's short note for the coach (e.g. other drills in a photo), when it gave one. */
  note?: string;
}

/** One arrow of the answer as stored, or null when it is invalid. Counts dropped waypoints. */
function arrowIn(a: unknown, count: () => void): Raw | null {
  if (!isObject(a)) return null;
  const from = pointOf(a.from);
  const to = pointOf(a.to);
  if (!from || !to || !(DRILL_ARROW_KINDS as readonly unknown[]).includes(a.kind)) return null;
  const rawVia = list(a.via);
  const via = rawVia.map(pointOf).filter(nonNull);
  for (let i = via.length; i < rawVia.length; i++) count();
  if (via.length > TRAINING_LIMITS.DIAGRAM_VIA_MAX) for (let i = TRAINING_LIMITS.DIAGRAM_VIA_MAX; i < via.length; i++) count();
  return { kind: a.kind, from, to, via, bend: orUndefined(a.bend), n: orUndefined(a.n) };
}

/**
 * The provider's answer as a draft drill, or null when nothing in it is usable.
 * Never throws. Everything goes through the app's own normalizer
 * (normalizeDrill / normalizeDrillDiagram) after the points far off the board,
 * duplicate ids and invalid kinds are taken out; the count of what was left out
 * is returned so the editor can say so.
 */
export function mapSketchAnswer(
  raw: unknown,
  options: { area: DrillDiagramArea; gameType: GameType; minutes?: number; now?: string },
): SketchDraft | null {
  if (!isObject(raw)) return null;
  let dropped = 0;
  const count = () => {
    dropped += 1;
  };
  const now = options.now ?? new Date().toISOString();

  // --- The diagram, item by item.
  const d = isObject(raw.diagram) ? raw.diagram : null;
  let diagram: Raw | null = null;
  if (d) {
    const ids = new Set<string>();
    const players: Raw[] = [];
    for (const p of list(d.players)) {
      const at = isObject(p) ? boardPoint(p.x, p.y) : null;
      const id = isObject(p) && typeof p.id === 'string' ? p.id.trim() : '';
      if (!isObject(p) || !at || !id || ids.has(id) || !['A', 'B', 'N'].includes(p.side as string)) {
        count();
        continue;
      }
      ids.add(id);
      players.push({ id, x: at[0], y: at[1], side: p.side, label: orUndefined(p.label), gk: p.gk === true ? true : undefined });
    }
    const objects: Raw[] = [];
    for (const o of list(d.objects)) {
      const at = isObject(o) ? boardPoint(o.x, o.y) : null;
      if (!isObject(o) || !at || !(DRILL_OBJECT_TYPES as readonly unknown[]).includes(o.type)) {
        count();
        continue;
      }
      const id = typeof o.id === 'string' && o.id.trim() && !ids.has(o.id.trim()) ? o.id.trim() : undefined;
      if (id) ids.add(id);
      // A goal the model draws is a youth-pitch goal (r17 leftover, owner r18: a full-size goal on a small
      // area read too big): the 8v8 goal, on futsal the 3 x 2 m one. The coach changes it in the editor.
      const goalSize = o.type === 'goal' ? (options.gameType === 'futsal' ? 'small' : '8v8') : undefined;
      objects.push({ id, type: o.type, x: at[0], y: at[1], color: orUndefined(o.color), rot: orUndefined(o.rot), label: orUndefined(o.label), goalSize });
    }
    const arrows = list(d.arrows).map((a) => arrowIn(a, count));
    dropped += arrows.filter((a) => a === null).length;
    const zones: Raw[] = [];
    for (const z of list(d.zones)) {
      if (!isObject(z)) {
        count();
        continue;
      }
      const a = boardPoint(z.x, z.y);
      if (z.kind === 'line') {
        const b = boardPoint(z.x2, z.y2);
        if (!a || !b) count();
        else zones.push({ kind: 'line', x: a[0], y: a[1], x2: b[0], y2: b[1], color: orUndefined(z.color) });
        continue;
      }
      const corner = typeof z.w === 'number' && typeof z.h === 'number' ? boardPoint((z.x as number) + z.w, (z.y as number) + z.h) : null;
      if (!a || !corner || (z.kind !== 'rect' && z.kind !== 'circle')) {
        count();
        continue;
      }
      zones.push({ kind: z.kind, x: a[0], y: a[1], w: corner[0] - a[0], h: corner[1] - a[1], shade: orUndefined(z.shade), color: orUndefined(z.color) });
    }
    const texts: Raw[] = [];
    for (const tx of list(d.texts)) {
      const at = isObject(tx) ? boardPoint(tx.x, tx.y) : null;
      if (!isObject(tx) || !at || typeof tx.text !== 'string' || !tx.text.trim()) {
        count();
        continue;
      }
      texts.push({ x: at[0], y: at[1], text: tx.text });
    }
    const rawPhases = list(d.phases);
    const phases: Raw[] = [];
    for (const f of rawPhases) {
      if (phases.length >= TRAINING_LIMITS.DIAGRAM_FRAMES_MAX - 1 || !isObject(f)) {
        count();
        continue;
      }
      const at: Record<string, Raw> = {};
      for (const pos of list(f.at)) {
        const p = isObject(pos) ? boardPoint(pos.x, pos.y) : null;
        const id = isObject(pos) && typeof pos.id === 'string' ? pos.id.trim() : '';
        // An id the diagram does not have would move nothing: dropped, not guessed.
        if (!p || !ids.has(id)) {
          count();
          continue;
        }
        at[id] = { x: p[0], y: p[1] };
      }
      const frameArrows = list(f.arrows).map((a) => arrowIn(a, count));
      dropped += frameArrows.filter((a) => a === null).length;
      phases.push({ at, arrows: frameArrows.filter(nonNull) });
    }
    const teams = isObject(d.teams) ? { A: orUndefined(d.teams.A), B: orUndefined(d.teams.B) } : undefined;
    const area: DrillDiagramArea = (SKETCH_AREAS as unknown[]).includes(d.area) ? (d.area as DrillDiagramArea) : options.area;
    const gridSize = area === 'grid' && isObject(d.gridSize) ? { w: d.gridSize.w, h: d.gridSize.h } : undefined;
    diagram = {
      v: DRILL_DIAGRAM_VERSION,
      // The sketch's area: the coordinates were drawn on it (and the overlay lines up).
      area,
      // On its default piece (owner r19: the AI is told only that one; the coach picks another in the editor).
      ...areaPartField(area),
      // Ruutu's size (the normalizer keeps it only when valid); a new drawing uses the r16 default sizes.
      ...(gridSize ? { gridSize } : {}),
      sizes: DIAGRAM_SIZES_CURRENT,
      players,
      objects,
      arrows: arrows.filter(nonNull),
      zones,
      texts,
      ...(teams ? { teams } : {}),
      ...(phases.length > 0 ? { phases } : {}),
    };
  } else if (raw.diagram !== null && raw.diagram !== undefined) {
    count();
  }

  // --- The drill, through the app's own normalizer (caps, enums, lengths).
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name : '';
  const drill = normalizeDrill({
    id: newTrainingId('drill'),
    name: name || 'AI',
    category: raw.category,
    durationMinutes: typeof raw.durationMinutes === 'number' ? raw.durationMinutes : options.minutes ?? 10,
    description: raw.description,
    coachingPoints: raw.coachingPoints,
    pointsHeading: raw.pointsHeading,
    equipment: raw.equipment,
    diagram,
    gameType: options.gameType,
    isFavorite: false,
    source: 'own',
    playersMin: orUndefined(raw.playersMin),
    playersMax: orUndefined(raw.playersMax),
    ageMin: orUndefined(raw.ageMin),
    ageMax: orUndefined(raw.ageMax),
    easier: orUndefined(raw.easier),
    harder: orUndefined(raw.harder),
    createdAt: now,
    updatedAt: now,
  });
  if (!drill) return null;

  // What the normalizer itself still capped or dropped (over the item cap, unknown colours are kept as none).
  let out = drill;
  if (diagram && drill.diagram) {
    const before = (k: string) => list(diagram![k]).length;
    const after = drill.diagram;
    dropped += Math.max(0, before('players') - after.players.length);
    dropped += Math.max(0, before('objects') - after.objects.length);
    dropped += Math.max(0, before('arrows') - after.arrows.length);
    dropped += Math.max(0, before('zones') - after.zones.length);
    dropped += Math.max(0, before('texts') - after.texts.length);
    // A phased drill's things need ids for the frames to move them (the editor's own rule).
    if (after.phases && after.phases.length > 0) out = { ...drill, diagram: withObjectIds(after) };
  }

  const hasText = !!name || !!drill.description || drill.coachingPoints.length > 0;
  const hasPicture = !!drill.diagram && (drill.diagram.players.length > 0 || drill.diagram.objects.length > 0 || drill.diagram.arrows.length > 0);
  if (!hasText && !hasPicture) return null;
  // No name: the editor's own "give it a name" rule asks for one on save.
  if (!name) out = { ...out, name: '' };
  const note = typeof raw.note === 'string' ? raw.note.trim().slice(0, SKETCH_NOTE_MAX) : '';
  return { drill: out, dropped, ...(note ? { note } : {}) };
}

// ---------------------------------------------------------------------------
// The request
// ---------------------------------------------------------------------------

export interface SketchResult extends SketchDraft {
  model: string;
  /** What the request cost, from the provider's own token counts when it gave them, else the estimate. */
  usd: number;
}

/**
 * Ask the coach's provider for a drill from the sketch. Only ever called from
 * the coach's "Luo harjoite". Throws DraftingError (the same kinds as the
 * report draft) when the request fails or nothing in the answer is usable.
 */
export async function draftDrillFromSketch({
  input,
  imageDataUrl,
  model: shownModel,
  signal,
}: {
  input: SketchInput;
  /** The sketch as a PNG / JPEG data URL, or null when it could not be drawn (the strokes still go). */
  imageDataUrl: string | null;
  /** The model the sheet named before sending (useResolvedAiModel): what is shown is what is used. */
  model?: string;
  signal?: AbortSignal;
}): Promise<SketchResult> {
  const state = getAiProviderState();
  if (!state.connected) throw new DraftingError('unauthorized', 'No AI provider is connected on this device');
  const model = shownModel ?? (await resolveAiModel('sketch')).model;

  const { content, ranOut, billed, inputTokens, outputTokens, shape } = await postChatCompletion({
    model,
    messages: [
      { role: 'system', content: buildSketchInstructions(input.language, input.source) },
      { role: 'user', content: buildSketchUserContent(input, imageDataUrl) },
    ],
    responseFormat: {
      type: 'json_schema',
      json_schema: { name: 'drill_from_sketch', strict: true, schema: sketchResponseSchema() },
    },
    maxCompletionTokens: SKETCH_MAX_COMPLETION_TOKENS,
    timeoutMs: SKETCH_TIMEOUT_MS,
    reasoningEffort: sketchReasoningEffort(model),
    signal,
  });
  // finish_reason 'length': the budget ran out (thinking counts too), so the
  // JSON is unfinished whatever came back. Its own message, so the sheet can
  // say "cut off" instead of "unreadable".
  if (ranOut) {
    logger.warn('[aiSketch] answer was cut off at the token budget', shape);
    throw new DraftingError('noOutput', SKETCH_CUT_OFF, billed);
  }
  if (!content) {
    logger.warn('[aiSketch] provider returned no content', shape);
    throw new DraftingError('noOutput', 'No drill came back', billed);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    logger.warn('[aiSketch] answer was not JSON', shape);
    throw new DraftingError('invalidResponse', 'The drill was not valid JSON', billed);
  }
  const draft = mapSketchAnswer(parsed, { area: input.area, gameType: input.gameType, minutes: input.minutes });
  if (!draft) {
    logger.warn('[aiSketch] answer had nothing usable', shape);
    throw new DraftingError('invalidResponse', 'The drill had nothing usable', billed);
  }
  if (draft.dropped > 0) logger.warn('[aiSketch] dropped invalid items from the answer', { dropped: draft.dropped });
  const usd = inputTokens || outputTokens ? billed : estimateSketchUsd(input, model);
  return { ...draft, model, usd };
}
