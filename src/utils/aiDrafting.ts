/**
 * Kirjuri match-report drafting (Phase 3, PR 8b).
 *
 * Sends a GamePacket from this device to the coach's own AI provider and turns
 * the answer into a DRAFT the coach reviews item by item (PR 9). Nothing here
 * writes to the game: this module returns a proposal, never a saved record.
 *
 * WHAT PROTECTS THE COACH HERE:
 *
 * - **Their money.** The model is the cheap tier, `max_completion_tokens` is
 *   capped, and an oversized packet is refused before the request rather than
 *   billed. `estimateDraftUsd` gives the UI a number to show first.
 * - **Their key.** It travels in the Authorization header only - never a URL,
 *   never a log, never a thrown error.
 * - **The children in the data.** `validateDraft` drops any item referring to
 *   a player ref the packet did not contain. A model that invents "P9" must
 *   not have that mapped onto a real child by the review screen.
 * - **Their patience.** 60 s timeout, and the caller's AbortSignal is honoured
 *   so leaving the screen cancels the request.
 *
 * The seven headings are fixed and match the report template the app already
 * ships. Keys are stable identifiers, not the Finnish or English labels, so the
 * review screen renders them in the coach's language.
 */

import { AI_PROVIDERS, getAiProviderKey, getAiProviderState } from '@/utils/aiProvider';
import type { GamePacket } from '@/utils/gamePacket';
import type { DayPacket } from '@/utils/playtimePlanner/dayReportPacket';
import { gamePacketFingerprint, playerRef, UNKNOWN_PLAYER_REF } from '@/utils/gamePacket';
import logger from '@/utils/logger';

/** How every prompt names the player codes (review 6.1: one source with the builders). */
const CODES_EXAMPLE = `${playerRef(1)}, ${playerRef(2)} and ${UNKNOWN_PLAYER_REF}`;

/**
 * The default drafting model: the cheap tier, because this is the coach's own
 * bill and a match report is a summarising job. Confirmed present on the
 * owner's account. A coach can pick another in Settings; there is deliberately
 * NO automatic fallback, because silently swapping the model would change the
 * prose, the price and the result without telling anyone.
 */
export const DRAFTING_MODEL = 'gpt-5-mini';

/**
 * The default sketch model. OpenAI's docs (models + deprecations pages,
 * read 2026-12-09): gpt-5-mini - the drafting default - is retired on
 * 2026-12-11 with gpt-6.1-terra named as its replacement; gpt-4.1-mini is
 * retired 2027-01-14. GPT-6.1 Terra is the "fast, efficient" tier, reads
 * images and supports structured outputs on Chat Completions. With
 * `reasoning_effort: 'low'` it looks at the picture without the default
 * (medium) amount of thinking that made the first sketch run out of time.
 */
export const DRILL_SKETCH_MODEL = 'gpt-6.1-terra';
/**
 * What the sketch settings offer besides the account's own cheap vision
 * models: the default, and GPT-6 Luna (the docs' "most efficient" tier:
 * faster and cheaper, a plainer drawing). No flagship: a mis-tap must not run
 * up a bill.
 */
export const SKETCH_MODEL_CHOICES = [DRILL_SKETCH_MODEL, 'gpt-6-luna'] as const;

/**
 * Model ids that read images: the GPT-4o / 4.1 / 5 / 6 families and the
 * o-series. The settings offer only such ids; this guards a hand-set or future id.
 */
export function isVisionModel(model: string): boolean {
  return /^(gpt-4o|gpt-4\.1|gpt-5|gpt-6|o[134])(\b|-|$)/.test(model);
}

/**
 * Rough list prices in USD per 1M tokens, for the cost hint only - and they are
 * the DEFAULT model's prices. `estimateDraftUsd` is therefore an estimate for
 * the default and a rough order of magnitude for anything else, which is what
 * the settings card says when another model is chosen.
 */
export const DRAFTING_USD_PER_1M_INPUT = 0.25;
export const DRAFTING_USD_PER_1M_OUTPUT = 2.0;
/**
 * Hard ceiling on what we will pay for in one answer.
 *
 * Sized for a reasoning-capable model: those spend part of this budget thinking
 * before they write, and a budget that only covers the prose comes back with an
 * empty answer and `finish_reason: 'length'`. 4000 output tokens is still under
 * a cent at this tier.
 */
export const MAX_COMPLETION_TOKENS = 4000;
/**
 * The highest budget any caller may ask for: a drill sketch (Treenit #35)
 * writes a whole diagram as JSON after thinking about the picture. Reasoning
 * tokens count against it too, so it leaves room for both: a budget that runs
 * out mid-JSON is a failed, billed answer. 12000 output tokens is about six
 * cents at the sketch model's list price (aiSketch.ts).
 */
export const MAX_SKETCH_COMPLETION_TOKENS = 12_000;
/** Refuse before sending: a packet this big means something is wrong upstream. */
export const MAX_PACKET_CHARS = 60_000;
const REQUEST_TIMEOUT_MS = 60_000;
/** Caps applied to whatever comes back, before the coach ever sees it. */
export const MAX_SECTION_CHARS = 1200;
export const MAX_PLAYER_NOTE_CHARS = 400;
export const MAX_PLAYER_NOTES = 30;

