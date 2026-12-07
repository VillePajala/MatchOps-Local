/**
 * @critical - this module decides whether two team names are the same team.
 * A false merge destroys real data: two squads' games collapse into one
 * opponent and neither coach can tell afterwards. The colour case below is
 * the whole reason fuzzy matching was rejected, so it is tested first.
 */
import {
  normalizeOpponentName,
  isSameOpponent,
  findExistingSpelling,
  addOpponentToList,
  groupOpponentVariants,
  preferredSpellings,
  listOpponents,
  knownOpponentPool,
  curatedOpponentNames,
  competitionOpponents,
  opponentSuggestions,
  playedOpponentsByCompetition,
  settleSpelling,
  NO_ADOPTION,
} from './opponentNames';

describe('normalizeOpponentName', () => {
  it('folds the writing-style differences a coach actually produces', () => {
    // Case, separators and stray whitespace - the owner's own examples.
    const key = 'ips sininen';
    expect(normalizeOpponentName('IPS/Sininen')).toBe(key);
    expect(normalizeOpponentName('IPS Sininen')).toBe(key);
    expect(normalizeOpponentName('IPS - Sininen')).toBe(key);
    expect(normalizeOpponentName('  ips   sininen ')).toBe(key);
    expect(normalizeOpponentName('IPS–Sininen')).toBe(key);
  });

  it('folds case alone', () => {
    expect(normalizeOpponentName('IPS')).toBe('ips');
    expect(normalizeOpponentName('Ips')).toBe('ips');
    expect(normalizeOpponentName('ips')).toBe('ips');
  });

  it('is empty for nothing, so a blank name can never match another blank', () => {
    expect(normalizeOpponentName('')).toBe('');
    expect(normalizeOpponentName('   ')).toBe('');
    expect(normalizeOpponentName(null)).toBe('');
    expect(normalizeOpponentName(undefined)).toBe('');
    expect(isSameOpponent('', '')).toBe(false);
    expect(isSameOpponent('  ', null)).toBe(false);
  });

  /**
   * @critical - the reason this module normalises instead of scoring
   * similarity. These two differ by one word out of two and every edit
   * distance rates them as nearly identical, but they are different teams.
   */
  it('NEVER folds two teams that differ by their colour', () => {
    expect(isSameOpponent('IPS/Punainen', 'IPS/Sininen')).toBe(false);
    expect(isSameOpponent('PePo Keltainen', 'PePo Sininen')).toBe(false);
    // Across writing styles too - the separator must not become the story.
    expect(isSameOpponent('IPS Punainen', 'IPS/Sininen')).toBe(false);
  });

  /**
   * Genuinely ambiguous: shorthand, or the club versus one of its teams.
   * Not this module's call, so it must stay unmerged.
   */
  it('does not fold a bare club name into one of its teams', () => {
    expect(isSameOpponent('IPS', 'IPS Punainen')).toBe(false);
  });

  /**
   * @edge-case - stripping diacritics would fold genuinely different Finnish
   * words. Coaches type on Finnish keyboards; this is the safer default.
   */
  it('keeps ä and ö distinct from a and o', () => {
    expect(isSameOpponent('Hämeenlinna', 'Hameenlinna')).toBe(false);
    expect(normalizeOpponentName('HÄMEENLINNA')).toBe('hämeenlinna');
  });

  it('does not fold a real typo, and is not meant to', () => {
    // A transposition is a job for a human, not for a threshold that would
    // sit uncomfortably close to the distance between two colours.
    expect(isSameOpponent('IPS Punainen', 'IPS Punaienn')).toBe(false);
  });
});

