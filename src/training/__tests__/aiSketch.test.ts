/**
 * "Luonnostele (AI)" (Treenit #35): the sketch -> drill request and the
 * answer -> Drill mapping.
 *
 * @critical - this spends the coach's money on their own key, and whatever
 * comes back opens in the editor. The key must stay in the Authorization
 * header only, a partly bad answer must open what is valid (never throw), and
 * nothing from the answer may escape the app's own normalizer.
 *
 * fetch is mocked throughout: no test ever calls a real provider.
 */
import {
  acceptAiConsent,
  getAiProviderState,
  primeAccountModelIdsForTests,
  resetAiProviderStateForTests,
  setAiModel,
  setAiProviderKey,
  setAiSketchModel,
} from '@/utils/aiProvider';
import { MAX_SKETCH_COMPLETION_TOKENS, TIMEOUT_MESSAGE, completionUsd, resolveModelFrom } from '@/utils/aiDrafting';
import { setLabsEnabled } from '@/utils/labs';
import {
  DRILL_SKETCH_MODEL,
  SKETCH_CUT_OFF,
  SKETCH_TIMEOUT_MS,
  buildSketchInstructions,
  buildSketchUserContent,
  draftDrillFromSketch,
  drillToSketchAnswer,
  estimateSketchUsd,
  isVisionModel,
  mapSketchAnswer,
  sketchReasoningEffort,
  sketchResponseSchema,
  SKETCH_NOTE_MAX,
  type SketchInput,
  SKETCH_IDEA_MAX as IDEA_MAX_FOR_DICTATION,
  appendDictatedIdea,
  sketchDictationLanguage,
  sketchDictationPrompt,
} from '../aiSketch';
import { getStarterDrills } from '../starterDrills';
import { TRAINING_LIMITS } from '../types';

jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), info: jest.fn() },
}));

const KEY = 'sk-proj-sketchtestkey1234';
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const fetchMock = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  resetAiProviderStateForTests();
  setLabsEnabled(true);
  global.fetch = fetchMock as unknown as typeof fetch;
  // The account's model list, as GET /v1/models would give it (no request in these tests).
  primeAccountModelIdsForTests([DRILL_SKETCH_MODEL, 'gpt-6-luna', 'gpt-4.1-mini', 'gpt-5-nano']);
});

const connect = () => {
  acceptAiConsent();
  setAiProviderKey(KEY);
};

const input = (over: Partial<SketchInput> = {}): SketchInput => ({
  area: 'half',
  strokes: [{ points: [[10, 20], [30.04, 40.06]], color: 'white' }],
  idea: '3v1 rondo, kaksi kosketusta',
  players: 8,
  minutes: 12,
  language: 'fi',
  gameType: 'soccer',
  ...over,
});

/** A valid answer in the schema's shape. */
const answer = (over: Record<string, unknown> = {}, diagramOver: Record<string, unknown> = {}) => ({
  name: 'Rondo 3v1',
  category: 'rondo',
  durationMinutes: 12,
  description: 'Kolme reunalla, yksi keskellä.',
  pointsHeading: 'technical',
  coachingPoints: ['Avaa syöttölinja', 'Kaksi kosketusta'],
  playersMin: 4,
  playersMax: 8,
  ageMin: 9,
  ageMax: 12,
  easier: 'Isompi ruutu.',
  harder: null,
  equipment: [{ type: 'kartiot', quantity: 4 }],
  diagram: {
    area: 'grid',
    teams: { A: 'red', B: null },
    players: [
      { id: 'p1', x: 14, y: 50, side: 'A', label: '1', gk: false },
      { id: 'p2', x: 54, y: 50, side: 'A', label: null, gk: false },
      { id: 'p3', x: 34, y: 50, side: 'B', label: null, gk: false },
    ],
    objects: [{ id: 'o1', type: 'ball', x: 16, y: 52, color: null, rot: null, label: null }],
    arrows: [{ kind: 'pass', from: { x: 16, y: 50 }, to: { x: 52, y: 50 }, via: [], bend: 0.2, n: 1 }],
    zones: [{ kind: 'rect', x: 10, y: 20, w: 48, h: 60, x2: null, y2: null, shade: 'light', color: null }],
    texts: [{ x: 34, y: 10, text: '10 m' }],
    phases: [{ at: [{ id: 'o1', x: 52, y: 50 }, { id: 'p3', x: 40, y: 50 }], arrows: [] }],
    ...diagramOver,
  },
  ...over,
});

