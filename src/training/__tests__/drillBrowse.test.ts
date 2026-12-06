import { drill, session } from '../../../tests/fixtures/training';
import {
  DRILL_SHELVES,
  SHELF_OF_CATEGORY,
  categoriesOfShelf,
  drillUsage,
  fitMinutes,
  lastThemeDrillIds,
  mainCount,
  matchesPickerQuery,
  matchesTheme,
  pickerSections,
  readTheme,
  sessionDrillIds,
  shelfOf,
  slotCandidates,
  suggestPractice,
  suggestionBlocks,
  swapSuggestion,
  usageNote,
  type PickerContext,
  type SuggestContext,
} from '../drillBrowse';
import { getStarterDrills } from '../starterDrills';
import { DRILL_CATEGORIES, type Drill, type TrainingBlock, type TrainingSession } from '../types';

const act = (drillId: string | null, id = `blk_${drillId}`): TrainingBlock => ({ id, type: 'activity', phase: 'main', minutes: 10, drillId });
const practice = (id: string, date: string, theme: string | undefined, drillIds: (string | null)[], extra: Partial<TrainingSession> = {}) =>
  session({ id, date, ...(theme ? { theme } : { theme: undefined }), blocks: drillIds.map((d, i) => act(d, `${id}_${i}`)), ...extra });

const ctxOf = (sessions: TrainingSession[], theme?: string): PickerContext => ({
  theme: readTheme(theme),
  usage: drillUsage(sessions),
  lastTheme: lastThemeDrillIds(sessions, theme),
  tagLabel: (t) => ({ passing: 'Syöttäminen', shooting: 'Laukominen', dribbling: 'Kuljettaminen' })[t] ?? t,
});
const ids = (list: Drill[]) => list.map((d) => d.id);

describe('browse categories (#14)', () => {
  /** @critical Every stored category lands on one of the owner's categories (or "Muut"): nothing is lost. */
  it('maps every DrillCategory, including the two added by migration 081', () => {
    for (const c of DRILL_CATEGORIES) expect(c in SHELF_OF_CATEGORY).toBe(true);
    expect(shelfOf({ category: 'finishing' })).toBe('finishing');
    expect(shelfOf({ category: 'game' })).toBe('games');
    expect(shelfOf({ category: 'rondo' })).toBe('smallGames');
    expect(shelfOf({ category: 'small_sided_game' })).toBe('smallGames');
    expect(shelfOf({ category: 'physical' })).toBe('warmup');
    expect(shelfOf({ category: 'goalkeeping' })).toBe('goalkeeper');
    expect(shelfOf({ category: 'other' })).toBeNull();
    const all = DRILL_SHELVES.flatMap(categoriesOfShelf);
    expect(new Set(all).size).toBe(all.length);
    expect([...all, 'other'].sort()).toEqual([...DRILL_CATEGORIES].sort());
  });

  it('the starter drills cover warm-up, technique, small games, finishing and games', () => {
    const shelves = new Set(getStarterDrills('fi').map(shelfOf));
    for (const s of ['warmup', 'technique', 'smallGames', 'finishing', 'games'] as const) expect(shelves.has(s)).toBe(true);
  });
});

describe('theme <-> focus tags', () => {
  it('reads the focus tag labels and typed themes in Finnish and English', () => {
    expect(readTheme('Syöttäminen')?.tags).toEqual(['passing']);
    expect(readTheme('Syöttö ja liike')?.tags).toEqual(['passing']);
    expect(readTheme('Viimeistely')?.tags).toEqual(['shooting']);
    expect(readTheme('Hyökkääminen ja siirtymät')?.tags).toEqual(['attacking', 'transitions']);
    expect(readTheme('Passing')?.tags).toEqual(['passing']);
    expect(readTheme('  ')).toBeNull();
    expect(readTheme('Rohkeus')?.tags).toEqual([]);
  });

  it('matches a drill by a fixed tag the theme names, or an own tag the theme spells out', () => {
    expect(matchesTheme(drill({ focusTags: ['passing'] }), readTheme('Syöttäminen'))).toBe(true);
    expect(matchesTheme(drill({ focusTags: ['dribbling'] }), readTheme('Syöttäminen'))).toBe(false);
    expect(matchesTheme(drill({ focusTags: ['Rohkeus'] }), readTheme('rohkeus'))).toBe(true);
    expect(matchesTheme(drill({ focusTags: ['passing'] }), null)).toBe(false);
  });
});