describe('findExistingSpelling / addOpponentToList', () => {
  const pool = ['IPS', 'PePo Keltainen'];

  it('offers the spelling already in use rather than the one just typed', () => {
    expect(findExistingSpelling('ips', pool)).toBe('IPS');
    expect(findExistingSpelling('pepo  keltainen', pool)).toBe('PePo Keltainen');
  });

  it('says nothing for a genuinely new name', () => {
    expect(findExistingSpelling('KuPS', pool)).toBeNull();
    expect(findExistingSpelling('   ', pool)).toBeNull();
  });

  /**
   * @critical - the entry-time half of the feature. Adding a variant must be
   * a no-op, or the list itself becomes the mess the sweep tool has to clean.
   */
  it('refuses to add a spelling of a name already in the list', () => {
    const same = addOpponentToList(pool, 'Ips');
    expect(same).toBe(pool); // by reference: nothing happened
    expect(addOpponentToList(pool, '  IPS  ')).toBe(pool);
  });

  it('adds a new name, trimmed, and keeps the coach’s own spelling', () => {
    expect(addOpponentToList(pool, '  KuPS ')).toEqual(['IPS', 'PePo Keltainen', 'KuPS']);
    // A different colour is a different team and must be addable.
    expect(addOpponentToList(pool, 'PePo Sininen')).toHaveLength(3);
  });

  it('ignores an empty name', () => {
    expect(addOpponentToList(pool, '   ')).toBe(pool);
  });
});

describe('groupOpponentVariants', () => {
  it('groups spellings of one name and leaves settled names alone', () => {
    const groups = groupOpponentVariants(['IPS', 'Ips', 'IPS', 'KuPS', 'KuPS']);
    // KuPS is spelled one way throughout - not a conflict, however often it appears.
    expect(groups).toHaveLength(1);
    expect(groups[0].key).toBe('ips');
    expect(groups[0].variants).toEqual(['IPS', 'Ips']);
    expect(groups[0].counts).toEqual({ IPS: 2, Ips: 1 });
    expect(groups[0].total).toBe(3);
  });

  /**
   * The suggestion is the most-used spelling, because the coach's dominant
   * habit is the best available guess. It is a default to accept or overtype,
   * never a claim about what is official.
   */
  it('suggests the most-used spelling', () => {
    const groups = groupOpponentVariants(['Ips', 'IPS', 'IPS', 'IPS']);
    expect(groups[0].suggested).toBe('IPS');
  });

  it('breaks a tie on first appearance, so the suggestion is stable', () => {
    const a = groupOpponentVariants(['Ips', 'IPS']);
    const b = groupOpponentVariants(['Ips', 'IPS']);
    expect(a[0].suggested).toBe('Ips');
    expect(b[0].suggested).toBe(a[0].suggested);
  });

  /**
   * @critical - if this ever groups, the sweep tool would offer to merge two
   * real teams and a coach might accept it.
   */
  it('never groups two teams that differ by colour', () => {
    const groups = groupOpponentVariants([
      'IPS/Punainen', 'IPS Punainen', 'IPS/Sininen', 'IPS Sininen',
    ]);
    expect(groups).toHaveLength(2);
    const keys = groups.map((g) => g.key).sort();
    expect(keys).toEqual(['ips punainen', 'ips sininen']);
  });

  it('puts the group touching the most games first', () => {
    const groups = groupOpponentVariants([
      'KuPS', 'kups',
      'IPS', 'Ips', 'IPS', 'ips', 'IPS',
    ]);
    expect(groups[0].key).toBe('ips');
    expect(groups[0].total).toBe(5);
    expect(groups[1].key).toBe('kups');
  });

  it('ignores blanks rather than grouping them together', () => {
    expect(groupOpponentVariants(['', '  ', 'IPS'])).toEqual([]);
  });
});

/**
 * The rule that keeps entry-time adoption and the sweep tool from
 * contradicting each other.
 * @critical
 */
describe('preferredSpellings', () => {
  it('keeps the spelling used most', () => {
    expect(
      preferredSpellings(['lautp/sininen', 'LauTP / Sininen', 'LauTP / Sininen']),
    ).toEqual(['LauTP / Sininen']);
  });

  /**
   * The coach's real question: typed wrong once, right several times after.
   * The one-off must be outvoted rather than anchoring the name forever.
   */
  it('lets a correct spelling outvote an early typo', () => {
    const occurrences = ['ips musta', 'IPS/Musta', 'IPS/Musta', 'IPS/Musta'];
    expect(preferredSpellings(occurrences)).toEqual(['IPS/Musta']);
  });

  /** Stable, not arbitrary: a tie keeps whichever was seen first. */
  it('breaks a tie on first appearance', () => {
    expect(preferredSpellings(['KuPS', 'kups'])).toEqual(['KuPS']);
    expect(preferredSpellings(['kups', 'KuPS'])).toEqual(['kups']);
  });

  it('agrees with what the sweep tool would suggest', () => {
    const occurrences = ['Lautp sininen', 'LAUTP/Sininen', 'LAUTP/Sininen'];
    const [group] = groupOpponentVariants(occurrences);
    expect(preferredSpellings(occurrences)).toEqual([group.suggested]);
  });

  it('never merges two real teams', () => {
    expect(preferredSpellings(['IPS/Punainen', 'IPS/Sininen']).sort()).toEqual([
      'IPS/Punainen',
      'IPS/Sininen',
    ]);
  });

  it('passes a single-spelling name through and ignores blanks', () => {
    expect(preferredSpellings(['HJK', '', '   '])).toEqual(['HJK']);
  });
});