/** The seven headings of the app's own match-report template, in order. */
export const REPORT_SECTIONS = [
  'overview',
  'flow',
  'worked',
  'improve',
  'spirit',
  'mentions',
  'next',
] as const;
export type ReportSectionKey = (typeof REPORT_SECTIONS)[number];

/**
 * The six headings of a report over SEVERAL games (a tournament day, a
 * tournament, a league): the match template without "how the game unfolded",
 * which describes one game. Same keys, so drafted text lands under the same
 * headings the coach's template has.
 */
export const DAY_REPORT_SECTIONS = ['overview', 'worked', 'improve', 'spirit', 'mentions', 'next'] as const satisfies readonly ReportSectionKey[];

export interface DraftSection {
  section: ReportSectionKey;
  text: string;
}

export interface DraftPlayerNote {
  /** A ref from the packet's squad. Anything else is dropped in validation. */
  ref: string;
  text: string;
}

export interface DraftUsage {
  inputTokens: number;
  outputTokens: number;
  estimatedUsd: number;
}

export interface ReportDraft {
  sections: DraftSection[];
  playerNotes: DraftPlayerNote[];
  /** The model's own note about thin data, when it had something to say. */
  dataCaveat?: string;
  /** Provenance for `aiMeta`: which model, from which packet. */
  model: string;
  packetFingerprint: string;
  usage?: DraftUsage;
}

export type DraftingFailure =
  | 'unauthorized'
  | 'rateLimited'
  | 'network'
  | 'rejected'
  | 'tooLarge'
  /** The call succeeded but the model wrote nothing usable, or ran out of budget. */
  | 'noOutput'
  | 'invalidResponse';

export class DraftingError extends Error {
  constructor(
    public readonly kind: DraftingFailure,
    message: string = kind,
    /**
     * What this failed attempt still cost, when the provider answered and had
     * already spent tokens on it. A model that thinks itself out of budget
     * bills for the thinking, so a failure is not always free - and a cost the
     * coach cannot see is the definition of a billing surprise.
     */
    public readonly billedUsd?: number,
  ) {
    super(message);
    this.name = 'DraftingError';
  }
}

/** Cost of a completion from its own token counts. */
export function completionUsd(inputTokens: number, outputTokens: number): number {
  const usd =
    (inputTokens / 1_000_000) * DRAFTING_USD_PER_1M_INPUT + (outputTokens / 1_000_000) * DRAFTING_USD_PER_1M_OUTPUT;
  return Math.ceil(usd * 10_000) / 10_000;
}

/** Chars per token, near enough for a pre-flight cost hint. */
const CHARS_PER_TOKEN = 4;

export function estimateDraftUsd(packet: GamePacket): number {
  const inputTokens = JSON.stringify(packet).length / CHARS_PER_TOKEN;
  const usd =
    (inputTokens / 1_000_000) * DRAFTING_USD_PER_1M_INPUT +
    (MAX_COMPLETION_TOKENS / 1_000_000) * DRAFTING_USD_PER_1M_OUTPUT;
  return Math.ceil(usd * 100) / 100;
}

/**
 * What the model is told before it sees the data.
 *
 * Every line here exists because of the plan's data honesty rules: the trust
 * tiers decide what may be stated as fact, coverage decides what must not be
 * generalised, and a youth-football report about named children is no place
 * for invented detail.
 */
/**
 * Everything the model needs to know about the sport before it reads the data.
 *
 * Without this it guesses: it reads position codes as initials, misses that two
 * periods are halves, and writes professional match analysis about nine-year
 * olds. The packet says what happened; this says what any of it means.
 */
function matchContext(packet: GamePacket): string[] {
  const r = packet.recorded;
  const futsal = r.gameType === 'futsal';
  const lines: string[] = [
    `SPORT: ${futsal ? 'futsal (five-a-side indoor football)' : 'association football (soccer)'}, youth level.`,
    futsal
      ? 'Futsal is played on a hard court with a smaller heavier ball, rolling substitutions and constant pressing. Space is tight, so first touch and quick combinations matter more than long play.'
      : 'Outdoor eleven-a-side or a smaller-sided youth format, depending on the age group.',
  ];
  if (r.ageGroup) {
    lines.push(
      `AGE GROUP: ${r.ageGroup}. Write about learning, effort and enjoyment, not professional analysis. Children develop at wildly different rates, so nothing here is a judgement on a child's ability - and a parent may well read it.`,
    );
  }
  lines.push(
    `STRUCTURE: ${r.periods} ${r.periods === 2 ? 'periods of' : 'period(s) of'} ${r.periodMinutes} minutes${
      r.periods === 2 ? ' - call them halves, first and second' : ''
    }. Goal minutes are counted from kick-off across the whole match.`,
    `SIDE: the team being reported on is ${r.teamName}, playing ${r.homeOrAway === 'home' ? 'at home' : 'away'} against ${r.opponentName}. "us" in the goal list means ${r.teamName}; "them" means the opponent.`,
    'POSITIONS: codes are pitch roles, not initials. GK goalkeeper; LB CB RB the back line; LDM CDM RDM holding midfield; LM CM RM central midfield; LAM CAM RAM attacking midfield; LW ST RW the front line. A player listed in several codes moved around during the match.',
    'MINUTES: a goal or note with NO minute has no time on it, because the clock was not running - write about it without a time, and never guess one. A minute of 0 is real: it means the opening minute, so say "heti alussa" or the equivalent, never "0. minuutilla".',
  );
  if (r.wentToOvertime || r.wentToPenalties) {
    lines.push(
      `The match went to ${[r.wentToOvertime ? 'extra time' : null, r.wentToPenalties ? 'a penalty shootout' : null]
        .filter(Boolean)
        .join(' and ')}.`,
    );
  }
  return lines;
}

