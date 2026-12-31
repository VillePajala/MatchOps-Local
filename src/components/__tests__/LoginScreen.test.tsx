/**
 * Tests for LoginScreen
 *
 * Tests the login screen UI component.
 * Part of PR #5: SupabaseAuthService + Auth UI
 */

import React from 'react';
import { render, screen, fireEvent, waitFor, act, cleanup, within } from '@testing-library/react';
import LoginScreen from '../LoginScreen';
import { __resetModalHardwareBackForTests } from '@/hooks/useModalHardwareBack';

// Mock auth context
const mockSignIn = jest.fn();
const mockSignUp = jest.fn();
const mockResetPassword = jest.fn();
const mockSignOut = jest.fn();
const mockVerifySignUpOtp = jest.fn();
const mockResendSignUpConfirmation = jest.fn();
const mockVerifyPasswordResetOtp = jest.fn();
const mockUpdatePassword = jest.fn();

jest.mock('@/contexts/AuthProvider', () => ({
  useAuth: () => ({
    signIn: mockSignIn,
    signUp: mockSignUp,
    resetPassword: mockResetPassword,
    signOut: mockSignOut,
    verifySignUpOtp: mockVerifySignUpOtp,
    resendSignUpConfirmation: mockResendSignUpConfirmation,
    verifyPasswordResetOtp: mockVerifyPasswordResetOtp,
    updatePassword: mockUpdatePassword,
  }),
}));

// Mock i18next
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: unknown) => (typeof fallback === 'string' ? fallback : key),
  }),
}));

// Mock i18n - both default export properties and named exports
// Behaves like i18n: changing the language updates it and notifies listeners
// (useAppLanguage subscribes to 'languageChanged').
jest.mock('@/i18n', () => {
  const listeners = new Set<() => void>();
  const i18n = {
    language: 'en',
    changeLanguage: jest.fn((lng: string) => {
      i18n.language = lng;
      listeners.forEach((listener) => listener());
      return Promise.resolve();
    }),
    on: (_event: string, listener: () => void) => { listeners.add(listener); },
    off: (_event: string, listener: () => void) => { listeners.delete(listener); },
    saveLanguagePreference: jest.fn(),
  };
  return i18n;
});

// Mock appSettings
jest.mock('@/utils/appSettings', () => ({
  updateAppSettings: jest.fn().mockResolvedValue(undefined),
}));

// Mock logger
jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

// Mock next/image
jest.mock('next/image', () => ({
  __esModule: true,
  default: (props: React.ImgHTMLAttributes<HTMLImageElement> & { src: string; alt: string }) => {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={props.src} alt={props.alt} />;
  },
}));

