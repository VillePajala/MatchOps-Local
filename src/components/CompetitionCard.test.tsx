import type { TFunction } from 'i18next';
import { competitionMetaParts } from './CompetitionCard';

const t = ((key: string, fallback?: string) => (key === 'common.genderBoys' ? 'Pojat' : fallback ?? key)) as unknown as TFunction;
const league = { name: 'P12 Harrastesarja', clubSeason: '2026', ageGroup: 'U12', gender: 'boys' as const };

describe('competitionMetaParts: age group and gender', () => {
  it('Finnish: P12 already says boys, so the word is left out', () => {
    expect(competitionMetaParts(league, 'season', t, 'fi')).toEqual(['2026', 'P12']);
  });

  it('keeps what only one of them tells', () => {
    expect(competitionMetaParts({ ...league, ageGroup: undefined }, 'season', t, 'fi')).toEqual(['2026', 'Pojat']);
    expect(competitionMetaParts({ ...league, gender: undefined }, 'season', t, 'fi')).toEqual(['2026', 'U12']);
  });

  it('English keeps the gender word and U12', () => {
    expect(competitionMetaParts(league, 'season', t, 'en')).toEqual(['2026', 'Pojat', 'U12']);
  });
});