/**
 * The list a conflict view can never produce: a name spelled the same way
 * everywhere is invisible to groupOpponentVariants by definition, and that is
 * exactly the name a coach may need to correct.
 * @critical
 */
describe('listOpponents', () => {
  it('includes a name written only one way', () => {
    expect(groupOpponentVariants(['HJK', 'HJK'])).toHaveLength(0);
    expect(listOpponents(['HJK', 'HJK'])).toEqual([
      { key: 'hjk', spelling: 'HJK', count: 2, variants: 1 },
    ]);
  });

  it('shows one row per team, using the most-used spelling', () => {
    const rows = listOpponents(['ips musta', 'IPS/Musta', 'IPS/Musta']);
    expect(rows).toEqual([{ key: 'ips musta', spelling: 'IPS/Musta', count: 3, variants: 2 }]);
  });

  it('puts the most-played team first', () => {
    const rows = listOpponents(['HJK', 'KuPS', 'KuPS', 'KuPS']);
    expect(rows.map((r) => r.spelling)).toEqual(['KuPS', 'HJK']);
  });

  it('keeps two real teams apart', () => {
    expect(listOpponents(['IPS/Punainen', 'IPS/Sininen'])).toHaveLength(2);
  });

  it('ignores blanks', () => {
    expect(listOpponents(['', '  ', 'HJK'])).toHaveLength(1);
  });
});

describe('knownOpponentPool', () => {
  it('puts curated names first, then played ones, most-used spelling of each, no duplicates', () => {
    const pool = knownOpponentPool(
      [{ opponents: ['IPS', 'KuPS'] }, { opponents: null }],
      [{ opponentName: 'ips' }, { opponentName: 'HJK' }, { opponentName: 'Hjk' }, { opponentName: 'Hjk' }, null, { opponentName: '' }],
    );
    expect(pool).toEqual(['IPS', 'KuPS', 'Hjk']);
  });

  it("counts a tournament level's list as curated, ahead of played names", () => {
    const pool = knownOpponentPool(
      [{ opponents: ['IPS'] }],
      [{ opponentName: 'HJK' }, { opponentName: 'pk-35' }],
      [{ series: [{ id: 'se1', opponents: ['PK-35', 'Ilves'] }, { id: 'se2' }] }],
    );
    expect(pool).toEqual(['IPS', 'PK-35', 'Ilves', 'HJK']);
  });
});

describe('curatedOpponentNames', () => {
  it("lists leagues' names, then every tournament level's", () => {
    expect(
      curatedOpponentNames(
        [{ opponents: ['IPS'] }, { opponents: null }],
        [{ series: [{ id: 'a', opponents: ['KuPS'] }, { id: 'b', opponents: null }] }, { series: null }, {}],
      ),
    ).toEqual(['IPS', 'KuPS']);
  });

  it('survives missing data', () => {
    expect(curatedOpponentNames(undefined, undefined)).toEqual([]);
  });
});

/**
 * The list a game's opponent field offers first. In a tournament it is the
 * chosen level's (taso) list, so switching the level switches the list.
 * @critical
 */
