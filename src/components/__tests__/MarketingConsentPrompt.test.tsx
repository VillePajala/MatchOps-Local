/**
 * The marketing-consent question as an inline card at the bottom of Home
 * (critical batch "no dialogs"). Covers when it shows (cloud only, qualified
 * before this visit, never on a match day, one prompt per visit) and the
 * unchanged answer handling (accept, decline, close, failed save).
 *
 * @integration - AuthProvider interaction, Home-visit store
 */

import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import MarketingConsentPrompt, { type MarketingConsentPromptProps } from '../MarketingConsentPrompt';
import { useAuth } from '@/contexts/AuthProvider';
import {
  claimHomePrompt,
  markOnboardingJustFinished,
  setHomeShowing,
  setSetupWizardActive,
} from '@/components/setupWizardActive';

jest.mock('@/contexts/AuthProvider', () => ({
  useAuth: jest.fn(),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
  }),
}));

jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: {
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    debug: jest.fn(),
  },
}));

const mockUseAuth = useAuth as jest.MockedFunction<typeof useAuth>;

/** Leaving Home and coming back: a new visit. */
const newHomeVisit = () => {
  act(() => setHomeShowing(false));
  act(() => setHomeShowing(true));
};

describe('MarketingConsentPrompt (inline card on Home)', () => {
  const mockSetMarketingConsent = jest.fn().mockResolvedValue({});
  const mockDismissMarketingPrompt = jest.fn();

  const defaultMockAuth = {
    user: null,
    session: null,
    isAuthenticated: true,
    isLoading: false,
    mode: 'cloud' as const,
    needsReConsent: false,
    initTimedOut: false,
    isSigningOut: false,
    isAuthGracePeriod: false,
    signIn: jest.fn(),
    signUp: jest.fn(),
    signOut: jest.fn(),
    resetPassword: jest.fn(),
    recordConsent: jest.fn(),
    acceptReConsent: jest.fn(),
    deleteAccount: jest.fn(),
    retryAuthInit: jest.fn(),
    marketingConsent: null,
    showMarketingPrompt: false,
    setMarketingConsent: mockSetMarketingConsent,
    dismissMarketingPrompt: mockDismissMarketingPrompt,
    verifySignUpOtp: jest.fn(),
    resendSignUpConfirmation: jest.fn(),
    verifyPasswordResetOtp: jest.fn(),
    updatePassword: jest.fn(),
  };

  const qualified: MarketingConsentPromptProps = { finishedGames: 1, hasPlan: false, matchDay: false };
  const renderCard = (props: Partial<MarketingConsentPromptProps> = {}) =>
    render(<MarketingConsentPrompt {...qualified} {...props} />);

  beforeEach(() => {
    jest.clearAllMocks();
    act(() => {
      setSetupWizardActive(false);
      setHomeShowing(true);
    });
    mockUseAuth.mockReturnValue({ ...defaultMockAuth, showMarketingPrompt: true });
  });

  afterEach(() => {
    act(() => setHomeShowing(false));
  });

  it('shows at once as an inline card (no dialog, no delay) for a qualified cloud coach', () => {
    renderCard();
    expect(screen.getByTestId('marketing-consent-card')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('Stay in the loop?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Yes, keep me updated/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /No thanks/i })).toBeInTheDocument();
  });

  it('a saved plan qualifies as well as a finished match', () => {
    renderCard({ finishedGames: 0, hasPlan: true });
    expect(screen.getByTestId('marketing-consent-card')).toBeInTheDocument();
  });

  it.each<[string, Partial<MarketingConsentPromptProps>]>([
    ['before any finished match or saved plan', { finishedGames: 0, hasPlan: false }],
    ['while Home has not read the games yet', { finishedGames: null }],
    ['on a match day', { matchDay: true }],
  ])('not %s', (_label, props) => {
    const { container } = renderCard(props);
    expect(container.firstChild).toBeNull();
  });

  it('never in local mode', () => {
    mockUseAuth.mockReturnValue({ ...defaultMockAuth, mode: 'local', showMarketingPrompt: true });
    const { container } = renderCard();
    expect(container.firstChild).toBeNull();
  });

  it('not off Home, not over the setup wizard, not on the first visit after onboarding', () => {
    act(() => setHomeShowing(false));
    const { container, unmount } = renderCard();
    expect(container.firstChild).toBeNull();
    unmount();

    act(() => {
      setHomeShowing(true);
      setSetupWizardActive(true);
    });
    const wizard = renderCard();
    expect(wizard.container.firstChild).toBeNull();
    wizard.unmount();
    act(() => setSetupWizardActive(false));

    act(() => markOnboardingJustFinished());
    const onboarded = renderCard();
    expect(onboarded.container.firstChild).toBeNull();
  });

  /** @critical never on the same Home visit as the action that qualified it */
  it('waits for the next visit when the coach qualifies during this one', () => {
    const { rerender } = renderCard({ finishedGames: 0, hasPlan: false });
    expect(screen.queryByTestId('marketing-consent-card')).not.toBeInTheDocument();
    // A plan is saved from Home: still this visit.
    rerender(<MarketingConsentPrompt {...qualified} finishedGames={0} hasPlan />);
    expect(screen.queryByTestId('marketing-consent-card')).not.toBeInTheDocument();
    newHomeVisit();
    rerender(<MarketingConsentPrompt {...qualified} finishedGames={0} hasPlan />);
    expect(screen.getByTestId('marketing-consent-card')).toBeInTheDocument();
  });

  it('not on a visit the layout notice took; the card takes the visit when it shows', () => {
    act(() => {
      claimHomePrompt('layoutNotice');
    });
    const { container, unmount } = renderCard();
    expect(container.firstChild).toBeNull();
    unmount();
    newHomeVisit();
    renderCard();
    expect(screen.getByTestId('marketing-consent-card')).toBeInTheDocument();
    expect(claimHomePrompt('layoutNotice')).toBe(false);
  });

  it('calls setMarketingConsent(true) then dismissMarketingPrompt when Accept is clicked', async () => {
    mockSetMarketingConsent.mockResolvedValue({});
    mockUseAuth.mockReturnValue({
      ...defaultMockAuth,
      showMarketingPrompt: true,
      setMarketingConsent: mockSetMarketingConsent,
      dismissMarketingPrompt: mockDismissMarketingPrompt,
    });

    renderCard();

    const acceptButton = screen.getByRole('button', { name: /Yes, keep me updated/i });

    await act(async () => {
      fireEvent.click(acceptButton);
    });

    await waitFor(() => {
      expect(mockSetMarketingConsent).toHaveBeenCalledWith(true);
      expect(mockDismissMarketingPrompt).toHaveBeenCalled();
    });
  });

  it('calls setMarketingConsent(false) then dismissMarketingPrompt when Decline is clicked', async () => {
    mockSetMarketingConsent.mockResolvedValue({});
    mockUseAuth.mockReturnValue({
      ...defaultMockAuth,
      showMarketingPrompt: true,
      setMarketingConsent: mockSetMarketingConsent,
      dismissMarketingPrompt: mockDismissMarketingPrompt,
    });

    renderCard();

    const declineButton = screen.getByRole('button', { name: /No thanks/i });

    await act(async () => {
      fireEvent.click(declineButton);
    });

    await waitFor(() => {
      expect(mockSetMarketingConsent).toHaveBeenCalledWith(false);
      expect(mockDismissMarketingPrompt).toHaveBeenCalled();
    });
  });

  /**
   * Review 6.7: dismissing sets the per-user "seen" flag. On a failed save the prompt
   * used to vanish for good, so a coach who said yes was not opted in and thought
   * they were. It now stays, says so, and a retry that succeeds dismisses it.
   * @critical
   */
  it.each([
    ['an error result', () => mockSetMarketingConsent.mockResolvedValueOnce({ error: 'network' })],
    ['a thrown error', () => mockSetMarketingConsent.mockRejectedValueOnce(new Error('offline'))],
  ])('keeps the prompt and says so when saving fails (%s); a retry that works dismisses it', async (_label, failOnce) => {
    failOnce();
    mockSetMarketingConsent.mockResolvedValue({});
    mockUseAuth.mockReturnValue({
      ...defaultMockAuth,
      showMarketingPrompt: true,
      setMarketingConsent: mockSetMarketingConsent,
      dismissMarketingPrompt: mockDismissMarketingPrompt,
    });

    renderCard();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Yes, keep me updated/i }));
    });
    await waitFor(() => expect(screen.getByTestId('marketing-consent-error')).toBeInTheDocument());
    expect(mockDismissMarketingPrompt).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Yes, keep me updated/i })).not.toBeDisabled();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Yes, keep me updated/i }));
    });
    await waitFor(() => expect(mockDismissMarketingPrompt).toHaveBeenCalledTimes(1));
    expect(mockSetMarketingConsent).toHaveBeenCalledTimes(2);
  });

  it('calls dismissMarketingPrompt only (no consent recorded) when X button is clicked', async () => {
    mockUseAuth.mockReturnValue({
      ...defaultMockAuth,
      showMarketingPrompt: true,
      setMarketingConsent: mockSetMarketingConsent,
      dismissMarketingPrompt: mockDismissMarketingPrompt,
    });

    renderCard();

    const closeButton = screen.getByRole('button', { name: /Close/i });

    await act(async () => {
      fireEvent.click(closeButton);
    });

    expect(mockDismissMarketingPrompt).toHaveBeenCalled();
    expect(mockSetMarketingConsent).not.toHaveBeenCalled();
  });

  it('disables all buttons during submission', async () => {
    // Create a promise that we can control to keep isSubmitting true
    let resolveConsent: (value: { error?: string }) => void;
    const consentPromise = new Promise<{ error?: string }>((resolve) => {
      resolveConsent = resolve;
    });
    const controlledSetConsent = jest.fn().mockReturnValue(consentPromise);

    mockUseAuth.mockReturnValue({
      ...defaultMockAuth,
      showMarketingPrompt: true,
      setMarketingConsent: controlledSetConsent,
      dismissMarketingPrompt: mockDismissMarketingPrompt,
    });

    renderCard();

    const acceptButton = screen.getByRole('button', { name: /Yes, keep me updated/i });
    const declineButton = screen.getByRole('button', { name: /No thanks/i });
    const closeButton = screen.getByRole('button', { name: /Close/i });

    // Click accept to trigger submission
    await act(async () => {
      fireEvent.click(acceptButton);
    });

    // All buttons should be disabled while submission is in progress
    expect(acceptButton).toBeDisabled();
    expect(declineButton).toBeDisabled();
    expect(closeButton).toBeDisabled();

    // Resolve the promise to complete submission
    await act(async () => {
      resolveConsent!({});
    });
  });

  it('hides the card when showMarketingPrompt becomes false (answered)', () => {
    const { rerender } = renderCard();
    expect(screen.getByText('Stay in the loop?')).toBeInTheDocument();
    mockUseAuth.mockReturnValue({ ...defaultMockAuth, showMarketingPrompt: false });
    rerender(<MarketingConsentPrompt {...qualified} />);
    expect(screen.queryByText('Stay in the loop?')).not.toBeInTheDocument();
  });
});