describe('what the library learns from the sessions (#15)', () => {
  const sessions = [
    practice('s1', '2026-11-03', 'Syöttäminen', ['a', 'b']),
    practice('s2', '2026-11-10', 'Laukominen', ['a', 'c']),
    practice('s3', '2026-11-17', 'Syöttäminen', ['d', null]),
    practice('s4', '2026-11-24', 'Syöttäminen', ['e'], { status: 'cancelled' }),
  ];

  it('counts each session once per drill (groups parts included), cancelled ones left out', () => {
    const blocks: TrainingBlock[] = [
      act('a'),
      { id: 'g', type: 'groups', model: 'same', phase: 'main', minutes: 0, rotationMinutes: 8, groups: [], drills: [
        { id: 'p1', drillId: 'a', minutes: 5, coachIds: [] },
        { id: 'p2', drillId: 'z', minutes: 5, coachIds: [] },
      ] },
    ];
    expect(sessionDrillIds(blocks)).toEqual(['a', 'z']);
    const usage = drillUsage(sessions);
    expect(usage.get('a')).toEqual({ count: 2, lastDate: '2026-11-10' });
    expect(usage.get('d')).toEqual({ count: 1, lastDate: '2026-11-17' });
    expect(usage.has('e')).toBe(false);
  });

  it('"used last time with this theme": the latest earlier practice with the same theme (case ignored)', () => {
    expect([...lastThemeDrillIds(sessions, 'syöttäminen')]).toEqual(['d']);
    expect([...lastThemeDrillIds(sessions, 'Syöttäminen', 's3')]).toEqual(['a', 'b']);
    expect(lastThemeDrillIds(sessions, '').size).toBe(0);
  });

  it('the note on a row', () => {
    const usage = drillUsage(sessions);
    const last = lastThemeDrillIds(sessions, 'Syöttäminen');
    expect(usageNote(drill({ id: 'd' }), usage, last)).toEqual({ kind: 'lastWithTheme' });
    expect(usageNote(drill({ id: 'a' }), usage, last)).toEqual({ kind: 'used', count: 2 });
    expect(usageNote(drill({ id: 'new' }), usage, last)).toEqual({ kind: 'new' });
    expect(usageNote(drill({ id: 'new', source: 'starter' }), usage, last)).toBeNull();
  });
});