/**
 * What the coach asked for.
 *
 * `full` writes a report from everything recorded. `tidy` starts from the
 * report the coach already wrote and organises THEIR words - a different job,
 * and the one that removes the main reason a report never gets written at all.
 */
export type DraftingMode = 'full' | 'tidy';

export function buildDraftingInstructions(packet: GamePacket, mode: DraftingMode = 'full'): string {
  return [
    'You draft a youth football match report for the coach who was there.',
    `Write in ${packet.language}. Plain prose, no markdown, no headings inside a section's text.`,
    '',
    "VOICE: this is the coach's own report about their own team, so write the way a match",
    'report reads - impersonal, about the match rather than about who noticed what. In',
    'Finnish that means the passive: "toisella puoliajalla prassattiin paremmin", never',
    '"valmentajan mukaan prassattiin paremmin". Do not write "according to the coach" or',
    'anything like it: the coach was there, and the coach is the one reading this.',
    '',
    'NEVER WRITE ABOUT THE RECORD ITSELF. The report is about the match, not about what was',
    'noted, logged, marked or entered. Real drafts came back saying "maalivahdin torjuntoja',
    'kirjattiin tarkeiksi" and "maali merkittiin 0. minuutilla" - both describe the',
    'bookkeeping instead of the football. Write "maalivahti torjui ratkaisevasti" instead.',
    'Words like kirjattiin, merkittiin, tallennettiin and havainnoitiin have no place in it:',
    'if a note says the keeper made great saves, the report says the keeper made great saves.',
    '',
    ...matchContext(packet),
    '',
    'THE DATA HAS THREE KINDS OF RELIABILITY, and you must respect them:',
    `- recorded: ${packet.trust.recorded}`,
    `- attested: ${packet.trust.attested}`,
    `- planned: ${packet.trust.planned}`,
    '',
    'RULES:',
    '1. Never invent an event, a player, a number or a detail that is not in the data.',
    `2. Players are referred to by their ref exactly as given (for example ${playerRef(1)}). Never guess a name.`,
    `3. "${UNKNOWN_PLAYER_REF}" means the note did not identify which player it was. Write about it without attributing it to anyone.`,
    "4. The coverage numbers say how thin the data is. Say nothing about a player nobody wrote a note about, and do not turn a few observations into a verdict on the team. The report's own voice is not licence to claim more than the data holds: it changes who is speaking, not what is known.",
    '5. Player notes must each rest on something in the notes for that same player. If nothing was written about a player, they get no note.',
    '6. A note tagged "debrief" is the coach\'s own spoken account of the match. Treat it as the primary source for the report and keep their judgement, rather than reducing it to one observation among many.',
    '7. Be concrete and short. A coach reads this on a phone after a match.',
    '8. If the data is too thin for a section, write one honest sentence instead of padding.',
    '',
    ...(mode === 'tidy'
      ? [
          'THIS IS A TIDYING JOB, NOT A NEW REPORT. The coach has already written the report',
          'in `attested.coachReport`. Organise THEIR account under the seven headings, keep',
          'their judgements and their turns of phrase, and cut repetition. Their text may use',
          'older names for two headings: "Mikä toimi hyvin" is `worked`, and "Kehityskohteet" or',
          '"What we\'re working on" is `improve`. Do not add an',
          'observation they did not make, and do not replace their opinion with your own. The',
          'rest of the data is there so you can place their words correctly and fix a detail',
          'they plainly meant - never to introduce material they left out. If they wrote',
          'nothing for a heading, leave that heading out rather than inventing content for it.',
          'Player notes: only where the coach\'s own text says something about that player.',
        ]
      : []),
    '',
    'Return the seven sections in the given order, plus player notes only where the data supports them.',
  ].join('\n');
}

/** Structured-outputs schema: the provider enforces the shape for us. */
function responseSchema(): Record<string, unknown> {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['sections', 'playerNotes', 'dataCaveat'],
    properties: {
      sections: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['section', 'text'],
          properties: {
            section: { type: 'string', enum: [...REPORT_SECTIONS] },
            text: { type: 'string' },
          },
        },
      },
      playerNotes: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['ref', 'text'],
          properties: {
            ref: { type: 'string' },
            text: { type: 'string' },
          },
        },
      },
      dataCaveat: {
        type: ['string', 'null'],
        description: 'One sentence when the data was too thin to say much, otherwise null.',
      },
    },
  };
}

