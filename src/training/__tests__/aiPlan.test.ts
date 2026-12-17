/**
 * "Harjoitus kuvasta (AI)" (Treenit #35 step 2): the drill catalogue that goes
 * with the photo, the answer -> practice mapping and the request.
 *
 * @critical - the catalogue leaves the device: it must carry no personal data
 * and stay small; an alias the model invents must never become an id; a partly
 * bad answer opens what is valid. fetch is mocked: nothing calls a real provider.
 */
import { drill } from '../../../tests/fixtures/training';
import { acceptAiConsent, primeAccountModelIdsForTests, resetAiProviderStateForTests, setAiProviderKey } from '@/utils/aiProvider';
import { DraftingError, MAX_SKETCH_COMPLETION_TOKENS } from '@/utils/aiDrafting';
import { setLabsEnabled } from '@/utils/labs';
import {
  CATALOGUE_MAX_TOKENS,
  PLAN_BLOCKS_MAX,
  PLAN_MAX_COMPLETION_TOKENS,
  buildDrillCatalogue,
  buildPlanInstructions,
  buildPlanUserContent,
  clockMinutes,
  draftPracticeFromPhoto,
  estimatePlanUsd,
  estimateTokens,
  mapPlanAnswer,
  planResponseSchema,
  validDate,
  type PlanInput,
} from '../aiPlan';
import { SKETCH_CUT_OFF } from '../aiSketch';
import { getStarterDrills } from '../starterDrills';
import type { Drill } from '../types';

jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), info: jest.fn() },
}));

const starters = getStarterDrills('fi');
const own: Drill[] = [
  drill({ id: 'drill_own_1', name: 'Kolmen pelaajan syöttö', description: 'SALAINEN KUVAUS Aino ja Bea', focusTags: ['passing', 'Ainon oma tagi'], updatedAt: '2026-12-01T00:00:00Z' }),
  drill({ id: 'drill_own_2', name: 'Suosikki | rondo\n4v2', isFavorite: true, updatedAt: '2026-11-01T00:00:00Z' }),
  drill({ id: 'drill_own_3', name: '   ' }),
];
const input: PlanInput = { idea: 'P11, 75 min', language: 'fi', gameType: 'soccer', photoSize: { w: 1200, h: 1600 } };
const JPEG = 'data:image/jpeg;base64,/9j/4AAQ';

describe('the catalogue', () => {
  it('lists every starter, then own drills (favourites first), as short aliases', () => {
    const cat = buildDrillCatalogue(own, starters);
    expect(cat.entries.filter((e) => e.alias.startsWith('s'))).toHaveLength(starters.length);
    const ownEntries = cat.entries.filter((e) => e.alias.startsWith('o'));
    expect(ownEntries.map((e) => e.drill.id)).toEqual(['drill_own_2', 'drill_own_1']); // nameless left out
    expect(cat.text.split('\n')).toHaveLength(cat.entries.length);
    expect(cat.text).toContain('o1 | Suosikki rondo 4v2 | rondo | 12 |');
  });

  /** @critical no ids, no descriptions, no own free-text tags: only aliases, names, categories, minutes and fixed tags. */
  it('carries no personal data or internal ids', () => {
    const cat = buildDrillCatalogue(own, starters);
    expect(cat.text).not.toContain('drill_own');
    expect(cat.text).not.toContain('starter_');
    expect(cat.text).not.toContain('SALAINEN');
    expect(cat.text).not.toContain('Aino');
    expect(cat.text).toContain('o2 | Kolmen pelaajan syöttö | rondo | 12 | passing');
  });

  it(`stays under ${CATALOGUE_MAX_TOKENS} tokens: own drills past the cap are left out and counted`, () => {
    const many = Array.from({ length: 2000 }, (_, i) => drill({ id: `d${i}`, name: `Oma harjoite numero ${i} pitkällä nimellä`, updatedAt: `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}Z` }));
    const cat = buildDrillCatalogue(many, starters);
    expect(estimateTokens(cat.text)).toBeLessThanOrEqual(CATALOGUE_MAX_TOKENS);
    expect(cat.omitted).toBeGreaterThan(0);
    expect(cat.entries.length + cat.omitted).toBe(starters.length + many.length);
    // The 45 starters alone are small.
    expect(estimateTokens(buildDrillCatalogue([], starters).text)).toBeLessThan(2000);
  });
});

