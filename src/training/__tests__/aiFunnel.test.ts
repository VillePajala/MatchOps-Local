/**
 * The practice editor's AI funnel (Treenit phase 1 "A"): which rows have no
 * drill, the row's request (the drill sketch's, source 'row'), the crop by the
 * plan's bbox, the generated drill as a practice-only copy, "Luo kaikki" one
 * row after another, and the plan photo held in memory only.
 *
 * @critical - a generated drill must stay practice-only until the coach saves
 * it to the library; one failed row must not stop the others; the photo must be
 * released. fetch is mocked: nothing calls a real provider.
 */
import { drill } from '../../../tests/fixtures/training';
import { acceptAiConsent, primeAccountModelIdsForTests, resetAiProviderStateForTests, setAiProviderKey } from '@/utils/aiProvider';
import { DraftingError } from '@/utils/aiDrafting';
import { aiCostWords } from '../AiCostInfo';
import { setLabsEnabled } from '@/utils/labs';
import {
  PlanPhotoMemory,
  ROW_CROP_MIN,
  applyRowDrill,
  draftDrillForRow,
  estimateRowsUsd,
  isNoDrillRow,
  rowCrop,
  rowFailureOf,
  rowLibraryDrill,
  rowSketchInput,
  runRowsInOrder,
} from '../aiFunnel';
import { buildDrillCatalogue, mapPlanAnswer, planResponseSchema, validBbox } from '../aiPlan';
import { SKETCH_CUT_OFF, buildSketchInstructions, buildSketchUserContent, drillToSketchAnswer, estimateSketchUsd, sketchPayload, type SketchResult } from '../aiSketch';
import type { ActivityBlock } from '../types';

jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), info: jest.fn() },
}));

const row = (over: Partial<ActivityBlock> = {}): ActivityBlock => ({ id: 'b1', type: 'activity', phase: 'main', minutes: 20, drillId: null, title: 'Pelit', ...over });
const ctx = { n: 3, theme: 'Syöttäminen', age: 11, language: 'fi', gameType: 'soccer' as const, wholePlan: false };

describe('which rows have no drill', () => {
  it('a typed row and an unfilled plan row; never a library drill, a picture or a warm-up copy', () => {
    const none = new Set<string>();
    expect(isNoDrillRow(row(), none)).toBe(true);
    expect(isNoDrillRow(row({ drillId: 'drill_1' }), none)).toBe(false);
    expect(isNoDrillRow(row({ diagram: drill().diagram }), none)).toBe(false);
    // The warm-up plan's copy: instructions of its own, no drill.
    expect(isNoDrillRow(row({ phase: 'warmup', description: 'Kokoontuminen' }), none)).toBe(false);
    // A plan row the import could not fill carries the photo's text as its description.
    expect(isNoDrillRow(row({ description: 'Pelit 4v4 pikkumaaleilla' }), new Set(['b1']))).toBe(true);
    expect(isNoDrillRow({ id: 'g', type: 'groups', phase: 'main', minutes: 20, model: 'same', drills: [], groups: [], rotationMinutes: 10 } as never, none)).toBe(false);
  });
});