describe('the picker sections (#14)', () => {
  const lib = [
    drill({ id: 'pass1', name: 'Syöttöneliö', category: 'technical', focusTags: ['passing'] }),
    drill({ id: 'pass2', name: 'Kolmio', category: 'technical', focusTags: ['passing'], source: 'starter' }),
    drill({ id: 'shoot', name: 'Laukaus', category: 'finishing', focusTags: ['shooting'], playersMin: 4, playersMax: 10 }),
    drill({ id: 'warm', name: 'Hippa', category: 'warmup', focusTags: ['warmup'] }),
    drill({ id: 'game', name: 'Loppupeli 5v5', category: 'game', playersMin: 8, playersMax: 14 }),
    drill({ id: 'misc', name: 'Muu juttu', category: 'other' }),
  ];
  const sessions = [practice('s1', '2026-11-03', 'Syöttäminen', ['pass2']), practice('s2', '2026-11-20', 'Laukominen', ['shoot', 'warm'])];

  /** @critical The owner's order: theme matches, then recently used, then the rest by category; each drill once. */
  it('theme matches first, then recently used, then by category, "Muut" last', () => {
    const sections = pickerSections(lib, {}, ctxOf(sessions, 'Syöttäminen'));
    expect(sections.map((s) => (s.kind === 'shelf' ? `shelf:${s.shelf}` : s.kind))).toEqual([
      'theme',
      'recent',
      'shelf:games',
      'other',
    ]);
    // Last time with this theme first among the matches.
    expect(ids(sections[0].drills)).toEqual(['pass2', 'pass1']);
    // Most recent first.
    expect(ids(sections[1].drills)).toEqual(['warm', 'shoot']);
    const all = sections.flatMap((s) => ids(s.drills));
    expect(new Set(all).size).toBe(lib.length);
  });

  it('without a theme or history: by category, own drills first', () => {
    const sections = pickerSections(lib, {}, ctxOf([]));
    expect(sections.map((s) => (s.kind === 'shelf' ? s.shelf : s.kind))).toEqual(['warmup', 'technique', 'finishing', 'games', 'other']);
    expect(ids(sections[1].drills)).toEqual(['pass1', 'pass2']);
  });

  it('a category, "Omat", a focus tag, the player count and the search narrow the list', () => {
    const ctx = ctxOf(sessions, 'Syöttäminen');
    expect(pickerSections(lib, { shelf: 'technique' }, ctx)).toEqual([{ kind: 'filtered', drills: [lib[1], lib[0]] }]);
    expect(ids(pickerSections(lib, { shelf: 'own' }, ctx)[0].drills)).not.toContain('pass2');
    expect(pickerSections(lib, { tag: 'shooting' }, ctx).flatMap((s) => ids(s.drills))).toEqual(['shoot']);
    expect(pickerSections(lib, { players: 12 }, ctx).flatMap((s) => ids(s.drills))).toEqual(['game']);
    // Search by name and by a fixed tag's label (the coach's language).
    expect(pickerSections(lib, { query: 'hippa' }, ctx).flatMap((s) => ids(s.drills))).toEqual(['warm']);
    expect(pickerSections(lib, { query: 'laukominen' }, ctx).flatMap((s) => ids(s.drills))).toEqual(['shoot']);
    expect(pickerSections(lib, { query: 'zzz' }, ctx)).toEqual([]);
  });

  it('search matches own tags as typed and fixed tags only by label', () => {
    expect(matchesPickerQuery(drill({ focusTags: ['Rohkeus'] }), 'rohkeus')).toBe(true);
    expect(matchesPickerQuery(drill({ focusTags: ['passing'] }), 'passing')).toBe(false);
    expect(matchesPickerQuery(drill({ focusTags: ['passing'] }), 'syöttä', () => 'Syöttäminen')).toBe(true);
  });
});