describe('the request', () => {
  it('sends the idea and today, the catalogue as text and ONE high-detail photo', () => {
    const cat = buildDrillCatalogue(own, starters);
    const parts = buildPlanUserContent(input, cat, JPEG, '2026-12-10');
    expect(parts).toHaveLength(3);
    expect(JSON.parse((parts[0] as { text: string }).text)).toEqual({ idea: 'P11, 75 min', today: '2026-12-10' });
    expect((parts[1] as { text: string }).text).toBe(`CATALOGUE\n${cat.text}`);
    expect(parts[2]).toEqual({ type: 'image_url', image_url: { url: JPEG, detail: 'high' } });
    expect(buildPlanUserContent(input, cat, 'https://x/y.jpg', '2026-12-10')).toHaveLength(2);
  });

  it('the instructions explain matching, new drills, times and the output language', () => {
    const text = buildPlanInstructions('fi');
    expect(text).toContain('in Finnish');
    expect(text).toContain('Never invent an alias');
    expect(text).toContain('diagram only when the photo DRAWS that block');
    expect(text).toContain('HH:MM');
    expect(text).toContain('x 0..68');
    expect(buildPlanInstructions('en')).toContain('in English');
  });

  it('the schema is strict all the way down', () => {
    const walk = (node: unknown): void => {
      if (!node || typeof node !== 'object') return;
      const n = node as Record<string, unknown>;
      if (n.type === 'object') {
        expect(n.additionalProperties).toBe(false);
        expect([...(n.required as string[])].sort()).toEqual(Object.keys(n.properties as object).sort());
      }
      Object.values(n).forEach(walk);
    };
    walk(planResponseSchema());
  });

  it('the output cap is the largest the app allows; the estimate is an upper bound', () => {
    expect(PLAN_MAX_COMPLETION_TOKENS).toBe(MAX_SKETCH_COMPLETION_TOKENS);
    const cat = buildDrillCatalogue(own, starters);
    expect(estimatePlanUsd(input, cat, 'gpt-4.1-mini')).toBeGreaterThan(0);
  });
});