describe('the plan answer gives the rows with no drill (and a bbox)', () => {
  const block = (b: Record<string, unknown>) => ({ start: null, minutes: null, name: '', description: null, coachingPoints: [], match: null, newDrill: null, isBreak: false, bbox: null, ...b });

  it('the schema asks for isBreak and a nullable bbox per block', () => {
    const items = (planResponseSchema() as { properties: { blocks: { items: { required: string[]; properties: Record<string, unknown> } } } }).properties.blocks.items;
    expect(items.required).toEqual(expect.arrayContaining(['isBreak', 'bbox']));
    expect(items.properties.bbox).toMatchObject({ anyOf: [expect.objectContaining({ required: ['x', 'y', 'w', 'h'] }), { type: 'null' }] });
  });

  it('a plain row is unfilled (with its sane bbox); a break, a match and a new drill are not', () => {
    const cat = buildDrillCatalogue([drill()], []);
    const draft = mapPlanAnswer(
      {
        title: 'x',
        blocks: [
          block({ name: 'Rondo', match: 'o1' }),
          block({ name: 'Juomatauko', isBreak: true }),
          block({ name: 'Pelit', description: 'Pelit 4v4', bbox: { x: 0.1, y: 0.6, w: 0.8, h: 0.2 } }),
          block({ name: 'Maalipeli', bbox: { x: 0.5, y: 0.5, w: 0.9, h: 0.9 } }),
          block({ name: 'Uusi', newDrill: { name: 'Uusi', category: 'game', description: 'd', coachingPoints: [], easier: null, harder: null, diagram: null } }),
        ],
      },
      { catalogue: cat, gameType: 'soccer' },
    )!;
    expect(draft.unfilledRows).toEqual([
      { blockId: draft.blocks[2].id, row: 3, bbox: { x: 0.1, y: 0.6, w: 0.8, h: 0.2 } },
      // A box far off the photo is not used: the whole plan goes instead.
      { blockId: draft.blocks[3].id, row: 4 },
    ]);
    // The break is named so the editor leaves it alone.
    expect(draft.breakIds).toEqual([draft.blocks[1].id]);
    expect(isNoDrillRow(draft.blocks[1], new Set(), new Set(draft.breakIds))).toBe(false);
    expect(isNoDrillRow(draft.blocks[1], new Set())).toBe(true);
  });

  it('validBbox keeps sane boxes (clamped) and refuses the rest', () => {
    expect(validBbox({ x: -0.01, y: 0.2, w: 0.5, h: 0.3 })).toEqual({ x: 0, y: 0.2, w: 0.5, h: 0.3 });
    expect(validBbox({ x: 0.2, y: 0.2, w: 0.01, h: 0.3 })).toBeUndefined();
    expect(validBbox({ x: 0.2, y: 0.2, w: 0.5 })).toBeUndefined();
    expect(validBbox(null)).toBeUndefined();
  });
});

describe('the crop by a row', () => {
  it('pads the bbox, keeps a floor size, and maps it onto the plan crop of the working photo', () => {
    const plan = { x: 0.1, y: 0.2, w: 0.5, h: 0.5 };
    const c = rowCrop(plan, { x: 0.1, y: 0.6, w: 0.8, h: 0.2 });
    // x: 0.05..0.95 of the plan; y: 0.55..0.85 (0.3, the floor).
    expect(c.x).toBeCloseTo(0.1 + 0.05 * 0.5);
    expect(c.w).toBeCloseTo(0.9 * 0.5);
    expect(c.y).toBeCloseTo(0.2 + 0.55 * 0.5);
    expect(c.h).toBeCloseTo(ROW_CROP_MIN * 0.5);
    // A tiny box at the edge grows inward, never off the plan.
    const edge = rowCrop({ x: 0, y: 0, w: 1, h: 1 }, { x: 0.97, y: 0.97, w: 0.03, h: 0.03 });
    expect(edge.x + edge.w).toBeLessThanOrEqual(1 + 1e-9);
    expect(edge.w).toBeCloseTo(ROW_CROP_MIN);
  });
});

describe('the plan photo in memory', () => {
  const photo = () => ({ canvas: { width: 900, height: 1200 } as unknown as HTMLCanvasElement, width: 900, height: 1200 });

  /** @critical the photo is never kept past the editor: release drops it and empties the canvas. */
  it('gives the rows and their picture size until released; then nothing', () => {
    const p = photo();
    const memory = new PlanPhotoMemory(p, { x: 0, y: 0, w: 1, h: 1 }, [{ blockId: 'b1', row: 2, bbox: { x: 0, y: 0, w: 1, h: 0.5 } }, { blockId: 'b2', row: 4 }]);
    expect(memory.held).toBe(true);
    expect(memory.unfilledIds()).toEqual(['b1', 'b2']);
    expect(memory.row('b1')?.row).toBe(2);
    // The top half, padded down by 0.05 (and not above the top).
    expect(memory.pictureSize('b1')).toEqual({ w: 900, h: 720 });
    expect(memory.pictureSize('b2')).toEqual({ w: 900, h: 1200 });
    memory.release();
    expect(memory.held).toBe(false);
    expect(p.canvas.width).toBe(0);
    expect(p.canvas.height).toBe(0);
    expect(memory.pictureSize('b1')).toBeNull();
    expect(memory.picture('b1')).toBeNull();
  });
});