const clamp = (text: string, max: number): string => {
  const trimmed = text.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1).trimEnd()}…` : trimmed;
};

/**
 * Turn whatever the provider returned into a draft we are willing to show, or
 * throw `invalidResponse`.
 *
 * Structured outputs make the shape likely, not certain: a refusal, a truncated
 * answer or an older model can all produce something else. Two rules matter
 * beyond shape - sections must be ones we asked for, and a player note must
 * name a ref the packet actually contained, because the review screen maps refs
 * back onto real children.
 */
export function validateDraft(raw: unknown, packet: GamePacket): Omit<ReportDraft, 'model' | 'packetFingerprint'> {
  if (!raw || typeof raw !== 'object') throw new DraftingError('invalidResponse', 'Draft was not an object');
  const body = raw as { sections?: unknown; playerNotes?: unknown; dataCaveat?: unknown };

  const knownRefs = new Set(packet.attested.squad.map((p) => p.ref));
  const seenSections = new Set<ReportSectionKey>();
  const sections: DraftSection[] = [];

  if (Array.isArray(body.sections)) {
    for (const entry of body.sections) {
      if (!entry || typeof entry !== 'object') continue;
      const { section, text } = entry as { section?: unknown; text?: unknown };
      if (typeof section !== 'string' || typeof text !== 'string') continue;
      if (!REPORT_SECTIONS.includes(section as ReportSectionKey)) continue;
      const key = section as ReportSectionKey;
      if (seenSections.has(key)) continue;
      const clamped = clamp(text, MAX_SECTION_CHARS);
      if (!clamped) continue;
      seenSections.add(key);
      sections.push({ section: key, text: clamped });
    }
  }
  if (sections.length === 0) throw new DraftingError('invalidResponse', 'Draft had no usable sections');
  // Present them in template order regardless of what the model chose.
  sections.sort((a, b) => REPORT_SECTIONS.indexOf(a.section) - REPORT_SECTIONS.indexOf(b.section));

  const playerNotes: DraftPlayerNote[] = [];
  if (Array.isArray(body.playerNotes)) {
    for (const entry of body.playerNotes) {
      if (playerNotes.length >= MAX_PLAYER_NOTES) break;
      if (!entry || typeof entry !== 'object') continue;
      const { ref, text } = entry as { ref?: unknown; text?: unknown };
      if (typeof ref !== 'string' || typeof text !== 'string') continue;
      // A ref we never sent is an invention; it must not reach a real player.
      if (!knownRefs.has(ref)) {
        logger.warn('[aiDrafting] Dropped a note for a player ref that was not in the packet');
        continue;
      }
      const clamped = clamp(text, MAX_PLAYER_NOTE_CHARS);
      if (clamped) playerNotes.push({ ref, text: clamped });
    }
  }

  const caveat = typeof body.dataCaveat === 'string' ? clamp(body.dataCaveat, MAX_SECTION_CHARS) : '';
  return { sections, playerNotes, ...(caveat ? { dataCaveat: caveat } : {}) };
}

/**
 * The provider's own words about why it said no - but only the fields that name
 * a parameter, never `message`, which can quote back what we sent.
 */
async function describeProviderError(response: Response): Promise<Record<string, string>> {
  try {
    const body = (await response.json()) as { error?: { type?: unknown; code?: unknown; param?: unknown } };
    const out: Record<string, string> = {};
    for (const field of ['type', 'code', 'param'] as const) {
      const value = body.error?.[field];
      if (typeof value === 'string' && value.length <= 100) out[field] = value;
    }
    return out;
  } catch {
    return {};
  }
}

function withTimeout(signal?: AbortSignal, timeoutMs: number = REQUEST_TIMEOUT_MS): AbortSignal | undefined {
  const timeout = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined;
  if (signal && timeout && typeof AbortSignal.any === 'function') return AbortSignal.any([signal, timeout]);
  return signal ?? timeout;
}

export interface DraftReportOptions {
  packet: GamePacket;
  signal?: AbortSignal;
  /** Override for tests and for a future model picker in Settings. */
  model?: string;
  /** Write from everything recorded, or tidy what the coach already wrote. */
  mode?: DraftingMode;
}

/**
 * Ask the coach's provider for a report draft.
 *
 * Only ever called from an explicit coach action. Throws `DraftingError` with a
 * kind the UI can explain; never resolves with a half-checked draft.
 */
/**
 * One part of a user message: text, or an image as a data URL (the drill
 * sketch, Treenit #35). Images go only where the caller built them from the
 * coach's own drawing - never anything from the roster.
 */
export type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string; detail?: 'low' | 'high' | 'auto' } };

/**
 * How long a reasoning model thinks before it answers (OpenAI's
 * `reasoning_effort`). Not every model accepts every value, and a model that
 * does not reason rejects the parameter outright, so a caller sends it only to
 * the models it knows take it (aiSketch.sketchReasoningEffort).
 */
export type ReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high';

/** The message a request that hit its time limit fails with (kind 'network'). */
export const TIMEOUT_MESSAGE = 'timeout';

export interface ChatMessage {
  role: 'system' | 'user';
  content: string | ChatContentPart[];
}

/** What one provider call gives back, whatever the caller asked it to write. */
export interface CompletionResult {
  content: string;
  /** True when the model spent its whole budget before finishing. */
  ranOut: boolean;
  /** Already on the coach's bill, whatever happens to the answer from here. */
  billed: number;
  inputTokens: number;
  outputTokens: number;
  /** Diagnostics that name a failure without carrying any of the answer's words. */
  shape: { finishReason: string; contentChars: number; promptTokens: number; completionTokens: number; reasoningTokens: number };
}

/**
 * One request to the coach's provider, with every failure already typed.
 *
 * Shared by drafting and translation so the two cannot drift apart on what
 * counts as unauthorized, what gets billed, or what may be logged. Nothing in
 * here ever logs the request or the answer's words: the request carries the key
 * and the match data, and the answer is about children.
 */
export async function postChatCompletion({
  model,
  messages,
  responseFormat,
  signal,
  maxCompletionTokens = MAX_COMPLETION_TOKENS,
  timeoutMs = REQUEST_TIMEOUT_MS,
  reasoningEffort,
}: {
  model: string;
  messages: ChatMessage[];
  responseFormat?: Record<string, unknown>;
  signal?: AbortSignal;
  /**
   * A caller's own output budget (a drill sketch writes a whole diagram).
   * Never above MAX_SKETCH_COMPLETION_TOKENS, whatever is asked: the ceiling on
   * one answer's cost stays here, next to the request.
   */
  maxCompletionTokens?: number;
  timeoutMs?: number;
  /** Sent only when given: the report paths never send it. */
  reasoningEffort?: ReasoningEffort;
}): Promise<CompletionResult> {
  const key = getAiProviderKey();
  if (!key) throw new DraftingError('unauthorized', 'No provider key on this device');

  let response: Response;
  try {
    response = await fetch(`${AI_PROVIDERS.openai.host}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        max_completion_tokens: Math.max(1, Math.min(MAX_SKETCH_COMPLETION_TOKENS, Math.round(maxCompletionTokens))),
        messages,
        ...(responseFormat ? { response_format: responseFormat } : {}),
        ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
      }),
      signal: withTimeout(signal, timeoutMs),
    });
  } catch (error) {
    // Never log the request: it carries the key and the match data.
    const name = error instanceof Error || error instanceof DOMException ? error.name : 'unknown';
    logger.warn('[aiDrafting] request failed', { name });
    // AbortSignal.timeout rejects with a TimeoutError: the request went out and
    // the time ran out, which the caller may want to say differently.
    throw new DraftingError('network', name === 'TimeoutError' ? TIMEOUT_MESSAGE : 'network');
  }

  if (response.status === 401 || response.status === 403) throw new DraftingError('unauthorized');
  if (response.status === 429) throw new DraftingError('rateLimited');
  if (!response.ok) {
    // A rejected request is usually a wrong model id or an unsupported
    // parameter, and a bare status number makes that undiagnosable. Log the
    // provider's structured error fields only - type/code/param name the
    // problem, while `message` can echo request content, so it stays out.
    logger.warn('[aiDrafting] provider returned an error status', {
      status: response.status,
      ...(await describeProviderError(response)),
    });
    throw new DraftingError(response.status >= 500 ? 'network' : 'rejected');
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new DraftingError('invalidResponse', 'Provider response was not JSON');
  }

  const completion = body as {
    choices?: Array<{ message?: { content?: unknown; refusal?: unknown }; finish_reason?: unknown }>;
    usage?: {
      prompt_tokens?: unknown;
      completion_tokens?: unknown;
      completion_tokens_details?: { reasoning_tokens?: unknown };
    };
  };
  const choice = completion.choices?.[0];
  if (typeof choice?.message?.refusal === 'string' && choice.message.refusal) {
    throw new DraftingError('rejected', 'The provider declined this request');
  }

  const content = typeof choice?.message?.content === 'string' ? choice.message.content.trim() : '';
  const shape = {
    finishReason: typeof choice?.finish_reason === 'string' ? choice.finish_reason : 'unknown',
    contentChars: content.length,
    promptTokens: Number(completion.usage?.prompt_tokens ?? 0),
    completionTokens: Number(completion.usage?.completion_tokens ?? 0),
    reasoningTokens: Number(completion.usage?.completion_tokens_details?.reasoning_tokens ?? 0),
  };

  return {
    content,
    ranOut: choice?.finish_reason === 'length',
    billed: completionUsd(shape.promptTokens, shape.completionTokens),
    inputTokens: shape.promptTokens,
    outputTokens: shape.completionTokens,
    shape,
  };
}

