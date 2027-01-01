import { readKeptTheme, writeKeptTheme, type KeptThemePractice } from '../keptThemePractice';
import { forgetPracticeDrafts } from '../practiceDraft';

const kept: KeptThemePractice = {
  source: 'new',
  day: '2027-01-01',
  values: {
    date: '2027-01-07', theme: '1v1', typed: '', minutes: 60, ageValue: 'all',
    touched: { themeKey: '1v1', ticked: ['a', 'b'], minutes: { a: 10 } },
  },
};

describe('a practice from a theme, left half-made', () => {
  beforeEach(() => window.localStorage.clear());

  /** @critical the phone may end the app while the coach is choosing drills */
  it('is there again after the app was closed, for the same account and day only', () => {
    writeKeptTheme('user-1', kept);
    expect(readKeptTheme('user-1', '2027-01-01')).toEqual(kept);
    expect(readKeptTheme('user-2', '2027-01-01')).toBeNull();
    expect(readKeptTheme('user-1', '2027-01-02')).toBeNull();
  });

  it('goes when it is used, and with the account\'s other half-made practices', () => {
    writeKeptTheme('user-1', kept);
    writeKeptTheme('user-1', null);
    expect(readKeptTheme('user-1', '2027-01-01')).toBeNull();
    writeKeptTheme('user-1', kept);
    forgetPracticeDrafts('user-1');
    expect(readKeptTheme('user-1', '2027-01-01')).toBeNull();
  });

  it.each(['{', '[]', '"x"', '{"source":"new","day":"2027-01-01"}', '{"source":"new","day":"2027-01-01","values":{"date":1}}'])(
    'reads %s as nothing',
    (raw) => {
      window.localStorage.setItem('matchops.training.theme.user-1', raw);
      expect(readKeptTheme('user-1', '2027-01-01')).toBeNull();
    },
  );
});