const okResponse = (payload: unknown, usage?: Record<string, number>) => ({
  ok: true,
  status: 200,
  json: async () => ({
    choices: [{ message: { content: typeof payload === 'string' ? payload : JSON.stringify(payload) }, finish_reason: 'stop' }],
    ...(usage ? { usage } : {}),
  }),
});

const opts = { area: 'grid' as const, gameType: 'soccer' as const, now: '2026-12-08T10:00:00.000Z' };

describe('mapSketchAnswer: answer -> Drill', () => {
  /** @critical a valid answer becomes an own, unsaved-shape drill with its diagram. */
  it('maps a valid answer into the app\'s Drill and diagram', () => {
    const result = mapSketchAnswer(answer(), opts)!;
    expect(result.dropped).toBe(0);
    const { drill } = result;
    expect(drill).toMatchObject({
      name: 'Rondo 3v1',
      category: 'rondo',
      durationMinutes: 12,
      pointsHeading: 'technical',
      coachingPoints: ['Avaa syöttölinja', 'Kaksi kosketusta'],
      playersMin: 4,
      playersMax: 8,
      ageMin: 9,
      ageMax: 12,
      easier: 'Isompi ruutu.',
      source: 'own',
      isFavorite: false,
      gameType: 'soccer',
    });
    expect(drill.harder).toBeUndefined();
    expect(drill.id).toMatch(/^drill/);
    const d = drill.diagram!;
    expect(d.area).toBe('grid');
    expect(d.teams).toEqual({ A: 'red' });
    expect(d.players.map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
    expect(d.players[0].label).toBe('1');
    expect(d.arrows[0]).toEqual({ kind: 'pass', from: [16, 50], to: [52, 50], bend: 0.2, n: 1 });
    expect(d.zones).toHaveLength(1);
    expect(d.texts[0].text).toBe('10 m');
    expect(d.phases).toEqual([{ at: { o1: { x: 52, y: 50 }, p3: { x: 40, y: 50 } }, arrows: [] }]);
  });

  it('a starter drill written as an answer maps back to the same picture', () => {
    const starter = getStarterDrills('fi').find((d) => d.id === 'starter_rondo_4v1')!;
    const { drill, dropped } = mapSketchAnswer(drillToSketchAnswer(starter), opts)!;
    expect(dropped).toBe(0);
    expect(drill.name).toBe(starter.name);
    expect(drill.diagram!.players).toEqual(starter.diagram!.players);
    expect(drill.diagram!.arrows).toEqual(starter.diagram!.arrows);
    expect(drill.diagram!.phases).toHaveLength(starter.diagram!.phases!.length);
    // Owner r16: the few-shot carries its Ruutu size, the coach and the ball pile; the answer is on the r16 scale.
    expect(drill.diagram!.area).toBe(starter.diagram!.area);
    expect(drill.diagram!.gridSize).toEqual(starter.diagram!.gridSize);
    expect(drill.diagram!.objects.map((o) => o.type)).toEqual(starter.diagram!.objects.map((o) => o.type));
    expect(drill.diagram!.sizes).toBe(2);
  });

  /** Owner r17: the model may answer on the eighth; an area it does not know falls back to the sheet's. */
  it('an answer on the eighth keeps it; an unknown area falls back to the sheet\'s', () => {
    expect(mapSketchAnswer(answer({}, { area: 'eighth' }), opts)!.drill.diagram!.area).toBe('eighth');
    expect(mapSketchAnswer(answer({}, { area: 'sixteenth' }), opts)!.drill.diagram!.area).toBe('grid');
  });

  /** @critical a partly bad answer opens what is valid and counts what was left out. */
  it('drops invalid items, keeps the rest and counts them', () => {
    const raw = answer(
      {},
      {
        players: [
          { id: 'p1', x: 14, y: 50, side: 'A', label: null, gk: false },
          { id: 'p1', x: 20, y: 50, side: 'A', label: null, gk: false }, // duplicate id
          { id: 'p2', x: 'x', y: 50, side: 'A', label: null, gk: false }, // not a number
          { id: 'p3', x: 20, y: 50, side: 'Z', label: null, gk: false }, // unknown side
        ],
        objects: [
          { id: 'o1', type: 'ball', x: 16, y: 52, color: null, rot: null, label: null },
          { id: 'o2', type: 'trampoline', x: 16, y: 52, color: null, rot: null, label: null },
        ],
        arrows: [
          { kind: 'pass', from: { x: 16, y: 50 }, to: { x: 52, y: 50 }, via: [], bend: null, n: null },
          { kind: 'teleport', from: { x: 16, y: 50 }, to: { x: 52, y: 50 }, via: [], bend: null, n: null },
        ],
        phases: [{ at: [{ id: 'ghost', x: 10, y: 10 }, { id: 'p1', x: 30, y: 50 }], arrows: [] }],
      },
    );
    const result = mapSketchAnswer(raw, opts)!;
    const d = result.drill.diagram!;
    expect(d.players.map((p) => p.id)).toEqual(['p1']);
    expect(d.objects.map((o) => o.type)).toEqual(['ball']);
    expect(d.arrows).toHaveLength(1);
    expect(d.phases![0].at).toEqual({ p1: { x: 30, y: 50 } });
    // 3 players + 1 object + 1 arrow + 1 unknown frame id.
    expect(result.dropped).toBe(6);
  });

  it('pulls a point just off the board onto it, drops one far outside', () => {
    const raw = answer({}, {
      players: [
        { id: 'p1', x: 69.5, y: -1, side: 'A', label: null, gk: false },
        { id: 'p2', x: 120, y: 50, side: 'A', label: null, gk: false },
        { id: 'p3', x: 34, y: 300, side: 'B', label: null, gk: false },
      ],
      phases: [],
      zones: [{ kind: 'rect', x: 10, y: 20, w: 200, h: 60, x2: null, y2: null, shade: null, color: null }],
    });
    const result = mapSketchAnswer(raw, opts)!;
    expect(result.drill.diagram!.players).toEqual([{ id: 'p1', x: 68, y: 0, side: 'A' }]);
    expect(result.drill.diagram!.zones).toHaveLength(0);
    expect(result.dropped).toBe(3);
  });

  it(`keeps at most ${TRAINING_LIMITS.DIAGRAM_FRAMES_MAX} frames and ${TRAINING_LIMITS.DIAGRAM_VIA_MAX} waypoints`, () => {
    const frame = { at: [{ id: 'p1', x: 20, y: 50 }], arrows: [] };
    const via = Array.from({ length: 11 }, (_, i) => ({ x: 10 + i, y: 30 }));
    const raw = answer({}, {
      // Two more than the limit's five phases (six frames).
      phases: Array.from({ length: TRAINING_LIMITS.DIAGRAM_FRAMES_MAX + 1 }, () => frame),
      arrows: [{ kind: 'drib', from: { x: 5, y: 30 }, to: { x: 60, y: 30 }, via, bend: 0.5, n: null }],
    });
    const result = mapSketchAnswer(raw, opts)!;
    const d = result.drill.diagram!;
    expect(d.phases).toHaveLength(TRAINING_LIMITS.DIAGRAM_FRAMES_MAX - 1);
    expect(d.arrows[0].via).toHaveLength(TRAINING_LIMITS.DIAGRAM_VIA_MAX);
    // A route has no bend as well.
    expect(d.arrows[0].bend).toBeUndefined();
    expect(result.dropped).toBe(2 + 3);
  });

  it('caps the item lists at the diagram limit', () => {
    const players = Array.from({ length: TRAINING_LIMITS.DIAGRAM_ITEMS_MAX + 5 }, (_, i) => ({
      id: `p${i + 1}`, x: 10, y: 10, side: 'A', label: null, gk: false,
    }));
    const result = mapSketchAnswer(answer({}, { players, phases: [] }), opts)!;
    expect(result.drill.diagram!.players).toHaveLength(TRAINING_LIMITS.DIAGRAM_ITEMS_MAX);
    expect(result.dropped).toBe(5);
  });

  /** @critical garbage never throws; nothing usable is null. */
  it('garbage: null for nothing usable, never a throw', () => {
    for (const raw of [null, 'text', 42, [], {}, { name: '', diagram: 'x' }, { diagram: { players: 'x' } }]) {
      expect(() => mapSketchAnswer(raw, opts)).not.toThrow();
      expect(mapSketchAnswer(raw, opts)).toBeNull();
    }
  });

  it('a name-only answer opens with defaults; a nameless picture keeps an empty name for the coach', () => {
    const named = mapSketchAnswer({ name: 'Idea' }, { ...opts, minutes: 15 })!;
    expect(named.drill).toMatchObject({ name: 'Idea', category: 'other', durationMinutes: 15, diagram: null });
    const nameless = mapSketchAnswer(answer({ name: '', description: '', coachingPoints: [] }), opts)!;
    expect(nameless.drill.name).toBe('');
    expect(nameless.drill.diagram!.players).toHaveLength(3);
  });

  it('caps over-long texts with the normalizer', () => {
    const result = mapSketchAnswer(answer({ name: 'x'.repeat(500), easier: 'y'.repeat(5000) }), opts)!;
    expect(result.drill.name).toHaveLength(TRAINING_LIMITS.NAME_MAX);
    expect(result.drill.easier).toHaveLength(TRAINING_LIMITS.ADAPT_MAX);
  });
});

describe('the request', () => {
  it('the user message carries the data as text and the sketch as a low-detail PNG', () => {
    const parts = buildSketchUserContent(input(), PNG);
    expect(parts).toHaveLength(2);
    expect(parts[1]).toEqual({ type: 'image_url', image_url: { url: PNG, detail: 'low' } });
    const data = JSON.parse((parts[0] as { text: string }).text);
    expect(data).toEqual({
      area: 'half',
      idea: '3v1 rondo, kaksi kosketusta',
      hints: { players: 8, minutes: 12, age: null },
      strokes: [{ color: 'white', points: [[10, 20], [30, 40.1]] }],
    });
    // A JPEG data URL goes too (the smaller encoding is picked); anything else is not sent as an image.
    expect(buildSketchUserContent(input(), 'data:image/jpeg;base64,/9j/4AAQ')).toHaveLength(2);
    expect(buildSketchUserContent(input(), 'https://example.com/x.png')).toHaveLength(1);
    expect(buildSketchUserContent(input(), null)).toHaveLength(1);
  });

  it('the instructions give the coordinate system, the output language and an example', () => {
    const fi = buildSketchInstructions('fi');
    expect(fi).toContain('x 0..68');
    expect(fi).toContain('y 0..100');
    expect(fi).toContain('in Finnish');
    expect(fi).toContain('Rondo 4v1');
    expect(buildSketchInstructions('en')).toContain('in English');
    // The quarter (option A, owner 2026-12-12): a true quarter, its half goal and boxes at the top right.
    expect(fi).toContain('"quarter" = a true quarter of a full pitch');
    expect(fi).toContain('the goal cut in half at the top right');
    expect(fi).toContain('half the penalty area');
    expect(fi).not.toContain('small-sided pitch');
  });

  it('the schema is strict: every object closes its properties and requires them all', () => {
    const walk = (node: unknown): void => {
      if (!node || typeof node !== 'object') return;
      const n = node as Record<string, unknown>;
      if (n.type === 'object') {
        expect(n.additionalProperties).toBe(false);
        expect([...(n.required as string[])].sort()).toEqual(Object.keys(n.properties as object).sort());
      }
      Object.values(n).forEach(walk);
    };
    walk(sketchResponseSchema());
  });

  it('picks a vision model; names the fallback instead of swapping silently', () => {
    expect(isVisionModel('gpt-5-mini')).toBe(true);
    expect(isVisionModel('gpt-4.1-nano')).toBe(true);
    expect(isVisionModel('gpt-4o-mini')).toBe(true);
    expect(isVisionModel('gpt-6.1-terra')).toBe(true);
    expect(isVisionModel('gpt-6-luna')).toBe(true);
    expect(isVisionModel('gpt-3.5-turbo')).toBe(false);
    expect(resolveModelFrom('sketch', null, null)).toEqual({ model: DRILL_SKETCH_MODEL, replaced: null, reason: null });
    expect(resolveModelFrom('sketch', 'gpt-4.1-mini', ['gpt-4.1-mini'])).toEqual({ model: 'gpt-4.1-mini', replaced: null, reason: null });
    expect(resolveModelFrom('sketch', 'gpt-3.5-turbo-mini', null)).toEqual({ model: DRILL_SKETCH_MODEL, replaced: 'gpt-3.5-turbo-mini', reason: 'noVision' });
  });

  /** @critical a model that does not reason rejects the parameter: it goes only to reasoning models. */
  it('sends a low thinking budget only to reasoning models', () => {
    for (const m of ['gpt-6.1-terra', 'gpt-6-luna', 'gpt-6.2-sol', 'gpt-5-mini', 'gpt-5.1-mini', 'o3-mini', 'o4-mini', 'o1']) {
      expect(sketchReasoningEffort(m)).toBe('low');
    }
    for (const m of ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4.1-nano', 'gpt-5-chat-latest', 'gpt-3.5-turbo']) {
      expect(sketchReasoningEffort(m)).toBeUndefined();
    }
  });

  it('a sketch has 180 s; the default model is a fast vision model with its own price', () => {
    expect(SKETCH_TIMEOUT_MS).toBe(180_000);
    expect(isVisionModel(DRILL_SKETCH_MODEL)).toBe(true);
    expect(sketchReasoningEffort(DRILL_SKETCH_MODEL)).toBe('low');
    expect(completionUsd(1_000_000, 0, 'gpt-6-luna')).toBeLessThan(completionUsd(1_000_000, 0, DRILL_SKETCH_MODEL));
  });

  it('estimates a small cost before sending, at the model\'s own price', () => {
    const usd = estimateSketchUsd(input());
    expect(usd).toBeGreaterThan(0);
    expect(usd).toBeLessThan(0.1);
    expect(estimateSketchUsd(input(), 'gpt-6-luna')).toBeLessThan(usd);
  });
});

describe('Kuva: a cropped photo instead of the pen', () => {
  const photoInput = (): SketchInput => ({ ...input(), source: 'photo', photoSize: { w: 1600, h: 1200 } });
  const JPEG = 'data:image/jpeg;base64,/9j/4AAQ';

  it('sends the idea and hints, no strokes or area, and the photo as ONE high-detail image', () => {
    const parts = buildSketchUserContent(photoInput(), JPEG);
    expect(parts).toHaveLength(2);
    expect(parts[1]).toEqual({ type: 'image_url', image_url: { url: JPEG, detail: 'high' } });
    expect(JSON.parse((parts[0] as { text: string }).text)).toEqual({
      source: 'photo',
      idea: '3v1 rondo, kaksi kosketusta',
      hints: { players: 8, minutes: 12, age: null },
    });
  });

  it('the photo instructions read text, map common symbols, ignore the rest and pick one drill', () => {
    const text = buildSketchInstructions('fi', 'photo');
    expect(text).toContain('whiteboard');
    expect(text).toContain('handwritten or printed text');
    expect(text).toMatch(/solid arrow = a pass, a dashed arrow = a run without the ball, a wavy \/ zigzag arrow = a dribble/);
    expect(text).toContain('conventions');
    expect(text).toContain('vary');
    expect(text).toContain('Ignore what is not about the drill');
    expect(text).toContain('most prominent / central one');
    expect(text).toContain('in Finnish');
    // The pen instructions stay as they were (no photo rules).
    expect(buildSketchInstructions('fi')).not.toContain('whiteboard');
  });

  it('the schema carries an optional note; the mapper keeps it trimmed and capped', () => {
    const schema = sketchResponseSchema() as { required: string[]; properties: Record<string, unknown> };
    expect(schema.required).toContain('note');
    expect(schema.properties.note).toEqual({ anyOf: [{ type: 'string' }, { type: 'null' }] });
    const base = { name: 'Rondo', category: 'rondo', durationMinutes: 10, description: 'x', coachingPoints: [], equipment: [], diagram: null };
    expect(mapSketchAnswer({ ...base, note: '  Kuvassa on toinenkin harjoite.  ' }, { area: 'half', gameType: 'soccer' })?.note).toBe(
      'Kuvassa on toinenkin harjoite.',
    );
    expect(mapSketchAnswer({ ...base, note: 'x'.repeat(2000) }, { area: 'half', gameType: 'soccer' })?.note).toHaveLength(SKETCH_NOTE_MAX);
    expect(mapSketchAnswer({ ...base, note: null }, { area: 'half', gameType: 'soccer' })).not.toHaveProperty('note');
    expect(mapSketchAnswer({ ...base, note: '   ' }, { area: 'half', gameType: 'soccer' })).not.toHaveProperty('note');
  });

  it('a photo is estimated with its larger image (more tokens than the sketch)', () => {
    expect(estimateSketchUsd(photoInput())).toBeGreaterThanOrEqual(estimateSketchUsd(input()));
    const small = estimateSketchUsd({ ...photoInput(), photoSize: { w: 400, h: 300 } }, 'gpt-4.1-mini');
    const big = estimateSketchUsd({ ...photoInput(), photoSize: { w: 1600, h: 1200 } }, 'gpt-4.1-mini');
    expect(big).toBeGreaterThanOrEqual(small);
  });
});

describe('draftDrillFromSketch (mocked fetch)', () => {
  /** @critical no connected provider: no request at all. */
  it('refuses without a connected provider and never calls out', async () => {
    await expect(draftDrillFromSketch({ input: input(), imageDataUrl: PNG })).rejects.toMatchObject({ kind: 'unauthorized' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  /** @critical the key only in the Authorization header; the image part, the strict schema and the budget cap in the body. */
  it('sends the image part with the key only in the header', async () => {
    connect();
    setAiSketchModel('gpt-4.1-mini');
    fetchMock.mockResolvedValue(okResponse(answer(), { prompt_tokens: 2000, completion_tokens: 3000 }));
    const result = await draftDrillFromSketch({ input: input(), imageDataUrl: PNG });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit & { headers: Record<string, string> }];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(url).not.toContain(KEY);
    expect(init.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(String(init.body)).not.toContain(KEY);
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe('gpt-4.1-mini');
    expect(body.max_completion_tokens).toBe(MAX_SKETCH_COMPLETION_TOKENS);
    expect(body.response_format.json_schema.strict).toBe(true);
    // gpt-4.1 does not reason: the parameter would be rejected.
    expect(body).not.toHaveProperty('reasoning_effort');
    expect(body.messages[0].role).toBe('system');
    expect(body.messages[1].content).toEqual(expect.arrayContaining([{ type: 'image_url', image_url: { url: PNG, detail: 'low' } }]));
    // Nothing but the sketch, the strokes and the idea: no roster fields.
    expect(String(init.body)).not.toMatch(/nickname|jerseyNumber|playerId/);

    expect(result.model).toBe('gpt-4.1-mini');
    expect(result.drill.name).toBe('Rondo 3v1');
    expect(result.usd).toBeGreaterThan(0);
  });

  /** @critical the sketch has its own model setting; the drafting model does not change it. */
  it('uses the sketch model setting with a low thinking budget, not the drafting model', async () => {
    connect();
    setAiModel('gpt-5-nano');
    fetchMock.mockResolvedValue(okResponse(answer(), { prompt_tokens: 2000, completion_tokens: 3000 }));
    let result = await draftDrillFromSketch({ input: input(), imageDataUrl: PNG });
    let body = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body));
    expect(body.model).toBe(DRILL_SKETCH_MODEL);
    expect(body.reasoning_effort).toBe('low');
    expect(result.model).toBe(DRILL_SKETCH_MODEL);
    expect(result.usd).toBe(completionUsd(2000, 3000, DRILL_SKETCH_MODEL));

    setAiSketchModel('gpt-6-luna');
    expect(getAiProviderState().sketchModel).toBe('gpt-6-luna');
    expect(getAiProviderState().model).toBe('gpt-5-nano');
    // Persisted on the device: a fresh read sees it.
    resetAiProviderStateForTests();
    primeAccountModelIdsForTests([DRILL_SKETCH_MODEL, 'gpt-6-luna']);
    expect(getAiProviderState().sketchModel).toBe('gpt-6-luna');
    result = await draftDrillFromSketch({ input: input(), imageDataUrl: PNG });
    body = JSON.parse(String((fetchMock.mock.calls[1][1] as RequestInit).body));
    expect(body.model).toBe('gpt-6-luna');
    expect(result.model).toBe('gpt-6-luna');

    setAiSketchModel(null);
    expect(getAiProviderState().sketchModel).toBeNull();
  });

  /** @critical finish_reason 'length': the JSON is unfinished - a clear, billed "cut off", never a half drill. */
  it('an answer cut off at the token budget fails as cut off, with its cost', async () => {
    connect();
    const half = JSON.stringify(answer()).slice(0, 200);
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: half }, finish_reason: 'length' }],
        usage: { prompt_tokens: 3000, completion_tokens: MAX_SKETCH_COMPLETION_TOKENS },
      }),
    });
    const error = await draftDrillFromSketch({ input: input(), imageDataUrl: PNG }).catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: 'noOutput', message: SKETCH_CUT_OFF });
    expect((error as { billedUsd: number }).billedUsd).toBe(completionUsd(3000, MAX_SKETCH_COMPLETION_TOKENS, DRILL_SKETCH_MODEL));
  });

  it('a request that runs out of time is told apart from a lost connection', async () => {
    connect();
    fetchMock.mockRejectedValue(new DOMException('The operation timed out.', 'TimeoutError'));
    await expect(draftDrillFromSketch({ input: input(), imageDataUrl: PNG })).rejects.toMatchObject({ kind: 'network', message: TIMEOUT_MESSAGE });
  });

  /** @critical what the sheet named is what is sent, even if the settings changed in between. */
  it('sends the model the sheet named', async () => {
    connect();
    fetchMock.mockResolvedValue(okResponse(answer(), { prompt_tokens: 2000, completion_tokens: 3000 }));
    const result = await draftDrillFromSketch({ input: input(), imageDataUrl: PNG, model: 'gpt-6-luna' });
    expect(JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body)).model).toBe('gpt-6-luna');
    expect(result.model).toBe('gpt-6-luna');
  });

  it('honours the caller\'s abort', async () => {
    connect();
    const controller = new AbortController();
    fetchMock.mockImplementation((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        // Like fetch: an already-aborted signal rejects at once.
        const abort = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        if (init.signal?.aborted) abort();
        init.signal?.addEventListener('abort', abort);
      }),
    );
    const pending = draftDrillFromSketch({ input: input(), imageDataUrl: null, signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ kind: 'network' });
    expect((fetchMock.mock.calls[0][1] as RequestInit).signal?.aborted).toBe(true);
  });

  it.each([
    [{ ok: false, status: 401, json: async () => ({}) }, 'unauthorized'],
    [{ ok: false, status: 429, json: async () => ({}) }, 'rateLimited'],
    [{ ok: false, status: 503, json: async () => ({}) }, 'network'],
    [{ ok: true, status: 200, json: async () => ({ choices: [{ message: { refusal: 'no' } }] }) }, 'rejected'],
    [okResponse('not json at all'), 'invalidResponse'],
    [okResponse({ nonsense: true }), 'invalidResponse'],
    [okResponse(''), 'noOutput'],
  ])('a failure becomes a typed error the UI can explain (%#)', async (response, kind) => {
    connect();
    fetchMock.mockResolvedValue(response);
    await expect(draftDrillFromSketch({ input: input(), imageDataUrl: PNG })).rejects.toMatchObject({ kind });
  });

  it('a network failure is typed, never the raw error', async () => {
    connect();
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(draftDrillFromSketch({ input: input(), imageDataUrl: PNG })).rejects.toMatchObject({ kind: 'network' });
  });
});