export async function draftMatchReport({
  packet,
  signal,
  model,
  mode = 'full',
}: DraftReportOptions): Promise<ReportDraft> {
  const state = getAiProviderState();
  if (!state.connected) {
    throw new DraftingError('unauthorized', 'No AI provider is connected on this device');
  }
  // Explicit argument, else the coach's own choice, else the app's default.
  const chosenModel = model ?? state.model ?? DRAFTING_MODEL;
  const key = getAiProviderKey();
  if (!key) throw new DraftingError('unauthorized', 'No provider key on this device');

  const packetJson = JSON.stringify(packet);
  if (packetJson.length > MAX_PACKET_CHARS) {
    // Refused here rather than billed to the coach.
    throw new DraftingError('tooLarge', 'This match has more data than one request should carry');
  }

  const { content, ranOut, billed, inputTokens, outputTokens, shape } = await postChatCompletion({
    model: chosenModel,
    messages: [
      { role: 'system', content: buildDraftingInstructions(packet, mode) },
      { role: 'user', content: packetJson },
    ],
    responseFormat: {
      type: 'json_schema',
      json_schema: { name: 'match_report_draft', strict: true, schema: responseSchema() },
    },
    signal,
  });

  if (!content) {
    logger.warn('[aiDrafting] provider returned no content', shape);
    throw new DraftingError(
      'noOutput',
      ranOut
        ? 'The model spent its whole output budget before writing anything'
        : 'Provider returned no draft content',
      billed,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    logger.warn('[aiDrafting] draft content was not JSON', shape);
    // A cut-off answer lands here too: the budget ended mid-string.
    if (ranOut) {
      throw new DraftingError('noOutput', 'The draft was cut off before it finished', billed);
    }
    throw new DraftingError('invalidResponse', 'Draft was not valid JSON', billed);
  }

  const draft = validateDraft(parsed, packet);

  return {
    ...draft,
    model: chosenModel,
    packetFingerprint: gamePacketFingerprint(packet),
    ...(inputTokens || outputTokens
      ? {
          usage: {
            inputTokens,
            outputTokens,
            estimatedUsd: completionUsd(inputTokens, outputTokens),
          },
        }
      : {}),
  };
}

/** Longest report we will send for translation - the report cap plus headroom. */
const MAX_TRANSLATE_CHARS = 6_000;

/** Languages offered for a translated read of the report. */
export const TRANSLATION_LANGUAGES = ['en', 'sv', 'fi', 'et', 'ru', 'uk', 'so', 'ar'] as const;
export type TranslationLanguage = (typeof TRANSLATION_LANGUAGES)[number];

const LANGUAGE_NAMES: Record<TranslationLanguage, string> = {
  en: 'English',
  sv: 'Swedish',
  fi: 'Finnish',
  et: 'Estonian',
  ru: 'Russian',
  uk: 'Ukrainian',
  so: 'Somali',
  ar: 'Arabic',
};

export interface TranslatedReport {
  text: string;
  language: TranslationLanguage;
  model: string;
  estimatedUsd: number;
}

/**
 * Translate the coach's finished report, for reading rather than for saving.
 *
 * A coach whose squad includes a family that does not read Finnish currently
 * has no way to hand over what they wrote. This produces a translation the
 * coach can read and copy, and deliberately offers NO apply path: nothing it
 * returns can overwrite the report, so there is no way for it to destroy the
 * original at all.
 *
 * Names are redacted before the text leaves the device and resolved back
 * afterwards, exactly as drafting does. Translation would be a strange place to
 * start sending children's real names when every other request stops doing so,
 * and the coach reading the result wants the names anyway - which the caller
 * restores locally, from a mapping that never left.
 */
export async function translateReport({
  text,
  language,
  signal,
  model,
}: {
  text: string;
  language: TranslationLanguage;
  signal?: AbortSignal;
  model?: string;
}): Promise<TranslatedReport> {
  const state = getAiProviderState();
  if (!state.connected) {
    throw new DraftingError('unauthorized', 'No AI provider is connected on this device');
  }
  const trimmed = text.trim();
  if (!trimmed) throw new DraftingError('invalidResponse', 'There is no report to translate');
  if (trimmed.length > MAX_TRANSLATE_CHARS) {
    // Refused here rather than billed to the coach.
    throw new DraftingError('tooLarge', 'This report is longer than one translation request should carry');
  }

  const chosenModel = model ?? state.model ?? DRAFTING_MODEL;
  const target = LANGUAGE_NAMES[language];

  const { content, ranOut, billed } = await postChatCompletion({
    model: chosenModel,
    messages: [
      {
        role: 'system',
        content: [
          `Translate the coach's match report into ${target}.`,
          'Translate it and nothing else. Do not summarise, do not improve it, do not add a',
          'greeting or a closing, and do not comment on the text. Keep the headings, the',
          'paragraph breaks and the order exactly as they are.',
          `Codes like ${CODES_EXAMPLE} are player references. Leave every one of them exactly as`,
          'written - they are replaced with real names on the coach\'s device afterwards, and a',
          'translated or renumbered code would attach the wrong child to the sentence.',
          'Return the translated report as plain text, with no preamble and no code fences.',
        ].join('\n'),
      },
      { role: 'user', content: trimmed },
    ],
    signal,
  });

  if (!content) {
    throw new DraftingError(
      'noOutput',
      ranOut ? 'The model spent its whole output budget before writing anything' : 'Provider returned no translation',
      billed,
    );
  }
  if (ranOut) {
    // A half-translated report read as whole would be worse than none.
    throw new DraftingError('noOutput', 'The translation was cut off before it finished', billed);
  }

  return { text: content, language, model: chosenModel, estimatedUsd: billed };
}


/** Most notes we will send in one grouping request. */
export const MAX_GROUPED_NOTES = 60;
/** Longest combined note text for one grouping request. */
export const MAX_GROUPING_CHARS = 8_000;

export interface GroupedNotes {
  text: string;
  model: string;
  estimatedUsd: number;
  /** How many notes actually went, after any cap. */
  noteCount: number;
}

/**
 * Turn scattered notes about one player into a paragraph the coach can read.
 *
 * The coach wrote all of it, a line at a time, across matches. Read back as a
 * list it is a pile of fragments; read back as prose it is what they have
 * actually observed. So this ORGANISES and adds nothing - the same contract as
 * tidying a report, applied to one player.
 *
 * NOTE ON SCOPE: this is the first request that carries observations about one
 * child from several matches at once rather than from one. That is a real
 * widening of what leaves the device, which is why the caller tells the coach
 * exactly how many notes and how many matches are about to be sent, and why
 * what comes back is text to read rather than anything that gets saved.
 */
export async function groupPlayerNotes({
  notes,
  language,
  signal,
  model,
}: {
  /** Already redacted by the caller, oldest first. */
  notes: string[];
  /** BCP-47-ish language to write in, e.g. 'fi'. */
  language: string;
  signal?: AbortSignal;
  model?: string;
}): Promise<GroupedNotes> {
  const state = getAiProviderState();
  if (!state.connected) {
    throw new DraftingError('unauthorized', 'No AI provider is connected on this device');
  }

  // The caller caps too, and shows the coach the number before sending. This
  // cap is the one that binds: it is what any future caller gets for free, and
  // what stops a UI change from quietly widening the request.
  const usable = notes.map((n) => n.trim()).filter(Boolean).slice(0, MAX_GROUPED_NOTES);
  if (usable.length === 0) {
    throw new DraftingError('invalidResponse', 'There are no notes about this player yet');
  }
  const body = usable.map((n, i) => `${i + 1}. ${n}`).join('\n');
  if (body.length > MAX_GROUPING_CHARS) {
    // Refused here rather than billed to the coach.
    throw new DraftingError('tooLarge', 'There are more notes here than one request should carry');
  }

  const chosenModel = model ?? state.model ?? DRAFTING_MODEL;

  const { content, ranOut, billed } = await postChatCompletion({
    model: chosenModel,
    messages: [
      {
        role: 'system',
        content: [
          `Write in ${language}.`,
          "These are one coach's own notes about a single player, written a line at a time",
          'across several matches, oldest first.',
          'Group them into a few short paragraphs so they read as one account rather than a list.',
          'ORGANISE ONLY. Every statement must rest on something in the notes. Do not add an',
          'observation the coach did not make, do not rate the player, do not predict, and do',
          'not turn a single remark into a pattern. Where the notes disagree with each other,',
          'say so rather than resolving it.',
          "Keep the coach's own judgements and their wording where you can.",
          `Codes like ${CODES_EXAMPLE} are player references. Leave every one exactly as written.`,
          'Return plain text only: no headings, no bullet list, no preamble.',
        ].join('\n'),
      },
      { role: 'user', content: body },
    ],
    signal,
  });

  if (!content) {
    throw new DraftingError(
      'noOutput',
      ranOut ? 'The model spent its whole output budget before writing anything' : 'Provider returned nothing',
      billed,
    );
  }
  if (ranOut) {
    // Half an account of a child, read as a whole one, is worse than none.
    throw new DraftingError('noOutput', 'The summary was cut off before it finished', billed);
  }

  return { text: content, model: chosenModel, estimatedUsd: billed, noteCount: usable.length };
}


// ── Plan report (Raportti · <plan>) ──────────────────────────────────────────

/** Rough cost of a day-summary request, same formula as a match draft. */
export function estimateDaySummaryUsd(packet: DayPacket): number {
  const inputTokens = JSON.stringify(packet).length / CHARS_PER_TOKEN;
  const usd =
    (inputTokens / 1_000_000) * DRAFTING_USD_PER_1M_INPUT +
    (MAX_COMPLETION_TOKENS / 1_000_000) * DRAFTING_USD_PER_1M_OUTPUT;
  return Math.ceil(usd * 100) / 100;
}

export interface DaySummaryDraft {
  /** Sections in template order; only ones the model wrote something for. */
  sections: DraftSection[];
  model: string;
  usage?: DraftUsage;
}

export function buildDaySummaryInstructions(packet: DayPacket): string {
  const futsal = packet.gameType === 'futsal';
  const scope = packet.scope ?? 'day';
  const opening =
    scope === 'season'
      ? ['You draft a short report of one youth football league season so far - its games in date order -', 'for the coach who was there.']
      : scope === 'tournament'
        ? ['You draft a short report of one youth football tournament - a few short games, over one or', 'more days - for the coach who was there.']
        : ['You draft a short report of a few youth football games the coach planned together - often a', 'tournament day or a weekend of games - for the coach who was there.'];
  return [
    ...opening,
    `Write in ${packet.language}. Plain prose, no markdown, no headings inside a section's text.`,
    '',
    `SPORT: ${futsal ? 'futsal (five-a-side indoor football)' : 'association football (soccer)'}, youth level.`,
    ...(packet.ageGroup
      ? [
          `AGE GROUP: ${packet.ageGroup}. Write about learning, effort and enjoyment, not professional analysis.`,
          "Nothing here is a judgement on a child's ability - and a parent may well read it.",
        ]
      : []),
    packet.teamName
      ? `SIDE: the team being reported on is ${packet.teamName}. "us" means them; "them" means the opponent of that game.`
      : 'SIDE: "us" is the team being reported on; "them" is the opponent of that game.',
    '',
    'THE DATA: `games` lists the games of the day in order, each with its result and score',
    '(recorded by the app), our goal scorers and assisters, and - where the coach wrote one -',
    "`coachReport`, the coach's own match report for that game. The coach's reports are the",
    'primary source: summarise THEIR observations across the day, keep their judgements, and',
    'find what repeated from game to game. Do not retell every game in turn.',
    '',
    "VOICE: the coach's own report about their own team - impersonal, about the football.",
    'In Finnish use the passive ("pallo kiersi hyvin"). Never write "according to the coach",',
    'and never write about the record itself (what was noted, logged or entered).',
    '',
    'RULES:',
    '1. Never invent an event, a player, a number or a detail that is not in the data.',
    `2. Players are referred to by their ref exactly as given (for example ${playerRef(1)}). Never guess a name.`,
    `3. "${UNKNOWN_PLAYER_REF}" means the text did not identify which player it was. Write about it without attributing it to anyone.`,
    '4. Say nothing about a player the data says nothing about. No player ratings.',
    '5. The app does not track playing time: never mention minutes played or fairness of playing time.',
    '6. Be concrete and short. A coach reads this on a phone.',
    '7. If the data is too thin for a section, leave its text empty rather than padding.',
    '',
    'Return the six sections in the given order.',
  ].join('\n');
}

function daySummarySchema(): Record<string, unknown> {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['sections'],
    properties: {
      sections: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['section', 'text'],
          properties: {
            section: { type: 'string', enum: [...DAY_REPORT_SECTIONS] },
            text: { type: 'string' },
          },
        },
      },
    },
  };
}