describe('mapPlanAnswer', () => {
  const cat = buildDrillCatalogue(own, starters);
  const aliasOf = (id: string) => cat.entries.find((e) => e.drill.id === id)!.alias;
  const starter = starters[3];
  const block = (b: Record<string, unknown>) => ({ start: null, minutes: null, name: '', description: null, coachingPoints: [], match: null, newDrill: null, ...b });

  /** @critical a match becomes a reference to the coach's drill; an unknown alias never becomes an id. */
  it('maps matches (own and starter), new drills and plain parts; unknown aliases are dropped as ids', () => {
    const draft = mapPlanAnswer(
      {
        title: 'Syöttöpeli',
        date: '2026-12-14',
        startTime: '17:30',
        note: '  Kuvassa oli toinenkin suunnitelma. ',
        blocks: [
          block({ name: 'Lämppä', match: aliasOf(starter.id), minutes: 10 }),
          block({ name: 'Kolmen pelaajan syöttö', match: aliasOf('drill_own_1').toUpperCase(), minutes: 15 }),
          block({ name: 'Keksitty', match: 's999', description: 'Neljä vastaan kaksi', minutes: 12 }),
          block({
            name: 'Pienpeli 4v4',
            minutes: 20,
            newDrill: { name: 'Pienpeli 4v4', category: 'game', description: 'Kaksi pikkumaalia.', coachingPoints: ['Leveys'], easier: null, harder: null, diagram: null },
          }),
          block({ name: 'Juomatauko', minutes: 3 }),
          block({ name: '', description: null }),
        ],
      },
      { catalogue: cat, gameType: 'soccer', now: '2026-12-10T10:00:00Z' },
    )!;
    expect(draft.title).toBe('Syöttöpeli');
    expect(draft.date).toBe('2026-12-14');
    expect(draft.startTime).toBe('17:30');
    expect(draft.note).toBe('Kuvassa oli toinenkin suunnitelma.');
    expect(draft.blocks).toHaveLength(5);
    expect(draft.blocks[0]).toMatchObject({ drillId: starter.id, title: starter.name, minutes: 10 });
    expect(draft.blocks[1]).toMatchObject({ drillId: 'drill_own_1', title: 'Kolmen pelaajan syöttö', minutes: 15 });
    expect(draft.blocks[2]).toMatchObject({ drillId: null, title: 'Keksitty', description: 'Neljä vastaan kaksi', minutes: 12 });
    expect(draft.blocks[3]).toMatchObject({ drillId: null, title: 'Pienpeli 4v4', description: 'Kaksi pikkumaalia.', coachingPoints: ['Leveys'], minutes: 20 });
    expect(draft.blocks[4]).toMatchObject({ drillId: null, title: 'Juomatauko', minutes: 3 });
    expect(draft.matched).toBe(2);
    expect(draft.created).toBe(3);
    expect(draft.unknownIds).toBe(1);
    expect(draft.dropped).toBe(1);
    // No id from the answer reaches the practice.
    expect(draft.blocks.map((b) => b.drillId)).not.toContain('s999');
  });

  it('minutes come from the start times when not written; the blocks sum to the practice', () => {
    const draft = mapPlanAnswer(
      {
        title: '',
        date: null,
        startTime: null,
        note: null,
        blocks: [
          block({ name: 'A', start: '17.30' }),
          block({ name: 'B', start: '17:45' }),
          block({ name: 'C', start: null }),
          block({ name: 'D', start: '18:20', minutes: 10 }),
        ],
      },
      { catalogue: cat, gameType: 'soccer' },
    )!;
    expect(draft.blocks.map((b) => b.minutes)).toEqual([15, 15, 15, 10]);
    expect(draft.blocks.reduce((sum, b) => sum + b.minutes, 0)).toBe(55);
    // The first written time is the practice's start.
    expect(draft.startTime).toBe('17:30');
    expect(draft.date).toBeUndefined();
  });

  it('a matched drill keeps its own minutes when none are written; the plan name shows as the focus', () => {
    const draft = mapPlanAnswer(
      { title: 'X', date: null, startTime: null, note: null, blocks: [block({ name: 'Rondo lämmittelyksi', match: aliasOf('drill_own_2') })] },
      { catalogue: cat, gameType: 'soccer' },
    )!;
    expect(draft.blocks[0]).toMatchObject({ drillId: 'drill_own_2', minutes: 12, focus: 'Rondo lämmittelyksi' });
  });

  it('a new drill with a drawn diagram keeps it, through the app normalizer', () => {
    const draft = mapPlanAnswer(
      {
        title: 'X',
        date: null,
        startTime: null,
        note: null,
        blocks: [
          block({
            name: 'Rondo',
            newDrill: {
              name: 'Rondo',
              category: 'rondo',
              description: 'd',
              coachingPoints: [],
              easier: null,
              harder: null,
              diagram: {
                area: 'grid',
                teams: { A: null, B: null },
                players: [
                  { id: 'p1', x: 10, y: 10, side: 'A', label: null, gk: false },
                  { id: 'p2', x: 900, y: 10, side: 'B', label: null, gk: false },
                ],
                objects: [],
                arrows: [],
                zones: [],
                texts: [],
                phases: [],
              },
            },
          }),
        ],
      },
      { catalogue: cat, gameType: 'soccer' },
    )!;
    expect(draft.blocks[0].diagram?.players).toHaveLength(1);
    expect(draft.blocks[0].drillId).toBeNull();
  });

  it(`caps the blocks at ${PLAN_BLOCKS_MAX}; invalid dates / times are left for the coach; garbage is null`, () => {
    const many = Array.from({ length: PLAN_BLOCKS_MAX + 3 }, (_, i) => block({ name: `B${i}` }));
    const draft = mapPlanAnswer({ title: 'X', date: '2026-02-30', startTime: '25:00', note: null, blocks: many }, { catalogue: cat, gameType: 'soccer' })!;
    expect(draft.blocks).toHaveLength(PLAN_BLOCKS_MAX);
    expect(draft.dropped).toBe(3);
    expect(draft.date).toBeUndefined();
    expect(draft.startTime).toBeUndefined();
    expect(mapPlanAnswer(null, { catalogue: cat, gameType: 'soccer' })).toBeNull();
    expect(mapPlanAnswer({ blocks: [] }, { catalogue: cat, gameType: 'soccer' })).toBeNull();
    expect(mapPlanAnswer({ blocks: 'x' }, { catalogue: cat, gameType: 'soccer' })).toBeNull();
  });

  it('clock and date helpers', () => {
    expect(clockMinutes('7.05')).toBe(425);
    expect(clockMinutes('17:30')).toBe(1050);
    expect(clockMinutes('24:00')).toBeNull();
    expect(validDate('2026-12-31')).toBe('2026-12-31');
    expect(validDate('2026-13-01')).toBeNull();
    expect(validDate('14.12.2026')).toBeNull();
  });
});