describe('dictating the idea (helpers)', () => {
  it('appends a take on its own line, trimmed, within the idea cap', () => {
    expect(appendDictatedIdea('', '  rondo 4v1 ')).toBe('rondo 4v1');
    expect(appendDictatedIdea('4v2 ruudussa  \n', 'kaksi kosketusta')).toBe('4v2 ruudussa\nkaksi kosketusta');
    expect(appendDictatedIdea('rondo', '   ')).toBe('rondo');
    expect(appendDictatedIdea('a'.repeat(IDEA_MAX_FOR_DICTATION - 2), 'pitkä lisäys')).toHaveLength(IDEA_MAX_FOR_DICTATION);
  });

  it('hints coaching words in the coach language, and never any names', () => {
    expect(sketchDictationLanguage('fi')).toBe('fi');
    expect(sketchDictationLanguage('en-GB')).toBe('en');
    expect(sketchDictationLanguage('sv')).toBe('fi');
    // Stems: the hint is Finnish prose, so the words are inflected.
    for (const term of ['rondo', 'kartio', 'jalkapohja', 'laitur', 'keskity', 'seinäsyöt', 'pujottelu', 'pienpeli', 'töts', 'maalivah', 'harhautu', 'puolusta', 'hyökkää']) {
      expect(sketchDictationPrompt('fi')).toContain(term);
    }
    expect(sketchDictationPrompt('en')).toContain('one-two');
    // A short sentence of context in the audio's language, not a "Label: a, b, c" list.
    expect(sketchDictationPrompt('fi')).toMatch(/^Valmentaja kuvailee jalkapalloharjoitetta\. /);
    expect(sketchDictationPrompt('en')).toMatch(/^A coach describes a football drill\. /);
    expect(sketchDictationPrompt('fi')).not.toContain(':');
    for (const lang of ['fi', 'en']) expect(sketchDictationPrompt(lang).length).toBeLessThan(300);
    expect(sketchDictationPrompt('fi')).not.toContain('Pelaajat');
  });
});

