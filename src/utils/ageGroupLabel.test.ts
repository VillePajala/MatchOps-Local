import i18n from '@/i18n';
import { AGE_GROUPS } from '@/config/gameOptions';
import { ageGroupLabel, knownGender, nameTellsAgeGroup } from './ageGroupLabel';

/** Display only: P12 / T12 in Finnish when the gender is known; stored values stay U12. */
describe('ageGroupLabel', () => {
  it('Finnish: P for boys, T for girls, for every age group', () => {
    expect(ageGroupLabel('U12', 'boys', 'fi')).toBe('P12');
    expect(ageGroupLabel('U12', 'girls', 'fi-FI')).toBe('T12');
    expect(AGE_GROUPS.map((a) => ageGroupLabel(a, 'boys', 'fi'))).toEqual(AGE_GROUPS.map((a) => a.replace('U', 'P')));
  });

  it('keeps U12 when the gender is not chosen or is something else (mixed)', () => {
    expect(ageGroupLabel('U12', undefined, 'fi')).toBe('U12');
    expect(ageGroupLabel('U12', null, 'fi')).toBe('U12');
    expect(ageGroupLabel('U12', 'mixed' as never, 'fi')).toBe('U12');
  });

  it('English keeps U12', () => {
    expect(ageGroupLabel('U12', 'boys', 'en')).toBe('U12');
    expect(ageGroupLabel('U12', 'girls', 'en-GB')).toBe('U12');
  });

  it('leaves other groups and an already Finnish label as they are; nothing is empty', () => {
    expect(ageGroupLabel('Edustus', 'boys', 'fi')).toBe('Edustus');
    expect(ageGroupLabel('P12', 'boys', 'fi')).toBe('P12');
    expect(ageGroupLabel('', 'boys', 'fi')).toBe('');
    expect(ageGroupLabel(undefined, 'girls', 'fi')).toBe('');
  });

  it("follows the app's language when none is given", async () => {
    expect(ageGroupLabel('U12', 'boys')).toBe('U12');
    await i18n.changeLanguage('fi');
    try {
      expect(ageGroupLabel('U12', 'boys')).toBe('P12');
    } finally {
      await i18n.changeLanguage('en');
    }
  });
});

describe('knownGender', () => {
  it('takes the first one that is set', () => {
    expect(knownGender({}, { gender: 'girls' }, { gender: 'boys' })).toBe('girls');
    expect(knownGender({ gender: 'boys' }, { gender: 'girls' })).toBe('boys');
    expect(knownGender(undefined, null, {})).toBeUndefined();
  });
});

describe('nameTellsAgeGroup', () => {
  it('reads U, P and T of the same age as the same group', () => {
    expect(nameTellsAgeGroup('FC Esimerkki P12', 'P12')).toBe(true);
    expect(nameTellsAgeGroup('FC Esimerkki P12', 'U12')).toBe(true);
    expect(nameTellsAgeGroup('T-12 Esimerkki', 'U12')).toBe(true);
  });

  it('does not take another age or the end of a word for it', () => {
    expect(nameTellsAgeGroup('FC Esimerkki', 'P12')).toBe(false);
    expect(nameTellsAgeGroup('FC Esimerkki P11', 'P12')).toBe(false);
    expect(nameTellsAgeGroup('FC Esimerkki P120', 'P12')).toBe(false);
    expect(nameTellsAgeGroup('HUP12', 'P12')).toBe(false);
  });
});
