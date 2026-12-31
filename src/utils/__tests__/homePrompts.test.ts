/**
 * The marketing-consent card's rules (critical batch "no dialogs"): an inline
 * card at the bottom of Home, shown only when it cannot get in the coach's way.
 * @critical
 */
import { consentCardDue, consentQualified, type ConsentCardInput } from '../homePrompts';

const base: ConsentCardInput = {
  mode: 'cloud',
  showMarketingPrompt: true,
  wizardActive: false,
  homeShowing: true,
  justOnboarded: false,
  qualifiedAtVisitStart: true,
  matchDay: false,
  otherPromptThisVisit: false,
};

describe('consentQualified', () => {
  it.each([
    [{ finishedGames: 0, hasPlan: false }, false],
    [{ finishedGames: 1, hasPlan: false }, true],
    [{ finishedGames: 0, hasPlan: true }, true],
  ])('%o -> %s', (facts, expected) => {
    expect(consentQualified(facts)).toBe(expected);
  });
});

describe('consentCardDue', () => {
  it('shows when a cloud coach who finished a match or saved a plan earlier is on Home, no match today', () => {
    expect(consentCardDue(base)).toBe(true);
  });

  it.each<[string, Partial<ConsentCardInput>]>([
    ['never in local mode', { mode: 'local' }],
    ['answered or dismissed: never again', { showMarketingPrompt: false }],
    ['not over the setup wizard', { wizardActive: true }],
    ['Home only', { homeShowing: false }],
    ['not on the first visit after onboarding (or after the layout notice)', { justOnboarded: true }],
    ['not before the coach finished a match or saved a plan', { qualifiedAtVisitStart: false }],
    ['not before the visit is known', { qualifiedAtVisitStart: null }],
    ['never on a match day', { matchDay: true }],
    ['never on the same visit as another inline card or notice', { otherPromptThisVisit: true }],
  ])('%s', (_label, over) => {
    expect(consentCardDue({ ...base, ...over })).toBe(false);
  });
});
