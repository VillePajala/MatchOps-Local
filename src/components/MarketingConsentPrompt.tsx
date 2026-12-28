'use client';

import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/contexts/AuthProvider';
import {
  claimHomePrompt,
  getHomeVisit,
  useHomePromptThisVisit,
  useHomeShowing,
  useOnboardingJustFinished,
  useSetupWizardActive,
} from '@/components/setupWizardActive';
import { consentCardDue, consentQualified } from '@/utils/homePrompts';
import logger from '@/utils/logger';
import { primaryButtonStyle, secondaryButtonStyle } from '@/styles/modalStyles';

export interface MarketingConsentPromptProps {
  /** Games the account has finished; null while Home's data is not read yet. */
  finishedGames: number | null;
  /** The account has a saved plan; undefined while not known. */
  hasPlan: boolean | undefined;
  /** A game is dated today. */
  matchDay: boolean;
}

/**
 * MarketingConsentPrompt - the marketing-consent question as an INLINE card at
 * the bottom of Home (critical batch "no dialogs": nothing modal on Home on a
 * match day). The text and the answer handling are unchanged; when it shows is
 * decided by `consentCardDue` (utils/homePrompts.ts). Shown once to cloud users
 * who have never been asked; answering or closing it is final.
 */
export default function MarketingConsentPrompt({ finishedGames, hasPlan, matchDay }: MarketingConsentPromptProps) {
  const { t } = useTranslation();
  const { mode, showMarketingPrompt, setMarketingConsent, dismissMarketingPrompt } = useAuth();
  // Never over the first-sign-in setup wizard (Onboarding v2).
  const wizardActive = useSetupWizardActive();
  // Home only (review 7.5).
  const homeShowing = useHomeShowing();
  // Not on the first Home visit right after onboarding (review R13), nor on a
  // visit the layout notice took.
  const justOnboarded = useOnboardingJustFinished();
  const promptThisVisit = useHomePromptThisVisit();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

  // Qualified as this Home visit began: the coach who saves their first plan
  // (or ends a match) and comes back to Home is not asked on that same visit.
  const known = finishedGames !== null && hasPlan !== undefined;
  const qualifiedNow = known ? consentQualified({ finishedGames, hasPlan }) : null;
  // The first value seen on a visit is kept for that visit (state, updated
  // during render - React's pattern for deriving from a changing input).
  const visit = getHomeVisit();
  const [visitStart, setVisitStart] = useState<{ visit: number; qualified: boolean } | null>(null);
  if (homeShowing && qualifiedNow !== null && visitStart?.visit !== visit) {
    setVisitStart({ visit, qualified: qualifiedNow });
  }
  const qualifiedAtVisitStart = visitStart?.visit === visit ? visitStart.qualified : null;

  const due = consentCardDue({
    mode,
    showMarketingPrompt,
    wizardActive,
    homeShowing,
    justOnboarded,
    qualifiedAtVisitStart,
    matchDay,
    otherPromptThisVisit: promptThisVisit !== null && promptThisVisit !== 'consent',
  });
  // Showing takes this visit's one prompt (the layout notice then waits).
  // Per visit: leaving Home frees the claim, so the next visit claims again.
  const [claimedVisit, setClaimedVisit] = useState<number | null>(null);
  useEffect(() => {
    if (due && claimedVisit !== visit && claimHomePrompt('consent')) setClaimedVisit(visit);
  }, [due, claimedVisit, visit]);

  if (!due || claimedVisit !== visit) return null;

  // Dismiss only once the choice is saved (review 6.7): dismissing sets the per-user
  // "seen" flag, so on a failed save the prompt used to vanish for good - a coach who
  // said yes was not opted in and thought they were. On failure the prompt stays,
  // says so, and the coach can try again or close it.
  const submit = async (granted: boolean) => {
    setIsSubmitting(true);
    setSaveFailed(false);
    let saved = false;
    try {
      const result = await setMarketingConsent(granted);
      if (result.error) {
        logger.warn(`[MarketingConsentPrompt] Failed to ${granted ? 'grant consent' : 'record decline'}:`, result.error);
      } else {
        saved = true;
      }
    } catch (error) {
      logger.warn('[MarketingConsentPrompt] Saving the choice threw:', error);
    } finally {
      setIsSubmitting(false);
    }
    if (saved) {
      dismissMarketingPrompt();
    } else {
      setSaveFailed(true);
    }
  };

  const handleAccept = () => submit(true);
  const handleDecline = () => submit(false);

  const handleDismiss = () => {
    dismissMarketingPrompt();
  };

  return (
    <section
      className="relative s1-list font-ui p-5 w-full"
      aria-label={t('marketingConsent.promptTitle', 'Stay in the loop?')}
      data-testid="marketing-consent-card"
    >
      {/* Dismiss button */}
      <button
        onClick={handleDismiss}
        className="absolute top-1 right-1 inline-flex h-11 w-11 items-center justify-center rounded-full text-ink-3 hover:text-ink hover:bg-white/[0.06] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
        aria-label={t('common.close', 'Close')}
        disabled={isSubmitting}
      >
        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>

      <h3 className="font-display text-2xl font-bold text-ink pr-10">
        {t('marketingConsent.promptTitle', 'Stay in the loop?')}
      </h3>
      <p className="text-[15px] leading-snug text-ink-2 mt-2 mb-4">
        {t('marketingConsent.promptDescription', 'Get occasional product updates, tips, and new feature announcements via email. You can change this anytime in Settings.')}
      </p>

      {saveFailed && (
        <p role="alert" data-testid="marketing-consent-error" className="text-[13px] text-loss mb-3">
          {t('marketingConsent.updateFailed', 'Failed to update marketing preferences')}
        </p>
      )}

      <div className="flex flex-col gap-2">
        <button
          onClick={handleAccept}
          disabled={isSubmitting}
          className={primaryButtonStyle}
        >
          {t('marketingConsent.promptYes', 'Yes, keep me updated')}
        </button>
        <button
          onClick={handleDecline}
          disabled={isSubmitting}
          className={secondaryButtonStyle}
        >
          {t('marketingConsent.promptNo', 'No thanks')}
        </button>
      </div>
    </section>
  );
}