describe('LoginScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    sessionStorage.clear();
    __resetModalHardwareBackForTests();
    mockSignIn.mockResolvedValue({});
    mockSignUp.mockResolvedValue({ confirmationRequired: false });
    mockResetPassword.mockResolvedValue({});
  });

  // ==========================================================================
  // SIGN IN MODE
  // ==========================================================================

  describe('sign in mode', () => {
    it('should render sign in form by default', () => {
      render(<LoginScreen />);

      expect(screen.getByRole('heading', { name: 'Sign In' })).toBeInTheDocument();
      expect(screen.getByPlaceholderText('Email')).toBeInTheDocument();
      expect(screen.getByPlaceholderText('Password')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Sign In' })).toBeInTheDocument();
    });

    /**
     * Sentry triage 2026-12: a browser page translator wraps bare text nodes in
     * its own elements, and React then crashed swapping the submit button's label
     * for the spinner (removeChild NotFoundError during sign-up). The label must
     * sit in an element, never as a bare text node in the button.
     */
    it('keeps the submit button label out of bare text nodes', () => {
      render(<LoginScreen />);
      const submit = screen.getByRole('button', { name: 'Sign In' });
      const bareText = Array.from(submit.childNodes).filter(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
      );
      expect(bareText).toHaveLength(0);
    });

    /**
     * Onboarding v3 two-step sign-up: a new device first sees what the app is
     * for, then the form. The four points and headline are agreed copy.
     * @critical
     */
    it('opens on the welcome step when initialMode is signUp (new-device default)', () => {
      render(<LoginScreen initialMode="signUp" />);

      expect(screen.getByTestId('login-intro')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Plan, rotate, record.' })).toBeInTheDocument();
      for (const point of [
        'Your game plan always with you',
        'Match clock',
        'Log match events',
        'Statistics build up automatically',
      ]) {
        expect(screen.getByText(point)).toBeInTheDocument();
      }
      // No form yet.
      expect(screen.queryByPlaceholderText('Email')).not.toBeInTheDocument();
    });

    /**
     * Owner 2026-12-01: a NEW user where cloud is required (browser and Play)
     * gets sign-in / sign-up only - page.tsx passes no onUseLocalMode - and is
     * told why an account.
     * @critical
     */
    it('new user where cloud is required: only sign-in options, with the reason for an account', () => {
      render(<LoginScreen initialMode="signUp" />);

      expect(screen.getByTestId('login-intro-create')).toBeInTheDocument();
      expect(screen.getByTestId('login-intro-signin')).toBeInTheDocument();
      expect(screen.queryByText('Or continue without an account')).not.toBeInTheDocument();
      expect(screen.getByTestId('login-intro-why')).toHaveTextContent(
        'Your free account keeps your data safe and on all your devices.'
      );

      fireEvent.click(screen.getByTestId('login-intro-create'));
      expect(screen.queryByText('Or continue without an account')).not.toBeInTheDocument();
    });

    it('offers the way back to local mode only when given (cloud unavailable, or came from local)', () => {
      const onUseLocalMode = jest.fn();
      render(<LoginScreen initialMode="signUp" onUseLocalMode={onUseLocalMode} />);

      fireEvent.click(screen.getByText('Or continue without an account'));
      expect(onUseLocalMode).toHaveBeenCalledTimes(1);
    });

    it('"Create a free account" on the welcome step opens the sign-up form, with back to the welcome step', () => {
      render(<LoginScreen initialMode="signUp" />);

      fireEvent.click(screen.getByTestId('login-intro-create'));
      expect(screen.getByRole('heading', { name: 'Create a free account' })).toBeInTheDocument();
      expect(screen.getByTestId('auth-account-why')).toHaveTextContent(
        'With an account your data stays safe, even if you change phones.',
      );
      // Returning users still get a one-tap path back to sign in.
      expect(screen.getByText('Sign in')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      expect(screen.getByTestId('login-intro')).toBeInTheDocument();
    });

    it('"Sign in" on the welcome step opens the sign-in form', () => {
      render(<LoginScreen initialMode="signUp" />);

      fireEvent.click(screen.getByTestId('login-intro-signin'));
      expect(screen.getByRole('heading', { name: 'Sign In' })).toBeInTheDocument();
    });

    it('skips the welcome step when a sign-up is waiting for its code (reload on the code screen)', () => {
      sessionStorage.setItem('matchops.pendingSignUp', JSON.stringify({ email: 'a@b.fi', at: Date.now() }));
      render(<LoginScreen initialMode="signUp" />);

      expect(screen.queryByTestId('login-intro')).not.toBeInTheDocument();
    });

    it('never shows the welcome step when registration is not allowed', () => {
      render(<LoginScreen initialMode="signUp" allowRegistration={false} />);

      expect(screen.queryByTestId('login-intro')).not.toBeInTheDocument();
    });

    it('has no cloud-sync wording on the sign-up form', () => {
      render(<LoginScreen initialMode="signUp" />);
      fireEvent.click(screen.getByTestId('login-intro-create'));

      expect(screen.queryByText(/cloud sync/i)).not.toBeInTheDocument();
    });

    it('should call signIn with email and password', async () => {
      render(<LoginScreen />);

      fireEvent.change(screen.getByPlaceholderText('Email'), {
        target: { value: 'test@example.com' },
      });
      fireEvent.change(screen.getByPlaceholderText('Password'), {
        target: { value: 'password123' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));

      await waitFor(() => {
        expect(mockSignIn).toHaveBeenCalledWith('test@example.com', 'password123');
      });
    });

    it('should show error message on sign in failure', async () => {
      mockSignIn.mockResolvedValue({ error: 'Invalid credentials' });

      render(<LoginScreen />);

      fireEvent.change(screen.getByPlaceholderText('Email'), {
        target: { value: 'test@example.com' },
      });
      fireEvent.change(screen.getByPlaceholderText('Password'), {
        target: { value: 'wrongpassword' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));

      await waitFor(() => {
        expect(screen.getByText('Invalid credentials')).toBeInTheDocument();
      });
    });

    it('should show loading state during sign in', async () => {
      mockSignIn.mockImplementation(() => new Promise(() => {})); // Never resolves

      render(<LoginScreen />);

      fireEvent.change(screen.getByPlaceholderText('Email'), {
        target: { value: 'test@example.com' },
      });
      fireEvent.change(screen.getByPlaceholderText('Password'), {
        target: { value: 'password123' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));

      await waitFor(() => {
        expect(screen.getByText('Loading...')).toBeInTheDocument();
      });
    });
  });

  // ==========================================================================
  // SIGN UP MODE
  // ==========================================================================

  describe('sign up mode', () => {
    it('should switch to sign up mode', () => {
      render(<LoginScreen />);

      fireEvent.click(screen.getByText('Sign up'));

      expect(screen.getByRole('heading', { name: 'Create a free account' })).toBeInTheDocument();
    });

    /**
     * Onboarding v3 (D26): sign-up has ONE password field with show/hide - no
     * confirm field.
     * @critical
     */
    it('has one password field and no confirm field', () => {
      render(<LoginScreen />);
      fireEvent.click(screen.getByText('Sign up'));

      expect(screen.getAllByPlaceholderText(/password/i)).toHaveLength(1);
      expect(screen.queryByPlaceholderText('Confirm Password')).not.toBeInTheDocument();
    });

    /**
     * Legal review P7: error reports are on by default, so the sign-up form
     * says so under the acceptance checkbox, with the way to turn them off.
     * @critical
     */
    it('tells the coach about error reports under the acceptance checkbox', () => {
      render(<LoginScreen />);
      fireEvent.click(screen.getByText('Sign up'));

      const notice = screen.getByTestId('error-reports-notice');
      expect(notice).toHaveTextContent('Sentry, EU');
      expect(notice).toHaveTextContent('Settings → Data');
    });

    it('the eye shows and hides the password', () => {
      render(<LoginScreen />);
      fireEvent.click(screen.getByText('Sign up'));
      const field = screen.getByPlaceholderText('Password');
      expect(field).toHaveAttribute('type', 'password');

      fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
      expect(field).toHaveAttribute('type', 'text');

      fireEvent.click(screen.getByRole('button', { name: 'Hide password' }));
      expect(field).toHaveAttribute('type', 'password');
    });

    it('should call signUp with email and password when terms accepted', async () => {
      render(<LoginScreen />);
      fireEvent.click(screen.getByText('Sign up'));

      fireEvent.change(screen.getByPlaceholderText('Email'), {
        target: { value: 'new@example.com' },
      });
      fireEvent.change(screen.getByPlaceholderText('Password'), {
        target: { value: 'Password123!@#' },
      });
      // Accept terms and privacy policy
      fireEvent.click(screen.getByRole('checkbox'));
      fireEvent.click(screen.getByRole('button', { name: 'Create a free account' }));

      await waitFor(() => {
        expect(mockSignUp).toHaveBeenCalledWith('new@example.com', 'Password123!@#');
      });
    });

    it('should show error when terms not accepted', async () => {
      render(<LoginScreen />);
      fireEvent.click(screen.getByText('Sign up'));

      fireEvent.change(screen.getByPlaceholderText('Email'), {
        target: { value: 'new@example.com' },
      });
      fireEvent.change(screen.getByPlaceholderText('Password'), {
        target: { value: 'Password123!@#' },
      });
      // Don't accept terms
      fireEvent.click(screen.getByRole('button', { name: 'Create a free account' }));

      await waitFor(() => {
        expect(screen.getByText('You must accept the Terms of Service and Privacy Policy')).toBeInTheDocument();
      });

      // Should not call signUp
      expect(mockSignUp).not.toHaveBeenCalled();
    });

    it('should show OTP verification screen when email verification required', async () => {
      mockSignUp.mockResolvedValue({ confirmationRequired: true });

      render(<LoginScreen />);
      fireEvent.click(screen.getByText('Sign up'));

      fireEvent.change(screen.getByPlaceholderText('Email'), {
        target: { value: 'new@example.com' },
      });
      fireEvent.change(screen.getByPlaceholderText('Password'), {
        target: { value: 'Password123!@#' },
      });
      // Accept terms
      fireEvent.click(screen.getByRole('checkbox'));
      fireEvent.click(screen.getByRole('button', { name: 'Create a free account' }));

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Enter Verification Code' })).toBeInTheDocument();
      });
    });
  });

  /**
   * Review 7.2: a new coach fetching the code from the mail app came back after a
   * reload to Create Account, and signing in only said "Invalid email or password"
   * - no screen accepted the code they went to get.
   * @critical
   */
  /**
   * r33 T9 (was r28 O1): the terms and the privacy policy open in a sheet over the sign-up form -
   * no navigation, so back returns to the form exactly as it was (the password too).
   * @critical
   */
  describe('the legal links in the sign-up form', () => {
    it('open a sheet over the form and back returns to the form as it was', () => {
      render(<LoginScreen />);
      fireEvent.click(screen.getByText('Sign up'));
      fireEvent.change(screen.getByPlaceholderText('Email'), { target: { value: 'coach@example.com' } });
      fireEvent.change(screen.getByPlaceholderText('Password'), { target: { value: 'Password123!@#' } });
      fireEvent.click(screen.getByRole('checkbox'));
      const terms = screen.getByRole('link', { name: 'Terms of Service' });
      // The address stays for a long press / copy; a tap opens the sheet.
      expect(terms).toHaveAttribute('href', '/terms');
      fireEvent.click(terms);
      // A link inside the consent label does not change the tick.
      expect(screen.getByRole('checkbox', { hidden: true })).toBeChecked();
      const sheet = screen.getByTestId('legal-sheet');
      expect(sheet).toHaveAttribute('data-doc', 'terms');
      fireEvent.click(within(sheet).getByTestId('terms-privacy-link'));
      expect(screen.getByTestId('legal-sheet')).toHaveAttribute('data-doc', 'privacy');
      fireEvent.click(screen.getByTestId('legal-sheet-back'));
      expect(screen.queryByTestId('legal-sheet')).not.toBeInTheDocument();
      expect(screen.getByPlaceholderText('Email')).toHaveValue('coach@example.com');
      expect(screen.getByPlaceholderText('Password')).toHaveValue('Password123!@#');
      expect(screen.getByRole('checkbox')).toBeChecked();
    });
  });

  describe('getting back to the sign-up code', () => {
    const signUpToCodeScreen = async () => {
      mockSignUp.mockResolvedValue({ confirmationRequired: true });
      render(<LoginScreen />);
      fireEvent.click(screen.getByText('Sign up'));
      fireEvent.change(screen.getByPlaceholderText('Email'), { target: { value: 'new@example.com' } });
      fireEvent.change(screen.getByPlaceholderText('Password'), { target: { value: 'Password123!@#' } });
      fireEvent.click(screen.getByRole('checkbox'));
      fireEvent.click(screen.getByRole('button', { name: 'Create a free account' }));
      await waitFor(() => expect(screen.getByRole('heading', { name: 'Enter Verification Code' })).toBeInTheDocument());
    };

    it('signing in to an unconfirmed account opens the code screen', async () => {
      mockSignIn.mockResolvedValue({ error: 'Invalid email or password.', emailNotConfirmed: true });
      render(<LoginScreen />);
      fireEvent.change(screen.getByPlaceholderText('Email'), { target: { value: 'new@example.com' } });
      fireEvent.change(screen.getByPlaceholderText('Password'), { target: { value: 'Password123!@#' } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));
      });
      await waitFor(() => expect(screen.getByRole('heading', { name: 'Enter Verification Code' })).toBeInTheDocument());
      expect(screen.queryByText('Invalid email or password.')).not.toBeInTheDocument();
    });

    it('remembers the sign-up for a reload', async () => {
      await signUpToCodeScreen();
      expect(JSON.parse(sessionStorage.getItem('matchops.pendingSignUp') ?? '{}').email).toBe('new@example.com');
    });

    it('holds the long-background reload while the code screen is up', async () => {
      const { hasUnsavedInput } = jest.requireActual('@/utils/unsavedInputSignal') as typeof import('@/utils/unsavedInputSignal');
      await signUpToCodeScreen();
      expect(hasUnsavedInput()).toBe(true);
      fireEvent.click(screen.getByText('Back to sign in'));
      await waitFor(() => expect(hasUnsavedInput()).toBe(false));
    });

    it('a successful sign-in forgets a remembered sign-up (no stale code screen after sign-out)', async () => {
      sessionStorage.setItem('matchops.pendingSignUp', JSON.stringify({ email: 'other@example.com', at: Date.now() }));
      render(<LoginScreen />);
      await waitFor(() => expect(screen.getByRole('heading', { name: 'Enter Verification Code' })).toBeInTheDocument());
      fireEvent.click(screen.getByText('Back to sign in'));
      // The address carries over to the sign-in field.
      expect(screen.getByPlaceholderText('Email')).toHaveValue('other@example.com');
      sessionStorage.setItem('matchops.pendingSignUp', JSON.stringify({ email: 'other@example.com', at: Date.now() }));
      fireEvent.change(screen.getByPlaceholderText('Password'), { target: { value: 'Password123!@#' } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));
      });
      await waitFor(() => expect(sessionStorage.getItem('matchops.pendingSignUp')).toBeNull());
    });

    it('ignores a malformed stored value', async () => {
      sessionStorage.setItem('matchops.pendingSignUp', '{not json');
      render(<LoginScreen />);
      await act(async () => {});
      expect(screen.queryByRole('heading', { name: 'Enter Verification Code' })).not.toBeInTheDocument();
    });

    it('the code screen comes back after a reload', async () => {
      await signUpToCodeScreen();
      cleanup(); // the page reloads
      render(<LoginScreen />);
      await waitFor(() => expect(screen.getByRole('heading', { name: 'Enter Verification Code' })).toBeInTheDocument());
    });

    it('not once the code has expired (an hour)', async () => {
      sessionStorage.setItem('matchops.pendingSignUp', JSON.stringify({ email: 'new@example.com', at: Date.now() - 61 * 60 * 1000 }));
      render(<LoginScreen />);
      await act(async () => {});
      expect(screen.queryByRole('heading', { name: 'Enter Verification Code' })).not.toBeInTheDocument();
      expect(sessionStorage.getItem('matchops.pendingSignUp')).toBeNull();
    });

    it('not after the coach left it with "Back to sign in"', async () => {
      await signUpToCodeScreen();
      fireEvent.click(screen.getByText('Back to sign in'));
      cleanup();
      render(<LoginScreen />);
      await act(async () => {});
      expect(screen.queryByRole('heading', { name: 'Enter Verification Code' })).not.toBeInTheDocument();
    });
  });

  // ==========================================================================
  // PASSWORD RESET MODE
  // ==========================================================================

  describe('password reset mode', () => {
    it('should switch to password reset mode', () => {
      render(<LoginScreen />);

      fireEvent.click(screen.getByText('Forgot password?'));

      expect(screen.getByRole('heading', { name: 'Reset Password' })).toBeInTheDocument();
      expect(screen.queryByPlaceholderText('Password')).not.toBeInTheDocument();
    });

    it('should call resetPassword with email', async () => {
      render(<LoginScreen />);
      fireEvent.click(screen.getByText('Forgot password?'));

      fireEvent.change(screen.getByPlaceholderText('Email'), {
        target: { value: 'forgot@example.com' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Send Reset Email' }));

      await waitFor(() => {
        expect(mockResetPassword).toHaveBeenCalledWith('forgot@example.com');
      });
    });

    it('should show reset OTP screen after sending reset email', async () => {
      render(<LoginScreen />);
      fireEvent.click(screen.getByText('Forgot password?'));

      fireEvent.change(screen.getByPlaceholderText('Email'), {
        target: { value: 'forgot@example.com' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Send Reset Email' }));

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Enter Reset Code' })).toBeInTheDocument();
      });
    });

    it('should navigate back to sign in', () => {
      render(<LoginScreen />);
      fireEvent.click(screen.getByText('Forgot password?'));

      fireEvent.click(screen.getByText('Back to sign in'));

      expect(screen.getByRole('heading', { name: 'Sign In' })).toBeInTheDocument();
    });
  });

  // ==========================================================================
  // MODE SWITCHING
  // ==========================================================================

  describe('mode switching', () => {
    it('should clear passwords when switching modes', () => {
      render(<LoginScreen />);

      // Enter password in sign in mode
      fireEvent.change(screen.getByPlaceholderText('Password'), {
        target: { value: 'secretpassword' },
      });

      // Switch to sign up
      fireEvent.click(screen.getByText('Sign up'));

      // Password should be cleared
      expect(screen.getByPlaceholderText('Password')).toHaveValue('');
    });

    it('should keep email when switching modes', () => {
      render(<LoginScreen />);

      // Enter email in sign in mode
      fireEvent.change(screen.getByPlaceholderText('Email'), {
        target: { value: 'keep@example.com' },
      });

      // Switch to sign up
      fireEvent.click(screen.getByText('Sign up'));

      // Email should be preserved
      expect(screen.getByPlaceholderText('Email')).toHaveValue('keep@example.com');
    });
  });

  // ==========================================================================
  // LANGUAGE SELECTOR
  // ==========================================================================

  describe('language selector', () => {
    it('should render language selector buttons', () => {
      render(<LoginScreen />);

      expect(screen.getByText('EN')).toBeInTheDocument();
      expect(screen.getByText('FI')).toBeInTheDocument();
    });

    it('should switch language when clicking language buttons', async () => {
      const i18n = jest.requireMock('@/i18n');

      render(<LoginScreen />);

      fireEvent.click(screen.getByText('FI'));
      expect(i18n.changeLanguage).toHaveBeenCalledWith('fi');
      // Remembered on the device, so the next launch keeps it (review 8.1).
      expect(i18n.saveLanguagePreference).toHaveBeenCalledWith('fi');

      fireEvent.click(screen.getByText('EN'));
      expect(i18n.changeLanguage).toHaveBeenCalledWith('en');
    });
  });

  // ==========================================================================
  // REGISTRATION RESTRICTION (Desktop)
  // ==========================================================================

  describe('allowRegistration prop', () => {
    it('should show sign up link when allowRegistration is true', () => {
      render(<LoginScreen allowRegistration={true} />);

      expect(screen.getByText('Sign up')).toBeInTheDocument();
    });

    it('should hide sign up link when allowRegistration is false', () => {
      render(<LoginScreen allowRegistration={false} />);

      expect(screen.queryByText('Sign up')).not.toBeInTheDocument();
    });

    it('should show Play Store link when allowRegistration is false', () => {
      render(<LoginScreen allowRegistration={false} />);

      expect(screen.getByText("Don't have an account? Subscribe via the Android app.")).toBeInTheDocument();
      expect(screen.getByText('Get on Google Play')).toBeInTheDocument();
    });

    it('should not switch to sign up mode when allowRegistration is false', () => {
      render(<LoginScreen allowRegistration={false} />);

      // Verify we're still in sign in mode (there's no sign up button to click)
      expect(screen.getByRole('heading', { name: 'Sign In' })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Create a free account' })).not.toBeInTheDocument();
    });

    it('should default to allowRegistration=true', () => {
      render(<LoginScreen />);

      // Without prop, sign up should be available
      expect(screen.getByText('Sign up')).toBeInTheDocument();
    });
  });
  // ==========================================================================
  // ANDROID HARDWARE BACK (C8)
  // ==========================================================================

  describe('hardware back on the form (C8)', () => {
    let pushSpy: jest.SpyInstance;
    let backSpy: jest.SpyInstance;

    beforeEach(() => {
      pushSpy = jest.spyOn(window.history, 'pushState').mockImplementation(() => {});
      backSpy = jest.spyOn(window.history, 'back').mockImplementation(() => {});
    });
    afterEach(() => {
      pushSpy.mockRestore();
      backSpy.mockRestore();
    });

    /** Dispatch a hardware back, then flush the hook's own deferred macrotask. */
    const hardwareBack = async () => {
      await act(async () => {
        window.dispatchEvent(new PopStateEvent('popstate'));
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      });
    };
    const flushDeferred = async () => {
      await act(async () => {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      });
    };

    /** @critical back on the sign-up form returns to the welcome step instead of closing the app */
    it('back on the sign-up form returns to the welcome step', async () => {
      render(<LoginScreen initialMode="signUp" />);
      // The welcome step is the first screen: no history entry of ours.
      expect(pushSpy).not.toHaveBeenCalled();

      fireEvent.click(screen.getByTestId('login-intro-create'));
      expect(pushSpy).toHaveBeenCalledTimes(1);

      await hardwareBack();
      expect(screen.getByTestId('login-intro')).toBeInTheDocument();
      // The back consumed our entry: nothing re-pushed, nothing to retire.
      expect(pushSpy).toHaveBeenCalledTimes(1);
      expect(backSpy).not.toHaveBeenCalled();
    });

    it('back on the sign-in form (opened from the welcome step) returns to the welcome step', async () => {
      render(<LoginScreen initialMode="signUp" />);
      fireEvent.click(screen.getByTestId('login-intro-signin'));
      expect(screen.getByRole('heading', { name: 'Sign In' })).toBeInTheDocument();

      await hardwareBack();
      expect(screen.getByTestId('login-intro')).toBeInTheDocument();
    });

    /** @critical the typed email survives going back and opening the form again */
    it('keeps the typed email when the form is opened again', async () => {
      render(<LoginScreen initialMode="signUp" />);
      fireEvent.click(screen.getByTestId('login-intro-create'));
      fireEvent.change(screen.getByPlaceholderText('Email'), { target: { value: 'coach@example.com' } });

      await hardwareBack();
      fireEvent.click(screen.getByTestId('login-intro-create'));
      expect(screen.getByPlaceholderText('Email')).toHaveValue('coach@example.com');

      // Also across the two forms.
      await hardwareBack();
      fireEvent.click(screen.getByTestId('login-intro-signin'));
      expect(screen.getByPlaceholderText('Email')).toHaveValue('coach@example.com');
    });

    it('the on-screen Back retires the entry, so the next hardware back is not swallowed', async () => {
      render(<LoginScreen initialMode="signUp" />);
      fireEvent.click(screen.getByTestId('login-intro-create'));
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      await flushDeferred();
      expect(screen.getByTestId('login-intro')).toBeInTheDocument();
      expect(backSpy).toHaveBeenCalledTimes(1);
    });

    /** @critical signing in (the screen goes away) leaves no stale entry for the next back to swallow */
    it('leaves no stale history entry when the screen goes away (signed in)', async () => {
      const { unmount } = render(<LoginScreen initialMode="signUp" />);
      fireEvent.click(screen.getByTestId('login-intro-signin'));
      expect(pushSpy).toHaveBeenCalledTimes(1);

      unmount();
      await flushDeferred();
      expect(backSpy).toHaveBeenCalledTimes(1);

      // The retire's own popstate is suppressed: it reopens nothing.
      await hardwareBack();
      expect(pushSpy).toHaveBeenCalledTimes(1);
    });

    it('a returning device (sign-in form, nowhere to go back to) pushes nothing: back closes the app as before', () => {
      render(<LoginScreen initialMode="signIn" />);
      expect(screen.getByRole('heading', { name: 'Sign In' })).toBeInTheDocument();
      expect(pushSpy).not.toHaveBeenCalled();
    });

    /** @critical owner 2026-12-31: it closed the app, or went past the sign-in form */
    it.each([
      ['a returning device', 'signIn' as const],
      ['the welcome step before the form', 'signUp' as const],
    ])('back on the forgot-password view returns to the sign-in form (%s)', async (_label, initialMode) => {
      render(<LoginScreen initialMode={initialMode} />);
      if (initialMode === 'signUp') fireEvent.click(screen.getByTestId('login-intro-signin'));
      const pushesBefore = pushSpy.mock.calls.length;
      fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
      expect(screen.getByRole('heading', { name: 'Reset Password' })).toBeInTheDocument();
      expect(pushSpy).toHaveBeenCalledTimes(pushesBefore + 1);

      await hardwareBack();
      expect(screen.getByRole('heading', { name: 'Sign In' })).toBeInTheDocument();
      expect(backSpy).not.toHaveBeenCalled();

      if (initialMode === 'signUp') {
        // The form's own back is intact underneath.
        await hardwareBack();
        expect(screen.getByTestId('login-intro')).toBeInTheDocument();
      }
    });

    it('back on the reset code step returns to the sign-in form too', async () => {
      mockResetPassword.mockResolvedValue({});
      render(<LoginScreen initialMode="signIn" />);
      fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
      fireEvent.change(screen.getByPlaceholderText('Email'), { target: { value: 'coach@example.com' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send Reset Email' }));
      await screen.findByRole('heading', { name: 'Enter Reset Code' });
      expect(pushSpy).toHaveBeenCalledTimes(1);

      await hardwareBack();
      expect(screen.getByRole('heading', { name: 'Sign In' })).toBeInTheDocument();
      expect(screen.getByPlaceholderText('Email')).toHaveValue('coach@example.com');
    });

    it('"Back to sign in" retires the forgot-password entry', async () => {
      render(<LoginScreen initialMode="signIn" />);
      fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
      fireEvent.click(screen.getByRole('button', { name: 'Back to sign in' }));
      await flushDeferred();
      expect(backSpy).toHaveBeenCalledTimes(1);
    });

    it('with a page-level way back (welcome screen), the hardware back runs it', async () => {
      const onBack = jest.fn();
      render(<LoginScreen initialMode="signIn" onBack={onBack} />);
      expect(pushSpy).toHaveBeenCalledTimes(1);

      await hardwareBack();
      expect(onBack).toHaveBeenCalledTimes(1);
    });
  });
});