describe("the row's request: the drill sketch's, source 'row'", () => {
  it('carries the row name, the text read from the photo, the theme, the age and the minutes; no players', () => {
    const input = rowSketchInput(row({ description: 'Pelit 4v4', coachingPoints: ['Leveys'] }), ctx);
    expect(input).toMatchObject({ source: 'row', minutes: 20, age: 11, language: 'fi' });
    const payload = sketchPayload(input);
    expect(payload).toEqual({
      source: 'row',
      row: { n: 3, name: 'Pelit', text: 'Pelit 4v4\n- Leveys', picture: 'by this row' },
      theme: 'Syöttäminen',
      hints: { players: null, minutes: 20, age: 11 },
    });
    expect(sketchPayload(rowSketchInput(row(), { ...ctx, wholePlan: true }))).toMatchObject({ row: { picture: 'whole plan' } });
    const instructions = buildSketchInstructions('fi', 'row');
    expect(instructions).toContain('THIS row only');
    expect(instructions).toContain('"whole plan"');
    expect(instructions).toContain('Finnish');
  });

  it('a photo crop goes as one high-detail picture; without one only the text goes', () => {
    const input = rowSketchInput(row(), ctx);
    expect(buildSketchUserContent(input, 'data:image/jpeg;base64,QUJD').filter((p) => p.type === 'image_url')).toEqual([
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,QUJD', detail: 'high' } },
    ]);
    expect(buildSketchUserContent(input, null)).toHaveLength(1);
  });

  it('"Luo kaikki" estimates the rows added up, before anything is sent; a picture costs more', () => {
    const text = rowSketchInput(row(), ctx);
    const withPhoto = rowSketchInput(row(), { ...ctx, photoSize: { w: 1200, h: 800 } });
    expect(estimateSketchUsd(withPhoto, 'gpt-4.1-mini')).toBeGreaterThanOrEqual(estimateSketchUsd(text, 'gpt-4.1-mini'));
    const one = estimateRowsUsd([text], 'gpt-4.1-mini');
    const three = estimateRowsUsd([text, text, withPhoto], 'gpt-4.1-mini');
    expect(one).toBeGreaterThan(0);
    expect(three).toBeGreaterThanOrEqual(one * 2);
    expect(Math.round(three * 100)).toBeCloseTo(three * 100, 6);
  });
});

describe('the result in the row', () => {
  const generated = drill({ id: 'drill_new', name: 'Pienpeli 4v4', category: 'game', description: 'Kaksi pikkumaalia.', coachingPoints: ['Leveys'], durationMinutes: 15 });

  /** @critical practice-only: the copy has no drillId, the row keeps its minutes and level variants. */
  it('becomes a practice-only drill copy', () => {
    const before = row({ minutes: 25, description: 'Pelit 4v4', levelVariants: [{ levelId: 'l1', text: '3v3' }] });
    const after = applyRowDrill(before, generated);
    expect(after).toMatchObject({ id: 'b1', drillId: null, minutes: 25, title: 'Pienpeli 4v4', description: 'Kaksi pikkumaalia.', coachingPoints: ['Leveys'], levelVariants: [{ levelId: 'l1', text: '3v3' }] });
    expect(after.diagram).toEqual(generated.diagram);
    expect(applyRowDrill(row(), { ...generated, category: 'warmup' }).phase).toBe('warmup');
  });

  it('"Tallenna kirjastoon" saves the generated drill with the row\'s copy on top', () => {
    const block = { ...applyRowDrill(row({ minutes: 25 }), generated), title: 'Oma nimi' };
    const lib = rowLibraryDrill(block, generated);
    expect(lib).toMatchObject({ name: 'Oma nimi', category: 'game', durationMinutes: 25, equipment: generated.equipment, coachingPoints: ['Leveys'] });
  });
});

