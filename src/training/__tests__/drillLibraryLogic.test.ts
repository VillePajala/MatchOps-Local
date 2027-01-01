import { drill } from '../../../tests/fixtures/training';
import {
  fitsPlayers,
  playerRangeText,
  tagsIn,
  categoriesIn,
  compareDrills,
  duplicateDrill,
  filterDrills,
  matchesDrillQuery,
  newDrill,
  parseCoachingPoints,
  focusTagRanking,
  FOCUS_TAGS_SHOWN,
  AGE_PRESETS,
  ageKey,
  ageRangeText,
  ageRank,
  drillAgeRange,
  filterByAge,
  fitsAge,
  parseAgeKey,
  practiceAgeGroup,
  practiceAgeLabel,
  practiceGroupLabel,
  practiceTeamName,
  practiceAgeOf,
  teamAgeRange,
  coachSports,
  practiceSport,
  starterDrillsFor,
  futsalKit,
} from '../drillLibraryLogic';
import { STARTER_DRILL_DEFS } from '../starterDrills';
import { kindOfText } from '../equipment';
import {
  DRILL_CATEGORIES,
  TRAINING_LIMITS,
  ageRangeOfGroups,
  normalizeAgeRange,
  normalizeDrill,
  normalizeFocusTags,
  normalizePlayerRange,
  validateDrillForSave,
} from '../types';

const NOW = '2026-12-04T12:00:00.000Z';