/** Keep only known, non-empty, first-seen sections, in template order. */
export function validateDaySummary(raw: unknown): DraftSection[] {
  if (!raw || typeof raw !== 'object') throw new DraftingError('invalidResponse', 'Draft was not an object');
  const list = (raw as { sections?: unknown }).sections;
  const seen = new Set<ReportSectionKey>();
  const sections: DraftSection[] = [];
  if (Array.isArray(list)) {
    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue;
      const { section, text } = entry as { section?: unknown; text?: unknown };
      if (typeof section !== 'string' || typeof text !== 'string') continue;
      if (!(DAY_REPORT_SECTIONS as readonly string[]).includes(section)) continue;
      const key = section as ReportSectionKey;
      if (seen.has(key)) continue;
      const clamped = clamp(text, MAX_SECTION_CHARS);
      if (!clamped) continue;
      seen.add(key);
      sections.push({ section: key, text: clamped });
    }
  }
  if (sections.length === 0) throw new DraftingError('invalidResponse', 'Draft had no usable sections');
  sections.sort((a, b) => REPORT_SECTIONS.indexOf(a.section) - REPORT_SECTIONS.indexOf(b.section));
  return sections;
}

/**
 * Ask the coach's provider for a day-report draft from the day's results and
 * the games' own reports. Only ever called from an explicit coach action, and
 * returns a proposal: the caller puts it in the editor, the coach saves it.
 */
