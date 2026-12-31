/**
 * When Home's marketing-consent card shows (critical batch "no dialogs"). The
 * consent question used to be a dialog five seconds into a Home visit, which
 * could land on a match morning. It is now an inline card at the bottom of
 * Home, and only:
 *
 *   - in cloud mode (local mode has no account to send mail to),
 *   - until answered or dismissed (AuthProvider's `showMarketingPrompt`),
 *   - once the coach has finished a match or saved a plan - and not on the same
 *     Home visit as that action (qualified when the visit began),
 *   - never on a match day (any game dated today),
 *   - never on a visit that already shows another inline card or notice (the
 *     basic-layout notice, the missing-result row), nor the first visit after
 *     onboarding, nor over the setup wizard.
 *
 * Pure: the card gathers the facts.
 */

export interface ConsentCardInput {
  mode: 'local' | 'cloud';
  showMarketingPrompt: boolean;
  wizardActive: boolean;
  homeShowing: boolean;
  /** The first visit after onboarding, or the layout notice took this visit. */
  justOnboarded: boolean;
  /** Qualified (see consentQualified) when this Home visit began; null = not known yet. */
  qualifiedAtVisitStart: boolean | null;
  /** A game is dated today. */
  matchDay: boolean;
  /** Another inline card or notice has this visit. */
  otherPromptThisVisit: boolean;
}

/** The coach has finished a match or saved a plan. */
export function consentQualified(facts: { finishedGames: number; hasPlan: boolean }): boolean {
  return facts.finishedGames > 0 || facts.hasPlan;
}

export function consentCardDue(input: ConsentCardInput): boolean {
  return (
    input.mode === 'cloud' &&
    input.showMarketingPrompt &&
    !input.wizardActive &&
    input.homeShowing &&
    !input.justOnboarded &&
    input.qualifiedAtVisitStart === true &&
    !input.matchDay &&
    !input.otherPromptThisVisit
  );
}