describe('drill library helpers', () => {
  it('a new drill is an own, blank, unsaved drill with a unique id', () => {
    const a = newDrill('futsal', NOW);
    const b = newDrill('soccer', NOW);
    expect(a).toMatchObject({ name: '', source: 'own', gameType: 'futsal', diagram: null, createdAt: NOW, updatedAt: NOW });
    expect(a.id).toMatch(/^drill_/);
    expect(a.id).not.toBe(b.id);
    // Not saveable until it has a name.
    expect(() => validateDrillForSave(a)).toThrow('Drill name cannot be empty');
  });

  it('a duplicate is a deep, own, non-favourite copy under a new id', () => {
    const original = drill({ isFavorite: true });
    const copy = duplicateDrill(original, '(kopio)', NOW);
    expect(copy.id).not.toBe(original.id);
    expect(copy).toMatchObject({ name: 'Rondo 4v1 (kopio)', isFavorite: false, source: 'own', createdAt: NOW });
    expect(copy.diagram).toEqual(original.diagram);
    copy.diagram!.players[0].x = 99;
    copy.diagram!.arrows[0].from[0] = 99;
    copy.coachingPoints.push('x');
    expect(original.diagram!.players[0].x).toBe(10);
    expect(original.diagram!.arrows[0].from[0]).toBe(10);
    expect(original.coachingPoints).toHaveLength(2);
  });

  /** @edge-case */
  it('a duplicate of a starter drill becomes own, and a long name stays inside the limit', () => {
    const copy = duplicateDrill(drill({ source: 'starter', name: 'x'.repeat(TRAINING_LIMITS.NAME_MAX) }), '(copy)', NOW);
    expect(copy.source).toBe('own');
    expect(copy.name.length).toBe(TRAINING_LIMITS.NAME_MAX);
    expect(copy.name.endsWith(' (copy)')).toBe(true);
    expect(() => validateDrillForSave(copy)).not.toThrow();
  });

  it('search: every word, any of name / description / points / equipment, accents and case folded', () => {
    const d = drill({ name: 'Pään yli', description: 'Pallo ilmassa', coachingPoints: ['Katse ylös'], equipment: [{ type: 'liivit', quantity: 8 }] });
    expect(matchesDrillQuery(d, '')).toBe(true);
    expect(matchesDrillQuery(d, 'paan')).toBe(true);
    expect(matchesDrillQuery(d, 'KATSE liivit')).toBe(true);
    expect(matchesDrillQuery(d, 'katse kartio')).toBe(false);
  });

  it('filters by type and favourites; favourites first, then by name', () => {
    const list = [
      drill({ id: '1', name: 'Öljy', category: 'rondo' }),
      drill({ id: '2', name: 'Aalto', category: 'technical' }),
      drill({ id: '3', name: 'Zeta', category: 'rondo', isFavorite: true }),
      drill({ id: '4', name: 'Bee', category: 'rondo' }),
    ];
    expect(filterDrills(list, {}).map((d) => d.id)).toEqual(['3', '2', '4', '1']);
    expect(filterDrills(list, { category: 'rondo' }).map((d) => d.id)).toEqual(['3', '4', '1']);
    expect(filterDrills(list, { favoritesOnly: true }).map((d) => d.id)).toEqual(['3']);
    expect(compareDrills(list[0], list[0])).toBe(0);
  });

  it('categories present, in the model order', () => {
    const list = [drill({ category: 'other' }), drill({ category: 'warmup' }), drill({ category: 'other' })];
    expect(categoriesIn(list, DRILL_CATEGORIES)).toEqual(['warmup', 'other']);
  });

  it('coaching points: one per line, blanks dropped, trimmed', () => {
    expect(parseCoachingPoints('  Katse ylös \n\n Avaa vartalo\n')).toEqual(['Katse ylös', 'Avaa vartalo']);
    expect(parseCoachingPoints('a\n'.repeat(TRAINING_LIMITS.LIST_MAX + 5))).toHaveLength(TRAINING_LIMITS.LIST_MAX);
  });

  it('player count: an open end holds anything, no count matches no number', () => {
    expect(fitsPlayers({ playersMin: 4, playersMax: 8 }, 4)).toBe(true);
    expect(fitsPlayers({ playersMin: 4, playersMax: 8 }, 9)).toBe(false);
    expect(fitsPlayers({ playersMin: 6 }, 20)).toBe(true);
    expect(fitsPlayers({ playersMax: 6 }, 7)).toBe(false);
    expect(fitsPlayers({}, 6)).toBe(false);
    expect(playerRangeText({ playersMin: 4, playersMax: 8 })).toBe('4\u20138');
    expect(playerRangeText({ playersMin: 5, playersMax: 5 })).toBe('5');
    expect(playerRangeText({ playersMin: 6 })).toBe('6+');
    expect(playerRangeText({})).toBe('');
  });

  it('filters by focus tag (case-insensitive) and by player count', () => {
    const list = [
      drill({ id: '1', name: 'A', focusTags: ['passing'], playersMin: 4, playersMax: 8 }),
      drill({ id: '2', name: 'B', focusTags: ['Kolmiot', 'passing'], playersMin: 10 }),
      drill({ id: '3', name: 'C' }),
    ];
    expect(filterDrills(list, { tag: 'passing' }).map((d) => d.id)).toEqual(['1', '2']);
    expect(filterDrills(list, { tag: 'kolmiot' }).map((d) => d.id)).toEqual(['2']);
    expect(filterDrills(list, { players: 6 }).map((d) => d.id)).toEqual(['1']);
    expect(filterDrills(list, { players: 12, tag: 'passing' }).map((d) => d.id)).toEqual(['2']);
    // Own tags are searchable text too.
    expect(filterDrills(list, { query: 'kolmiot' }).map((d) => d.id)).toEqual(['2']);
  });

  it('tags present: fixed ones in list order, then own tags A-Z, one spelling each', () => {
    expect(
      tagsIn([{ focusTags: ['shooting', 'Ö-peli', 'passing'] }, { focusTags: ['kolmiot', 'Kolmiot'] }, {}]),
    ).toEqual(['passing', 'shooting', 'kolmiot', 'Ö-peli']);
  });

  it('a duplicate copies the tags and player count', () => {
    const original = drill({ focusTags: ['passing'], playersMin: 4, playersMax: 8 });
    const copy = duplicateDrill(original, '(copy)', NOW);
    expect(copy).toMatchObject({ focusTags: ['passing'], playersMin: 4, playersMax: 8 });
    copy.focusTags!.push('x');
    expect(original.focusTags).toEqual(['passing']);
  });

  /** @edge-case stored data is normalized, never trusted */
  it('normalizes the player range and tags', () => {
    expect(normalizePlayerRange(8, 4)).toEqual({ playersMin: 4, playersMax: 8 });
    expect(normalizePlayerRange(0, 150)).toEqual({ playersMin: 1, playersMax: 99 });
    expect(normalizePlayerRange('4', null)).toEqual({});
    expect(normalizeFocusTags([' passing ', 'Passing', 'x'.repeat(60), 3, ''])).toEqual(['passing', 'x'.repeat(TRAINING_LIMITS.TAG_MAX)]);
    expect(normalizeFocusTags(Array.from({ length: 30 }, (_, i) => `t${i}`))).toHaveLength(TRAINING_LIMITS.TAGS_MAX);
    const d = normalizeDrill({ ...drill(), playersMin: 3.6, focusTags: [] });
    expect(d).toMatchObject({ playersMin: 4 });
    expect(d).not.toHaveProperty('focusTags');
  });
});