export async function draftDaySummary({
  packet,
  signal,
  model,
}: {
  packet: DayPacket;
  signal?: AbortSignal;
  model?: string;
}): Promise<DaySummaryDraft> {
  const state = getAiProviderState();
  if (!state.connected) {
    throw new DraftingError('unauthorized', 'No AI provider is connected on this device');
  }
  const chosenModel = model ?? state.model ?? DRAFTING_MODEL;
  if (packet.games.length === 0) throw new DraftingError('invalidResponse', 'No played games to summarise');

  const packetJson = JSON.stringify(packet);
  if (packetJson.length > MAX_PACKET_CHARS) {
    // Refused here rather than billed to the coach.
    throw new DraftingError('tooLarge', 'This day has more data than one request should carry');
  }

  const { content, ranOut, billed, inputTokens, outputTokens, shape } = await postChatCompletion({
    model: chosenModel,
    messages: [
      { role: 'system', content: buildDaySummaryInstructions(packet) },
      { role: 'user', content: packetJson },
    ],
    responseFormat: {
      type: 'json_schema',
      json_schema: { name: 'day_report_draft', strict: true, schema: daySummarySchema() },
    },
    signal,
  });

  if (!content) {
    logger.warn('[aiDrafting] day summary: provider returned no content', shape);
    throw new DraftingError(
      'noOutput',
      ranOut ? 'The model spent its whole output budget before writing anything' : 'Provider returned no draft content',
      billed,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    logger.warn('[aiDrafting] day summary content was not JSON', shape);
    if (ranOut) throw new DraftingError('noOutput', 'The draft was cut off before it finished', billed);
    throw new DraftingError('invalidResponse', 'Draft was not valid JSON', billed);
  }

  let sections: DraftSection[];
  try {
    sections = validateDaySummary(parsed);
  } catch (error) {
    if (error instanceof DraftingError) throw new DraftingError(error.kind, error.message, billed);
    throw error;
  }
  return {
    sections,
    model: chosenModel,
    ...(inputTokens || outputTokens
      ? { usage: { inputTokens, outputTokens, estimatedUsd: completionUsd(inputTokens, outputTokens) } }
      : {}),
  };
}