describe('draftPracticeFromPhoto (mocked fetch)', () => {
  const fetchMock = jest.fn();
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    resetAiProviderStateForTests();
    primeAccountModelIdsForTests(null);
    global.fetch = fetchMock as unknown as typeof fetch;
    setLabsEnabled(true);
    acceptAiConsent();
    setAiProviderKey('sk-proj-plantestkey1234');
  });
  const cat = buildDrillCatalogue(own, starters);
  const reply = (content: string | null, finish = 'stop') => ({
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content }, finish_reason: finish }], usage: { prompt_tokens: 4000, completion_tokens: 3000 } }),
  });

  it('refuses without a connected provider and never calls out', async () => {
    resetAiProviderStateForTests();
    localStorage.clear();
    await expect(draftPracticeFromPhoto({ input, imageDataUrl: JPEG, catalogue: cat, today: '2026-12-10' })).rejects.toMatchObject({ kind: 'unauthorized' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  /** @critical the key only in the header; the body has the photo, the catalogue and the strict schema with the output cap. */
  it('sends one request with the photo, the catalogue and the strict schema; maps the answer', async () => {
    fetchMock.mockResolvedValue(
      reply(JSON.stringify({ title: 'Syötöt', date: null, startTime: '18:00', note: null, blocks: [{ start: null, minutes: 20, name: 'Rondo', description: null, coachingPoints: [], match: 'o1', newDrill: null }] })),
    );
    const result = await draftPracticeFromPhoto({ input, imageDataUrl: JPEG, catalogue: cat, today: '2026-12-10', model: 'gpt-4.1-mini' });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-proj-plantestkey1234');
    expect(String(init.body)).not.toContain('sk-proj-plantestkey1234');
    expect(body.model).toBe('gpt-4.1-mini');
    expect(body.max_completion_tokens).toBe(PLAN_MAX_COMPLETION_TOKENS);
    expect(body.response_format.json_schema).toMatchObject({ name: 'practice_from_photo', strict: true });
    const images = body.messages[1].content.filter((p: { type: string }) => p.type === 'image_url');
    expect(images).toHaveLength(1);
    expect(result.blocks[0]).toMatchObject({ drillId: 'drill_own_2', minutes: 20 });
    expect(result.startTime).toBe('18:00');
    expect(result.usd).toBeGreaterThan(0);
  });

  it('an answer cut off at the budget fails as cut off; unreadable and empty answers are typed', async () => {
    fetchMock.mockResolvedValueOnce(reply('{"title":"x","blo', 'length'));
    await expect(draftPracticeFromPhoto({ input, imageDataUrl: JPEG, catalogue: cat, today: '2026-12-10', model: 'gpt-4.1-mini' })).rejects.toEqual(
      expect.objectContaining({ kind: 'noOutput', message: SKETCH_CUT_OFF }),
    );
    fetchMock.mockResolvedValueOnce(reply('not json'));
    await expect(draftPracticeFromPhoto({ input, imageDataUrl: JPEG, catalogue: cat, today: '2026-12-10', model: 'gpt-4.1-mini' })).rejects.toMatchObject({ kind: 'invalidResponse' });
    fetchMock.mockResolvedValueOnce(reply(JSON.stringify({ title: 'x', blocks: [] })));
    await expect(draftPracticeFromPhoto({ input, imageDataUrl: JPEG, catalogue: cat, today: '2026-12-10', model: 'gpt-4.1-mini' })).rejects.toBeInstanceOf(DraftingError);
    fetchMock.mockResolvedValueOnce(reply(null));
    await expect(draftPracticeFromPhoto({ input, imageDataUrl: JPEG, catalogue: cat, today: '2026-12-10', model: 'gpt-4.1-mini' })).rejects.toMatchObject({ kind: 'noOutput' });
  });
});