/** #31: a drill's age range, the practice's age group and the age filter. @critical */
describe('ages (#31)', () => {
  it('normalizes an age range: whole years 3-25, ends in order, open ends kept', () => {
    expect(normalizeAgeRange(6, 9)).toEqual({ ageMin: 6, ageMax: 9 });
    expect(normalizeAgeRange(12, 7)).toEqual({ ageMin: 7, ageMax: 12 });
    expect(normalizeAgeRange(1, 40)).toEqual({ ageMin: 3, ageMax: 25 });
    expect(normalizeAgeRange(9.6, undefined)).toEqual({ ageMin: 10 });
    expect(normalizeAgeRange('8', null)).toEqual({});
  });

  it('reads old starter age groups as the range they cover', () => {
    expect(ageRangeOfGroups(['6-8', '9-11'])).toEqual({ ageMin: 6, ageMax: 11 });
    expect(ageRangeOfGroups(['12-14'])).toEqual({ ageMin: 12, ageMax: 14 });
    expect(ageRangeOfGroups(['U9', 7, null])).toEqual({});
    expect(ageRangeOfGroups(undefined)).toEqual({});
    // Through the normalizer: a stored range wins over the groups; the groups are not kept.
    expect(normalizeDrill({ ...drill(), ageGroups: ['9-11'] })).toMatchObject({ ageMin: 9, ageMax: 11 });
    expect(normalizeDrill({ ...drill(), ageGroups: ['9-11'], ageMin: 6, ageMax: 8 })).toMatchObject({ ageMin: 6, ageMax: 8 });
    expect(normalizeDrill({ ...drill(), ageGroups: ['9-11'] })).not.toHaveProperty('ageGroups');
  });

  it('Helpota / Vaikeuta are trimmed, capped at 1000 characters and dropped when empty', () => {
    const d = normalizeDrill({ ...drill(), easier: '  Isompi alue  ', harder: 'x'.repeat(1200) });
    expect(d?.easier).toBe('Isompi alue');
    expect(d?.harder).toHaveLength(TRAINING_LIMITS.ADAPT_MAX);
    expect(normalizeDrill({ ...drill(), easier: '   ', harder: 7 })).not.toHaveProperty('easier');
  });

  /** P: the editor's Teemat chips - the selected ones and the most used, the rest behind "Näytä kaikki". */
  it('focusTagRanking: every fixed theme and the own ones, the most used first; ties in the fixed order, own A-Z', () => {
    const ranked = focusTagRanking([
      drill({ focusTags: ['shooting', 'passing'] }),
      drill({ focusTags: ['shooting', 'Pressing'] }),
      drill({ focusTags: ['shooting', 'pressing', 'Pressing'] }),
      drill({ focusTags: ['Aloitus'] }),
      drill({}),
    ]);
    expect(ranked.slice(0, 3)).toEqual(['shooting', 'Pressing', 'passing']);
    // Every fixed theme is offered even when no drill has it; own themes once (the first spelling).
    expect(ranked).toEqual(expect.arrayContaining(['warmup', 'physical', 'Aloitus']));
    expect(ranked.filter((x) => x.toLowerCase() === 'pressing')).toHaveLength(1);
    expect(new Set(ranked).size).toBe(ranked.length);
    // Ties: the fixed order (warmup before dribbling), the own theme after the fixed ones with the same count.
    expect(ranked.indexOf('warmup')).toBeLessThan(ranked.indexOf('dribbling'));
    expect(ranked.indexOf('Aloitus')).toBeGreaterThan(ranked.indexOf('passing'));
    expect(focusTagRanking([])).toHaveLength(10);
    expect(FOCUS_TAGS_SHOWN).toBe(6);
  });

  it('age keys, labels text and the quick ranges', () => {
    // P (owner 2026-12-10): 16+ is open at the top.
    expect(AGE_PRESETS.map(ageKey)).toEqual(['6-9', '10-12', '13-15', '16-']);
    expect(ageKey(null)).toBe('');
    expect(ageKey({ min: 13 })).toBe('13-');
    expect(parseAgeKey('6-9')).toEqual({ min: 6, max: 9 });
    expect(parseAgeKey('-9')).toEqual({ max: 9 });
    expect(parseAgeKey('12-6')).toEqual({ min: 6, max: 12 });
    expect(parseAgeKey('')).toBeNull();
    expect(parseAgeKey('-')).toBeNull();
    expect(parseAgeKey('U10')).toBeNull();
    expect(ageRangeText({ min: 6, max: 9 })).toBe('6–9');
    expect(ageRangeText({ min: 13 })).toBe('13+');
    expect(ageRangeText(null)).toBe('');
    expect(drillAgeRange(drill())).toBeNull();
    expect(drillAgeRange(drill({ ageMax: 9 }))).toEqual({ max: 9 });
  });

  it('a team age group as ages: U10 / P10 / T10 = 9-10; free text is not read', () => {
    expect(teamAgeRange('U10')).toEqual({ min: 9, max: 10 });
    expect(teamAgeRange('P11')).toEqual({ min: 10, max: 11 });
    expect(teamAgeRange(' t9 ')).toEqual({ min: 8, max: 9 });
    expect(teamAgeRange('12')).toEqual({ min: 11, max: 12 });
    expect(teamAgeRange('Edustus')).toBeNull();
    expect(teamAgeRange('U3')).toBeNull();
    expect(teamAgeRange(undefined)).toBeNull();
  });

  it("the practice's age group: its team's, else the one all teams share, else none", () => {
    const teams = [
      { id: 't1', ageGroup: 'U10' },
      { id: 't2', ageGroup: 'U12' },
      { id: 't3' },
    ];
    expect(practiceAgeGroup(teams, 't2')).toBe('U12');
    expect(practiceAgeGroup(teams, undefined)).toBeUndefined();
    expect(practiceAgeGroup(teams, 't3')).toBeUndefined();
    expect(practiceAgeGroup([{ id: 'a', ageGroup: 'U9' }, { id: 'b', ageGroup: ' U9' }, { id: 'c' }], undefined)).toBe('U9');
    expect(practiceAgeOf(teams, 't1')).toEqual({ label: 'U10', range: { min: 9, max: 10 } });
    expect(practiceAgeOf([{ id: 'x', ageGroup: 'Edustus' }], 'x')).toBeNull();
  });

  it('the age group as shown: P10 / T10 in Finnish when the gender is known; the stored one stays U10', () => {
    const teams = [
      { id: 't1', ageGroup: 'U10', gender: 'boys' as const },
      { id: 't2', ageGroup: 'U10', gender: 'girls' as const },
    ];
    expect(practiceAgeLabel(teams, 't1', 'fi')).toBe('P10');
    expect(practiceAgeLabel(teams, 't2', 'fi')).toBe('T10');
    expect(practiceAgeLabel(teams, 't1', 'en')).toBe('U10');
    // No team chosen: only a gender every team shares is known.
    expect(practiceAgeLabel(teams, undefined, 'fi')).toBe('U10');
    expect(practiceAgeLabel([teams[0], { ...teams[0], id: 't3' }], undefined, 'fi')).toBe('P10');
    expect(practiceAgeLabel([], undefined, 'fi')).toBeUndefined();
    expect(practiceAgeOf(teams, 't1', 'fi')).toEqual({ label: 'P10', range: { min: 9, max: 10 } });
    expect(practiceAgeGroup(teams, 't1')).toBe('U10');
  });

  it("the card header's group: the practice's team, else the only team, else the shared age group (U11)", () => {
    const teams = [
      { id: 't1', name: 'Testi P10', ageGroup: 'U10' },
      { id: 't2', name: 'Testi P12', ageGroup: 'U12' },
    ];
    expect(practiceGroupLabel(teams, 't2')).toBe('Testi P12');
    expect(practiceGroupLabel(teams, undefined)).toBeUndefined();
    expect(practiceGroupLabel([teams[0]], undefined)).toBe('Testi P10');
    expect(practiceGroupLabel([{ id: 'a', name: ' ', ageGroup: 'U9' }, { id: 'b', name: 'B', ageGroup: 'U9' }], undefined)).toBe('U9');
    expect(practiceGroupLabel([], undefined)).toBeUndefined();
  });

  /** Bug report 2026-12-10: a whole-group practice (no team of its own) lost the team from the shared files' header. */
  it("the shared files' team: the practice's team, else the coach's only team; none with several and none chosen", () => {
    const teams = [
      { id: 't1', name: 'FC Esimerkki P10' },
      { id: 't2', name: 'Testi P12' },
    ];
    expect(practiceTeamName(teams, 't2')).toBe('Testi P12');
    expect(practiceTeamName([teams[0]], undefined)).toBe('FC Esimerkki P10');
    expect(practiceTeamName(teams, undefined)).toBeUndefined();
    expect(practiceTeamName([{ id: 'a', name: ' ' }], undefined)).toBeUndefined();
  });

  it('fits an age when the ranges meet; open ends reach anything; no range never fits', () => {
    expect(fitsAge(drill({ ageMin: 6, ageMax: 9 }), { min: 9, max: 10 })).toBe(true);
    expect(fitsAge(drill({ ageMin: 6, ageMax: 8 }), { min: 9, max: 10 })).toBe(false);
    expect(fitsAge(drill({ ageMin: 13 }), { min: 15, max: 16 })).toBe(true);
    expect(fitsAge(drill({ ageMax: 9 }), { min: 13 })).toBe(false);
    expect(fitsAge(drill(), { min: 6, max: 9 })).toBe(false);
    expect(ageRank(drill({ ageMin: 6, ageMax: 9 }), { min: 6, max: 9 })).toBe(0);
    expect(ageRank(drill(), { min: 6, max: 9 })).toBe(1);
    expect(ageRank(drill({ ageMin: 13, ageMax: 15 }), { min: 6, max: 9 })).toBe(2);
    expect(ageRank(drill({ ageMin: 13, ageMax: 15 }), null)).toBe(0);
  });

  it('the age filter: matches first, then drills without ages; others out; never an empty list', () => {
    const young = drill({ id: 'young', ageMin: 6, ageMax: 9 });
    const open = drill({ id: 'open' });
    const old = drill({ id: 'old', ageMin: 13, ageMax: 15 });
    const young2 = drill({ id: 'young2', ageMin: 8, ageMax: 11 });
    const list = [open, old, young, young2];
    expect(filterByAge(list, { min: 6, max: 9 })).toEqual({ drills: [young, young2, open], fellBack: false });
    expect(filterByAge(list, null)).toEqual({ drills: list, fellBack: false });
    // Nothing for 20-year-olds but a drill without ages: that one stays.
    expect(filterByAge(list, { min: 20 }).drills).toEqual([open]);
    // Nothing at all fits: every drill comes back, and the screen is told.
    expect(filterByAge([old], { min: 6, max: 9 })).toEqual({ drills: [old], fellBack: true });
    expect(filterByAge([], { min: 6, max: 9 })).toEqual({ drills: [], fellBack: false });
  });

  it('the search also reads Helpota / Vaikeuta', () => {
    expect(matchesDrillQuery(drill({ easier: 'Isompi alue' }), 'isompi')).toBe(true);
    expect(matchesDrillQuery(drill({ harder: 'Kaksi kosketusta' }), 'kosketus')).toBe(true);
  });
});

