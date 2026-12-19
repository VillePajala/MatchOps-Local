import {
  knownPositionIds,
  POSITIONS,
  POSITION_IDS,
  POSITION_ABBREV_FALLBACK,
  POSITION_LABEL_FALLBACK,
  POSITION_FORMATS,
  positionsForSport,
  positionsForFormat,
  inferFormat,
  orderPositionIds,
  positionAbbrevKey,
  positionLabelKey,
  positionSportOf,
} from './positions';
import fiLocale from '../../public/locales/fi/common.json';
import enLocale from '../../public/locales/en/common.json';

describe('positions config', () => {
  it('has a fallback abbrev and label for every position id', () => {
    POSITION_IDS.forEach(id => {
      expect(POSITION_ABBREV_FALLBACK[id]).toBeTruthy();
      expect(POSITION_LABEL_FALLBACK[id]).toBeTruthy();
    });
  });

  it('filters positions by sport (legacy/undefined = soccer)', () => {
    const soccer = positionsForSport('soccer').map(p => p.id);
    const futsal = positionsForSport('futsal').map(p => p.id);
    const legacy = positionsForSport(undefined).map(p => p.id);

    expect(soccer).toContain('cb');
    expect(soccer).not.toContain('fixo');
    expect(futsal).toContain('fixo');
    expect(futsal).toContain('gk'); // GK is shared
    expect(futsal).not.toContain('cb');
    expect(legacy).toEqual(soccer); // undefined treated as soccer
  });

  it('keeps every position within the declared sport list', () => {
    POSITIONS.forEach(p => {
      expect(p.sports.length).toBeGreaterThan(0);
    });
  });

  it('orders position ids back-to-front (GK first) regardless of input order', () => {
    // st, cb, rb, gk -> gk, rb, cb, st (POSITIONS declaration order)
    expect(orderPositionIds(['st', 'cb', 'rb', 'gk'])).toEqual(['gk', 'rb', 'cb', 'st']);
  });

  it('scopes the palette by format; 11v11 is the full soccer set', () => {
    const five = positionsForFormat('5v5').map(p => p.id);
    const eleven = positionsForFormat('11v11').map(p => p.id);
    expect(five.length).toBeLessThan(eleven.length);
    expect(five).not.toContain('rwb'); // wing-back is 11v11 only
    expect(five).toContain('gk');
    // 11v11 covers every soccer position.
    const soccerIds = positionsForSport('soccer').map(p => p.id);
    expect([...eleven].sort()).toEqual([...soccerIds].sort());
    // every format references only real position ids
    Object.values(POSITION_FORMATS).flat().forEach(id => expect(POSITION_IDS).toContain(id));
  });

  it('the "all" format is every position in the library (manual override)', () => {
    const all = positionsForFormat('all').map(p => p.id);
    expect([...all].sort()).toEqual([...POSITION_IDS].sort());
    expect(all).toContain('rwb'); // soccer
    expect(all).toContain('fixo'); // futsal
  });

  it('infers a default format (futsal by type, else by squad size), overridable', () => {
    expect(inferFormat('futsal', 20)).toBe('futsal');
    expect(inferFormat('soccer', 7)).toBe('5v5');
    expect(inferFormat('soccer', 11)).toBe('8v8');
    expect(inferFormat('soccer', 16)).toBe('11v11');
    expect(inferFormat(undefined, 16)).toBe('11v11'); // legacy = soccer
  });
});

describe('knownPositionIds', () => {
  /** Stale or mistyped ids never reach the stats; nothing left means "not recorded". */
  it('keeps known ids once, in order, and returns undefined when none remain', () => {
    expect(knownPositionIds(['gk', 'nope', 'st', 'gk'])).toEqual(['gk', 'st']);
    expect(knownPositionIds(['nope'])).toBeUndefined();
    expect(knownPositionIds([])).toBeUndefined();
    expect(knownPositionIds(undefined)).toBeUndefined();
    expect(knownPositionIds('gk' as unknown as string[])).toBeUndefined();
  });
});

/**
 * T35 (owner 2026-12-19): the FI futsal chips are plain Finnish
 * (MV · Puolustaja · Laita · Kärki); football keeps the English codes, GK
 * included; EN is unchanged.
 */
describe('position texts per sport (T35)', () => {
  const fi = fiLocale.playingPositions as Record<string, { label: string; abbrev: string }>;
  const en = enLocale.playingPositions as Record<string, { label: string; abbrev: string }>;
  const fiAbbrev = (id: string, sport?: 'soccer' | 'futsal') => {
    const { key } = positionAbbrevKey(id, sport);
    const [, textId] = key.split('.');
    return fi[textId].abbrev;
  };
  const fiLabel = (id: string, sport?: 'soccer' | 'futsal') => fi[positionLabelKey(id, sport).key.split('.')[1]].label;

  /** @critical */
  it('futsal chips read MV · Puolustaja · Laita · Kärki in Finnish', () => {
    expect(positionsForFormat('futsal').map(p => fiAbbrev(p.id, 'futsal'))).toEqual(['MV', 'Puolustaja', 'Laita', 'Kärki']);
    expect(['fixo', 'ala', 'pivo'].map(id => fiLabel(id, 'futsal'))).toEqual(['Puolustaja', 'Laita', 'Kärki']);
    expect(fiLabel('gk', 'futsal')).toBe('Maalivahti');
  });

  /** @critical */
  it('football keeps the English codes, GK included', () => {
    expect(fiAbbrev('gk', 'soccer')).toBe('GK');
    expect(fiAbbrev('gk')).toBe('GK');
    expect(positionsForSport('soccer').map(p => fiAbbrev(p.id, 'soccer'))).toEqual(
      positionsForSport('soccer').map(p => POSITION_ABBREV_FALLBACK[p.id]),
    );
  });

  it('EN is unchanged (GK / FIXO / ALA / PIVO)', () => {
    expect(['gk', 'fixo', 'ala', 'pivo'].map(id => en[positionAbbrevKey(id, 'futsal').key.split('.')[1]].abbrev)).toEqual(['GK', 'FIXO', 'ALA', 'PIVO']);
  });

  it('every key the helpers can produce exists in both locales', () => {
    for (const id of POSITION_IDS) for (const sport of ['soccer', 'futsal'] as const) {
      for (const k of [positionAbbrevKey(id, sport), positionLabelKey(id, sport)]) {
        const [, textId, field] = k.key.split('.');
        expect(fi[textId]?.[field as 'label' | 'abbrev']).toBeTruthy();
        expect(en[textId]?.[field as 'label' | 'abbrev']).toBeTruthy();
      }
    }
  });

  it('a set of games reads as futsal only when every game is futsal', () => {
    expect(positionSportOf([{ gameType: 'futsal' }, { gameType: 'futsal' }])).toBe('futsal');
    expect(positionSportOf([{ gameType: 'futsal' }, { gameType: 'soccer' }])).toBe('soccer');
    expect(positionSportOf([{ gameType: 'futsal' }, {}])).toBe('soccer');
    expect(positionSportOf([])).toBe('soccer');
  });
});