describe('"Uusi harjoitus teemasta" (#15)', () => {
  const lib: Drill[] = [
    drill({ id: 'w1', name: 'Hippa', category: 'warmup', durationMinutes: 10, focusTags: ['warmup'] }),
    drill({ id: 'w2', name: 'Pallorutiinit', category: 'warmup', durationMinutes: 15, focusTags: ['warmup', 'passing'] }),
    drill({ id: 'p1', name: 'Syöttöneliö', category: 'technical', durationMinutes: 15, focusTags: ['passing'] }),
    drill({ id: 'p2', name: 'Kolmio', category: 'technical', durationMinutes: 12, focusTags: ['passing'] }),
    drill({ id: 'p3', name: 'Rondo', category: 'rondo', durationMinutes: 10, focusTags: ['passing'] }),
    drill({ id: 'p4', name: 'Pelaa läpi', category: 'small_sided_game', durationMinutes: 15, focusTags: ['passing'] }),
    drill({ id: 'x1', name: 'Pujottelu', category: 'technical', durationMinutes: 10, focusTags: ['dribbling'] }),
    drill({ id: 'g1', name: 'Loppupeli', category: 'game', durationMinutes: 20 }),
    drill({ id: 'gk', name: 'Maalivahti', category: 'goalkeeping', durationMinutes: 15, focusTags: ['goalkeeping', 'passing'] }),
  ];
  const ctx = (extra: Partial<SuggestContext> = {}, theme = 'Syöttäminen', sessions: TrainingSession[] = []): SuggestContext => ({
    drills: lib,
    theme: readTheme(theme),
    usage: drillUsage(sessions),
    lastTheme: lastThemeDrillIds(sessions, theme),
    ...extra,
  });

  /** @critical A warm-up, 2-3 theme-matching harjoitteet and a final game; the minutes sum to the practice length. */
  it('suggests a full practice whose minutes sum to the planned length', () => {
    for (const total of [60, 75, 90, 93]) {
      const items = suggestPractice(ctx(), total);
      expect(items.map((x) => x.slot)).toEqual(['warmup', ...Array(mainCount(total)).fill('main'), 'final']);
      expect(items.reduce((s, x) => s + x.minutes, 0)).toBe(total);
      expect(items.every((x) => x.minutes >= 5)).toBe(true);
      expect(items.filter((x) => x.slot === 'main').every((x) => x.themeMatch)).toBe(true);
      expect(new Set(items.map((x) => x.drill.id)).size).toBe(items.length);
    }
    const items = suggestPractice(ctx(), 75);
    // The warm-up that suits the theme; a real game at the end; no goalkeeper drill outside a goalkeeping theme.
    expect(items[0].drill.id).toBe('w2');
    expect(items[items.length - 1].drill.id).toBe('g1');
    expect(items.some((x) => x.drill.id === 'gk')).toBe(false);
  });

  it('learns: the drills of the last practice with this theme and the most used come first', () => {
    const sessions = [practice('s1', '2026-11-03', 'Syöttäminen', ['p4', 'p3']), practice('s2', '2026-11-04', 'Muu', ['p2', 'p2'])];
    const main = slotCandidates('main', ctx({}, 'Syöttäminen', sessions)).map((d) => d.id);
    expect(main.slice(0, 2).sort()).toEqual(['p3', 'p4']);
    // Then the most used (p2 was in a practice with another theme), then the rest.
    expect(main[2]).toBe('p2');
  });

  it('the expected player count puts drills for that many first', () => {
    const lib2 = [
      drill({ id: 'small', name: 'A pieni', category: 'technical', focusTags: ['passing'], playersMin: 2, playersMax: 6 }),
      drill({ id: 'big', name: 'B iso', category: 'technical', focusTags: ['passing'], playersMin: 10, playersMax: 40 }),
    ];
    expect(slotCandidates('main', ctx({ drills: lib2, players: 30 }))[0].id).toBe('big');
  });

  it('with too few theme matches, fills with other main drills (marked not matching)', () => {
    const items = suggestPractice(ctx({}, 'Kuljettaminen'), 75);
    const main = items.filter((x) => x.slot === 'main');
    expect(main[0]).toMatchObject({ themeMatch: true });
    expect(main[0].drill.id).toBe('x1');
    expect(main.slice(1).every((x) => !x.themeMatch)).toBe(true);
  });

  it('"Vaihda" swaps to another theme-matching drill not already in the practice, keeping the minutes', () => {
    const c = ctx();
    const items = suggestPractice(c, 75);
    const i = items.findIndex((x) => x.slot === 'main');
    const swapped = swapSuggestion(items, i, c);
    expect(swapped[i].drill.id).not.toBe(items[i].drill.id);
    expect(swapped[i].themeMatch).toBe(true);
    expect(swapped[i].minutes).toBe(items[i].minutes);
    expect(new Set(swapped.map((x) => x.drill.id)).size).toBe(swapped.length);
    // Swapping again and again cycles through the matches and never repeats one in use.
    let cur = swapped;
    for (let n = 0; n < 6; n++) {
      cur = swapSuggestion(cur, i, c);
      expect(new Set(cur.map((x) => x.drill.id)).size).toBe(cur.length);
      expect(cur[i].themeMatch).toBe(true);
    }
  });

  it('becomes library copies with the fitted minutes', () => {
    const blocks = suggestionBlocks(suggestPractice(ctx(), 60));
    expect(blocks.map((b) => b.drillId)).toEqual(suggestPractice(ctx(), 60).map((x) => x.drill.id));
    expect(blocks.reduce((s, b) => s + b.minutes, 0)).toBe(60);
    expect(blocks[0].phase).toBe('warmup');
  });

  it('an empty library suggests nothing', () => {
    expect(suggestPractice(ctx({ drills: [] }), 75)).toEqual([]);
  });

  it('fitMinutes: exact sums in steps of 5, the main ones absorbing the difference', () => {
    expect(fitMinutes([15, 15, 15, 20], 75, [1, 2]).reduce((a, b) => a + b, 0)).toBe(75);
    expect(fitMinutes([10, 10], 93, [0])).toEqual([48, 45]);
    expect(fitMinutes([10, 10, 10], 8).reduce((a, b) => a + b, 0)).toBe(8);
    expect(fitMinutes([10, 20], 0)).toEqual([10, 20]);
    expect(fitMinutes([], 60)).toEqual([]);
  });
});