describe('the coach\'s sports and the practice\'s sport (owner r18)', () => {
  it('the main sport is what most teams play (a tie or no teams: soccer; owner r19: nothing else is gated on it)', () => {
    expect(coachSports([{ gameType: 'soccer' }])).toEqual({ main: 'soccer' });
    expect(coachSports([{ gameType: 'futsal' }])).toEqual({ main: 'futsal' });
    expect(coachSports([{ gameType: 'soccer' }, { gameType: 'futsal' }])).toEqual({ main: 'soccer' });
    expect(coachSports([{ gameType: 'futsal' }, { gameType: 'futsal' }, {}])).toEqual({ main: 'futsal' });
    expect(coachSports([])).toEqual({ main: 'soccer' });
  });

  /** @critical a coach whose only team is a futsal team gets futsal practices. */
  it('the practice: its team, else most of its drawings, else the coach\'s main sport', () => {
    const teams = [{ id: 't1', gameType: 'futsal' as const }, { id: 't2', gameType: 'soccer' as const }];
    expect(practiceSport(teams, 't1', [], 'soccer')).toBe('futsal');
    expect(practiceSport(teams, 't2', [{ court: 'futsal' }], 'futsal')).toBe('soccer');
    expect(practiceSport(teams, undefined, [{ court: 'futsal' }, { court: 'futsal' }, {}], 'soccer')).toBe('futsal');
    expect(practiceSport(teams, undefined, [{ court: 'futsal' }, {}], 'futsal')).toBe('futsal');
    expect(practiceSport(teams, undefined, [null, undefined], 'futsal')).toBe('futsal');
    expect(practiceSport([], undefined, [], 'soccer')).toBe('soccer');
  });

  /** @edge-case a tie between the drawings' sports is the coach's main sport, either way. */
  it('a tie between the drawings falls back to the main sport (adding one drill decides it)', () => {
    const tie = [{ court: 'futsal' as const }, {}];
    expect(practiceSport([], undefined, tie, 'soccer')).toBe('soccer');
    expect(practiceSport([], undefined, tie, 'futsal')).toBe('futsal');
    expect(practiceSport([], undefined, [...tie, { court: 'futsal' as const }], 'soccer')).toBe('futsal');
    expect(practiceSport([], undefined, [...tie, {}], 'futsal')).toBe('soccer');
  });
});

