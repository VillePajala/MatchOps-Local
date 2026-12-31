import { drill, session } from '../../../tests/fixtures/training';
import {
  DRILL_SHELVES,
  SHELF_OF_CATEGORY,
  categoriesOfShelf,
  FEW_MATCHES,
  PRETICK_MAX,
  drillMinutes,
  drillUsage,
  lastThemeDrillIds,
  matchesPickerQuery,
  matchesTheme,
  pickerSections,
  readTheme,
  preTick,
  sessionDrillIds,
  shelfOf,
  shownDrills,
  themeDrillList,
  tickFirst,
  tickedBlocks,
  usageNote,
  type PickerContext,
  type ThemeListContext,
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

describe('"Teemaan sopivat harjoitteet" tick list (#28)', () => {
  const lib: Drill[] = [
    drill({ id: 'w1', name: 'Hippa', category: 'warmup', durationMinutes: 10, focusTags: ['warmup'] }),
    drill({ id: 'w2', name: 'Pallorutiinit', category: 'warmup', durationMinutes: 15, focusTags: ['warmup', 'passing'], source: 'starter' }),
    drill({ id: 'p1', name: 'Syöttöneliö', category: 'technical', durationMinutes: 15, focusTags: ['passing'] }),
    drill({ id: 'p2', name: 'Kolmio', category: 'technical', durationMinutes: 12, focusTags: ['passing'], source: 'starter' }),
    drill({ id: 'p3', name: 'Rondo', category: 'rondo', durationMinutes: 10, focusTags: ['passing'] }),
    drill({ id: 'p4', name: 'Pelaa läpi', category: 'small_sided_game', durationMinutes: 20, focusTags: ['passing'] }),
    drill({ id: 'x1', name: 'Pujottelu', category: 'technical', durationMinutes: 10, focusTags: ['dribbling'] }),
    drill({ id: 'g1', name: 'Loppupeli', category: 'game', durationMinutes: 20, source: 'starter' }),
    drill({ id: 'gk', name: 'Maalivahti', category: 'goalkeeping', durationMinutes: 15, focusTags: ['goalkeeping', 'passing'] }),
  ];
  const ctx = (extra: Partial<ThemeListContext> = {}, theme = 'Syöttäminen', sessions: TrainingSession[] = []): ThemeListContext => ({
    drills: lib,
    theme: readTheme(theme),
    usage: drillUsage(sessions),
    lastTheme: lastThemeDrillIds(sessions, theme),
    ...extra,
  });

  /** @critical Every theme match, own first then the most used; no roles, no warm-up -> theme -> final-game template. */
  it('lists every theme match, own first, then last time with this theme and the most used', () => {
    const sessions = [practice('s1', '2026-11-03', 'Muu', ['p3', 'p4']), practice('s2', '2026-11-04', 'Muu', ['p3', 'w2'])];
    const list = themeDrillList(ctx({}, 'Syöttäminen', sessions));
    // Own (p3 used twice, p4 once, then A-Z: Maalivahti, Syöttöneliö), then the starters (w2 used once, then Kolmio).
    expect(ids(list.matching)).toEqual(['p3', 'p4', 'gk', 'p1', 'w2', 'p2']);
    expect(list.others).toEqual([]);
    // No roles anywhere: the items are plain drills, the order is not warm-up first / game last.
    for (const d of list.matching) {
      expect(d).not.toHaveProperty('slot');
      expect(d).not.toHaveProperty('themeMatch');
    }
    expect(list.matching.some((d) => d.id === 'g1')).toBe(false);
    // The drills of the last practice with this theme lead their source group.
    const last = themeDrillList(ctx({}, 'Syöttäminen', [...sessions, practice('s3', '2026-11-05', 'Syöttäminen', ['p1'])]));
    expect(ids(last.matching).slice(0, 2)).toEqual(['p1', 'p3']);
  });

  it('with fewer than three matches, "Muut harjoitteet" follows (own first); no theme lists nothing', () => {
    const list = themeDrillList(ctx({}, 'Kuljettaminen'));
    expect(FEW_MATCHES).toBe(3);
    expect(ids(list.matching)).toEqual(['x1']);
    expect(list.others.length).toBe(lib.length - 1);
    expect(list.others.filter((d) => d.source === 'own').length).toBe(5);
    expect(list.others.slice(0, 5).every((d) => d.source === 'own')).toBe(true);
    expect(ids(shownDrills(list))[0]).toBe('x1');
    expect(themeDrillList(ctx({}, ''))).toEqual({ matching: [], others: [] });
    expect(themeDrillList(ctx({ drills: [] }))).toEqual({ matching: [], others: [] });
  });

  /** @critical The pre-tick fills the length with whole drills in list order and never overshoots. */
  it('pre-ticks in list order to fill the practice length', () => {
    const list = shownDrills(themeDrillList(ctx()));
    // Own A-Z (none used yet), then the starters: gk is skipped (not a goalkeeping theme).
    expect(ids(list)).toEqual(['gk', 'p4', 'p3', 'p1', 'p2', 'w2']);
    const sum = (picked: string[]) => picked.reduce((s, id) => s + drillMinutes(lib.find((d) => d.id === id)!), 0);
    expect(preTick(list, 45, readTheme('Syöttäminen'))).toEqual(['p4', 'p3', 'p1']);
    expect(sum(preTick(list, 45, readTheme('Syöttäminen')))).toBe(45);
    expect(preTick(list, 60, readTheme('Syöttäminen'))).toEqual(['p4', 'p3', 'p1', 'p2']);
    // A drill that would overshoot is skipped, a shorter one after it still fits (20 + 10, not 15, then 12).
    expect(preTick(list, 42, readTheme('Syöttäminen'))).toEqual(['p4', 'p3', 'p2']);
    for (const total of [15, 30, 45, 75, 90, 120]) {
      const picked = preTick(list, total, readTheme('Syöttäminen'));
      expect(sum(picked)).toBeLessThanOrEqual(total);
      expect(picked.length).toBeLessThanOrEqual(PRETICK_MAX);
      expect(picked).not.toContain('gk');
      // Ticked ids keep the list order.
      expect(picked).toEqual(ids(list).filter((id) => picked.includes(id)));
    }
    // Nothing fits -> the first; an empty list -> nothing.
    expect(preTick(list, 5, readTheme('Syöttäminen'))).toEqual(['p4']);
    expect(preTick([], 60, null)).toEqual([]);
    // A goalkeeping theme may tick the goalkeeper drill.
    const keeper = shownDrills(themeDrillList(ctx({}, 'Maalivahti')));
    expect(preTick(keeper, 60, readTheme('Maalivahti'))).toContain('gk');
  });

  /** @critical Owner 2026-12-07: a practice with harjoitteet - skip those, fill only what is left, no forced first. */
  it('skips the drills already in the practice and fills only the minutes left', () => {
    const list = shownDrills(themeDrillList(ctx()));
    const theme = readTheme('Syöttäminen');
    const exclude = new Set(['p4']);
    expect(preTick(list, 25, theme, { exclude, fallback: false })).toEqual(['p3', 'p1']);
    expect(preTick(list, 25, theme, { exclude })).not.toContain('p4');
    // Nothing fits in what is left: nothing ticked (the fallback is for an empty practice only).
    expect(preTick(list, 5, theme, { exclude, fallback: false })).toEqual([]);
    expect(preTick(list, 0, theme, { exclude, fallback: false })).toEqual([]);
    expect(tickFirst(list, 3, theme, exclude)).toEqual(['p3', 'p1', 'p2']);
    expect(tickFirst(list, 99, theme, exclude)).toHaveLength(list.length - 1);
  });

  it('"Harjoitteita: n" ticks the first n in list order (a goalkeeper drill last unless the theme is goalkeeping)', () => {
    const list = shownDrills(themeDrillList(ctx()));
    const theme = readTheme('Syöttäminen');
    expect(tickFirst(list, 3, theme)).toEqual(['p4', 'p3', 'p1']);
    expect(tickFirst(list, 4, theme)).toEqual(['p4', 'p3', 'p1', 'p2']);
    expect(tickFirst(list, 6, theme)).toEqual(['gk', 'p4', 'p3', 'p1', 'p2', 'w2']);
    expect(tickFirst(list, 0, theme)).toEqual([]);
    expect(tickFirst(list, 99, theme)).toHaveLength(list.length);
  });

  /** @critical Added to the practice in list order (a warm-up first, U12), as library copies with the minutes chosen here. */
  it('the ticked drills become library copies in list order, a warm-up first, whatever order they were ticked in', () => {
    const list = shownDrills(themeDrillList(ctx()));
    const blocks = tickedBlocks(list, new Set(['w2', 'p1', 'p4']), (d) => (d.id === 'p4' ? 25 : drillMinutes(d)));
    expect(blocks.map((b) => b.drillId)).toEqual(['w2', 'p4', 'p1']);
    expect(blocks.map((b) => b.minutes)).toEqual([15, 25, 15]);
    expect(blocks[0].phase).toBe('warmup');
    expect(blocks.every((b) => b.type === 'activity' && b.title)).toBe(true);
    expect(new Set(blocks.map((b) => b.id)).size).toBe(3);
  });

  it('a ticked cool-down goes last; the others keep the list order (U12)', () => {
    const list = [
      drill({ id: 'c', name: 'Loppuverryttely', category: 'cooldown' }),
      drill({ id: 'a', name: 'A', category: 'technical' }),
      drill({ id: 'w', name: 'Lämppä', category: 'warmup' }),
      drill({ id: 'b', name: 'B', category: 'small_sided_game' }),
    ];
    expect(tickedBlocks(list, new Set(['a', 'b', 'c', 'w']), drillMinutes).map((x) => x.drillId)).toEqual(['w', 'a', 'b', 'c']);
  });
});

/** #31: the age filter in "Lisää harjoite" and "Valitse teemaan sopivat". @critical */
describe('the age filter in the picker and the theme list (#31)', () => {
  const lib: Drill[] = [
    drill({ id: 'own_open', name: 'Oma ilman ikää', category: 'technical', focusTags: ['passing'] }),
    drill({ id: 'own_old', name: 'Oma isoille', category: 'technical', focusTags: ['passing'], ageMin: 13, ageMax: 15 }),
    drill({ id: 'own_young', name: 'Oma pienille', category: 'technical', focusTags: ['passing'], ageMin: 6, ageMax: 9 }),
    drill({ id: 's_young', name: 'Aloitus pienille', category: 'technical', focusTags: ['passing'], source: 'starter', ageMin: 6, ageMax: 8 }),
    drill({ id: 's_old', name: 'Aloitus isoille', category: 'technical', focusTags: ['passing'], source: 'starter', ageMin: 12, ageMax: 14 }),
  ];
  const pctx: PickerContext = { theme: null, usage: new Map(), lastTheme: new Set() };
  const young = { min: 6, max: 9 };

  it('the picker leaves out drills for other ages and puts the matches first (own still first)', () => {
    const [shelf] = pickerSections(lib, { age: young }, pctx);
    expect(shelf.kind).toBe('shelf');
    expect(ids(shelf.drills)).toEqual(['own_young', 'own_open', 's_young']);
    // A category chosen: one list, the same rule.
    expect(ids(pickerSections(lib, { shelf: 'technique', age: young }, pctx)[0].drills)).toEqual(['own_young', 'own_open', 's_young']);
    // No age: everything, as before.
    expect(pickerSections(lib, {}, pctx)[0].drills).toHaveLength(5);
  });

  it('the theme list filters and orders by age, after own first; with nothing for the age it lists all and says so', () => {
    const base: ThemeListContext = { drills: lib, theme: readTheme('Syöttäminen'), usage: new Map(), lastTheme: new Set() };
    const list = themeDrillList({ ...base, age: young });
    expect(ids(list.matching)).toEqual(['own_young', 'own_open', 's_young']);
    expect(list.ageFellBack).toBeUndefined();
    expect(themeDrillList({ ...base, age: { min: 13, max: 15 } }).matching.map((d) => d.id)).toEqual(['own_old', 'own_open', 's_old']);
    // Only drills for other ages: every drill comes back, flagged.
    const onlyOld = themeDrillList({ ...base, drills: [lib[1], lib[4]], age: young });
    expect(ids(onlyOld.matching)).toEqual(['own_old', 's_old']);
    expect(onlyOld.ageFellBack).toBe(true);
    // No age chosen: the old order (own first, A-Z).
    expect(ids(themeDrillList(base).matching)).toEqual(['own_open', 'own_old', 'own_young', 's_old', 's_young']);
  });
});