describe('competitionOpponents', () => {
  const seasons = [{ id: 's1', opponents: ['IPS', 'KuPS'] }];
  const tournaments = [
    {
      id: 't1',
      series: [
        { id: 'kilpa', opponents: ['HJK', 'PK-35'] },
        { id: 'harraste', opponents: ['Ilves'] },
        { id: 'haaste' },
      ],
    },
    { id: 't_none' },
  ];

  it("offers a league's list", () => {
    expect(competitionOpponents({ seasonId: 's1' }, seasons, tournaments)).toEqual(['IPS', 'KuPS']);
  });

  it("offers the chosen level's list, and switching the level switches it", () => {
    expect(competitionOpponents({ tournamentId: 't1', seriesId: 'kilpa' }, seasons, tournaments)).toEqual(['HJK', 'PK-35']);
    expect(competitionOpponents({ tournamentId: 't1', seriesId: 'harraste' }, seasons, tournaments)).toEqual(['Ilves']);
  });

  it('offers nothing for a tournament without a level chosen, a level without a list, or no levels', () => {
    expect(competitionOpponents({ tournamentId: 't1' }, seasons, tournaments)).toEqual([]);
    expect(competitionOpponents({ tournamentId: 't1', seriesId: 'haaste' }, seasons, tournaments)).toEqual([]);
    expect(competitionOpponents({ tournamentId: 't_none', seriesId: 'kilpa' }, seasons, tournaments)).toEqual([]);
    expect(competitionOpponents({}, seasons, tournaments)).toEqual([]);
  });

  it("never offers another tournament's level", () => {
    expect(competitionOpponents({ tournamentId: 't_none', seriesId: 'harraste' }, seasons, tournaments)).toEqual([]);
  });
});

/** The rule both name boxes of an added game follow (phase 2 name adoption). */
describe('settleSpelling', () => {
  const pool = ['IPS', 'KuPS'];
  it('adopts an earlier spelling', () => {
    const r = settleSpelling(NO_ADOPTION, 'ips', pool);
    expect(r.value).toBe('IPS');
    expect(r.state.last).toEqual({ typed: 'ips', adopted: 'IPS' });
  });
  it('keeps a spelling the coach types again after it was adopted, and never adopts it after that', () => {
    const first = settleSpelling(NO_ADOPTION, 'ips', pool);
    const second = settleSpelling(first.state, 'ips', pool);
    expect(second.value).toBe('ips');
    expect(second.state.insisted).toBe('ips');
    expect(settleSpelling(second.state, 'ips', pool).value).toBe('ips');
  });
  it('leaves a genuinely new name alone', () => {
    const r = settleSpelling(NO_ADOPTION, 'IPS/Punainen', pool);
    expect(r.value).toBe('IPS/Punainen');
    expect(r.state.last).toBeNull();
  });
  it('does nothing with an empty box', () => {
    expect(settleSpelling(NO_ADOPTION, '   ', pool).value).toBe('');
  });
});

/**
 * Review 5.10: the usage count is games only. A name also in a season's opponent list
 * is not counted twice, and a listed name with no games still shows, at 0.
 * @critical
 */
describe('listOpponents - games are the count', () => {
  it('counts games only; listed names add the name, not a game', () => {
    const rows = listOpponents(['Ilves', 'Ilves', 'HJK'], ['Ilves', 'HJK', 'KuPS']);
    expect(rows.find((r) => r.key === normalizeOpponentName('Ilves'))?.count).toBe(2);
    expect(rows.find((r) => r.key === normalizeOpponentName('HJK'))?.count).toBe(1);
    expect(rows.find((r) => r.key === normalizeOpponentName('KuPS'))?.count).toBe(0);
  });

  it('a listed spelling still counts as a variant of the name', () => {
    const [row] = listOpponents(['Ilves'], ['ilves ']);
    expect(row).toMatchObject({ count: 1, spelling: 'Ilves' });
  });
});

describe('playedOpponentsByCompetition', () => {
  it('lists the teams each league / tournament has met, most-used spelling of each', () => {
    const played = playedOpponentsByCompetition([
      { opponentName: 'IPS', seasonId: 's1' },
      { opponentName: 'Ips', seasonId: 's1' },
      { opponentName: 'IPS', seasonId: 's1' },
      { opponentName: 'KuPS', tournamentId: 'tn1' },
      { opponentName: '  ', seasonId: 's1' },
      null,
    ]);
    expect(played).toEqual({ s1: ['IPS'], tn1: ['KuPS'] });
  });
});

describe('opponentSuggestions', () => {
  it("puts the competition's teams first, then every other known name, once each", () => {
    expect(
      opponentSuggestions({ curated: ['Ilves'], played: ['KuPS', 'ilves'], known: ['PK-35', 'KUPS'] }),
    ).toEqual(['Ilves', 'KuPS', 'PK-35']);
    expect(opponentSuggestions({})).toEqual([]);
  });
});