describe('starter drills on the futsal floor (owner r18)', () => {
  const futsal = starterDrillsFor('fi', 'futsal');
  const soccer = starterDrillsFor('fi', 'soccer');

  it('football gets every starter drill; futsal only the indoor ones, the same ids', () => {
    expect(soccer).toHaveLength(STARTER_DRILL_DEFS.length);
    expect(futsal.length).toBe(STARTER_DRILL_DEFS.filter((d) => d.indoor).length);
    expect(futsal.length).toBeGreaterThan(30);
    const ids = new Set(soccer.map((d) => d.id));
    expect(futsal.every((d) => ids.has(d.id))).toBe(true);
  });

  it('leaves out the throw-ins and the drills built round a big goal', () => {
    const out = ['starter_throw_and_control', 'starter_throw_control_moving', 'starter_dribble_and_shoot', 'starter_2v1_to_goal', 'starter_one_two_and_shoot', 'starter_3v2_waves', 'starter_4v4_counter_goals'];
    for (const id of out) expect(futsal.some((d) => d.id === id)).toBe(false);
  });

  it('a futsal starter is futsal, drawn on Ruutu on the futsal floor with 3 x 2 m goals and the futsal ball', () => {
    for (const d of futsal) {
      expect(d.gameType).toBe('futsal');
      expect(d.diagram?.court).toBe('futsal');
      expect(d.diagram?.area).toBe('grid');
      expect(d.diagram?.gridSize?.w ?? 20).toBeLessThanOrEqual(20);
      for (const o of d.diagram?.objects ?? []) if (o.type === 'goal') expect(o.goalSize).toBe('small');
      for (const e of d.equipment) expect(e.type).not.toMatch(/^pallo/);
    }
    expect(futsal.some((d) => d.equipment.some((e) => e.type.startsWith('futsalpallo')))).toBe(true);
    expect(starterDrillsFor('en', 'futsal').some((d) => d.equipment.some((e) => /^futsal balls?\b/.test(e.type)))).toBe(true);
  });

  /** Every ball in a futsal starter's kit is the futsal ball, in both languages (no line left as a plain ball). */
  it('every ball line in the futsal starters\' kit reads as the futsal ball', () => {
    for (const lang of ['fi', 'en']) {
      const lines = starterDrillsFor(lang, 'futsal').flatMap((d) => d.equipment);
      expect(lines.some((e) => kindOfText(e.type)?.kind === 'futsal_ball')).toBe(true);
      for (const e of lines) expect(kindOfText(e.type)?.kind).not.toBe('ball');
      // No plain ball word left anywhere in a line ("futsal ball(s)" and "futsalpallo(a)" are fine).
      for (const e of lines) expect(e.type.replace(/futsal balls?/gi, '')).not.toMatch(/(^|\s)(pallo|palloa|ball|balls)(\s|$|\/)/i);
    }
  });

  it('futsalKit: every ball word, anywhere in the line and in any case, is the futsal ball', () => {
    expect(futsalKit('palloa / ryhmä')).toBe('futsalpalloa / ryhmä');
    expect(futsalKit('Pallo')).toBe('Futsalpallo');
    expect(futsalKit('6 palloa')).toBe('6 futsalpalloa');
    expect(futsalKit('balls per player')).toBe('futsal balls per player');
    expect(futsalKit('6 Balls')).toBe('6 futsal Balls');
    expect(futsalKit('futsal balls')).toBe('futsal balls');
    expect(futsalKit('futsalpalloa')).toBe('futsalpalloa');
    expect(futsalKit('kartiota')).toBe('kartiota');
    // A word that only ends in -pallo is not a ball line.
    expect(futsalKit('jalkapallomaali')).toBe('jalkapallomaali');
    expect(futsalKit('2 futsal balls, 4 balls')).toBe('2 futsal balls, 4 futsal balls');
  });

  it('each call gets its own array: changing one never changes the next', () => {
    const a = starterDrillsFor('fi', 'futsal');
    a.reverse();
    expect(starterDrillsFor('fi', 'futsal')[0].id).not.toBe(a[0].id);
  });

  it('an eighth becomes a 20 x 15 m Ruutu (about the same landscape shape, r19); its piece goes', () => {
    const eighth = STARTER_DRILL_DEFS.find((d) => d.indoor && d.id === 'starter_1v1_end_line');
    expect(eighth).toBeTruthy();
    const onFutsal = futsal.find((d) => d.id === 'starter_1v1_end_line')?.diagram;
    expect(onFutsal?.gridSize).toEqual({ w: 20, h: 15 });
    expect(onFutsal).not.toHaveProperty('areaPart');
  });
});