describe('"Luo kaikki": one row after another', () => {
  const ok = (id: string): SketchResult => ({ drill: drill({ id, name: id }), dropped: 0, model: 'gpt-4.1-mini', usd: 0.01 });

  /** @critical a failed row does not stop the others. */
  it('runs in order; a failure is reported for its row and the rest still run', async () => {
    const calls: string[] = [];
    const generate = jest.fn(async (id: string) => {
      calls.push(id);
      if (id === 'b2') throw new DraftingError('rateLimited', 'quota', 0.002);
      return ok(id);
    });
    const done: string[] = [];
    const outcomes = await runRowsInOrder(['b1', 'b2', 'b3'], generate, { signal: new AbortController().signal, onDone: (o) => done.push(`${o.id}:${o.ok}`) });
    expect(calls).toEqual(['b1', 'b2', 'b3']);
    expect(done).toEqual(['b1:true', 'b2:false', 'b3:true']);
    expect(outcomes[1]).toEqual({ id: 'b2', ok: false, failure: 'rateLimited', billedUsd: 0.002 });
  });

  it('a row resolved as null (removed meanwhile) is skipped without an outcome', async () => {
    const outcomes = await runRowsInOrder(['b1', 'b2'], async (id) => (id === 'b1' ? null : ok(id)), { signal: new AbortController().signal });
    expect(outcomes.map((o) => o.id)).toEqual(['b2']);
  });

  /** @critical Cancel stops before the next row; the row in flight is not reported. */
  it('cancel stops the run', async () => {
    const controller = new AbortController();
    const generate = jest.fn(
      (id: string, signal: AbortSignal) =>
        new Promise<SketchResult>((resolve, reject) => {
          if (id === 'b1') return resolve(ok(id));
          signal.addEventListener('abort', () => reject(new DraftingError('network', 'aborted')));
        }),
    );
    const run = runRowsInOrder(['b1', 'b2', 'b3'], generate, { signal: controller.signal, onStart: (id) => void (id === 'b2' && Promise.resolve().then(() => controller.abort())) });
    const outcomes = await run;
    expect(outcomes.map((o) => o.id)).toEqual(['b1']);
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it('failures are named like the sketch sheet names them', () => {
    expect(rowFailureOf(new DraftingError('noOutput', SKETCH_CUT_OFF), 0, 1)).toBe('cutOff');
    expect(rowFailureOf(new DraftingError('network', 'timeout'), 0, 1)).toBe('timeout');
    expect(rowFailureOf(new Error('boom'), 0, 1)).toBe('network');
    expect(rowFailureOf(new DraftingError('invalidResponse', 'x'), 0, 1)).toBe('invalidResponse');
  });
});

describe('draftDrillForRow (mocked fetch)', () => {
  const fetchMock = jest.fn();
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    resetAiProviderStateForTests();
    primeAccountModelIdsForTests(null);
    global.fetch = fetchMock as unknown as typeof fetch;
    setLabsEnabled(true);
    acceptAiConsent();
    setAiProviderKey('sk-proj-funneltestkey123');
  });
  afterEach(() => setLabsEnabled(false));

  it('sends the row with the strict sketch schema and the output cap; maps the answer to a drill', async () => {
    const answer = drillToSketchAnswer(drill({ name: 'Pienpeli 4v4', description: 'Kaksi pikkumaalia.' }));
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: JSON.stringify(answer) }, finish_reason: 'stop' }], usage: { prompt_tokens: 3000, completion_tokens: 1500 } }),
    });
    const result = await draftDrillForRow({ input: rowSketchInput(row({ description: 'Pelit 4v4' }), ctx), imageDataUrl: 'data:image/jpeg;base64,QUJD', model: 'gpt-4.1-mini' });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(String(init.body)).not.toContain('sk-proj-funneltestkey123');
    expect(body.response_format.json_schema).toMatchObject({ name: 'drill_from_sketch', strict: true });
    expect(JSON.parse(body.messages[1].content[0].text)).toMatchObject({ source: 'row', row: { name: 'Pelit', text: 'Pelit 4v4' } });
    expect(result.drill).toMatchObject({ name: 'Pienpeli 4v4', description: 'Kaksi pikkumaalia.' });
    expect(result.usd).toBeGreaterThan(0);
  });

  it('refuses without a connected provider and never calls out', async () => {
    setLabsEnabled(false);
    await expect(draftDrillForRow({ input: rowSketchInput(row(), ctx), imageDataUrl: null, model: 'gpt-4.1-mini' })).rejects.toMatchObject({ kind: 'unauthorized' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('aiCostWords (polish #9)', () => {
  const t = ((key: string, fallback: string, vars: Record<string, unknown> = {}) =>
    fallback.replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(vars[name]))) as unknown as Parameters<typeof aiCostWords>[0];
  it('says the price in words: under a cent, whole cents rounded up, dollars from one up', () => {
    expect(aiCostWords(t, 0, true)).toBe('under 1 cent');
    expect(aiCostWords(t, 0.0049, true)).toBe('under 1 cent');
    expect(aiCostWords(t, 0.01, true)).toBe('about 1 cents');
    expect(aiCostWords(t, 0.0612, true)).toBe('about 7 cents');
    expect(aiCostWords(t, 1.234, true)).toBe('about $1.23');
  });
  it('a model with no list price says "up to" (the estimate is a high guess)', () => {
    expect(aiCostWords(t, 0.07, false)).toBe('up to 7 cents');
    expect(aiCostWords(t, 0.001, false)).toBe('under 1 cent');
  });
});