describe('futsal and the goal size (owner r18)', () => {
  const goalAnswer = () => answer({}, { objects: [{ id: 'o1', type: 'goal', x: 34, y: 0, color: null, rot: null, label: null }], phases: [] });

  /** r17 leftover: a goal the model draws is the 8v8 goal, not a full-size one on a small area. */
  it('an AI goal is the 8v8 goal on football and the 3 x 2 m goal on futsal', () => {
    const soccer = mapSketchAnswer(goalAnswer(), opts)!;
    expect(soccer.drill.diagram!.objects[0]).toMatchObject({ type: 'goal', goalSize: '8v8' });
    const futsal = mapSketchAnswer(goalAnswer(), { ...opts, gameType: 'futsal' })!;
    expect(futsal.drill.gameType).toBe('futsal');
    expect(futsal.drill.diagram!.court).toBe('futsal');
    expect(futsal.drill.diagram!.objects[0]).toMatchObject({ type: 'goal', goalSize: 'small' });
  });

  it('a futsal sketch tells the model it is futsal; a football one sends what it did before', () => {
    const text = (i: SketchInput) => JSON.parse((buildSketchUserContent(i, null)[0] as { text: string }).text);
    expect(text(input({ gameType: 'futsal' })).sport).toBe('futsal');
    expect(text(input())).not.toHaveProperty('sport');
    expect(buildSketchInstructions('fi')).toContain('FUTSAL: when the JSON has sport "futsal"');
  });

  it('the schema offers the bench; an AI bench gets the default length (the schema has no length field)', () => {
    const schema = JSON.stringify(sketchResponseSchema());
    expect(schema).toContain('"bench"');
    const objects = [
      { id: 'o1', type: 'bench', x: 34, y: 50, color: null, rot: 90, label: null },
      { id: 'o2', type: 'bench', x: 10, y: 50, color: null, rot: null, label: null, w: 14 },
    ];
    const result = mapSketchAnswer(answer({}, { objects, phases: [] }), opts)!;
    const benches = result.drill.diagram!.objects.filter((o) => o.type === 'bench');
    expect(benches).toHaveLength(2);
    expect(benches[0]).toMatchObject({ type: 'bench', rot: 90 });
    // The schema is strict and has no length: a stray w from the model is not taken.
    expect(benches.every((o) => o.w === undefined)).toBe(true);
  });

  it('an area futsal does not have (quarter, eighth) lands on the half court', () => {
    const futsal = mapSketchAnswer(answer({}, { area: 'quarter' }), { ...opts, gameType: 'futsal' })!;
    expect(futsal.drill.diagram!.area).toBe('half');
  });
});
