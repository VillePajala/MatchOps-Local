/**
 * Tests for CloudAuthModal
 *
 * Tests the cloud authentication modal for re-authentication before cloud data deletion.
 * Part of PR #11: Reverse Migration & Cloud Account Management
 */

import React from 'react';
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import CloudAuthModal from '../CloudAuthModal';
import { dialogActionsStyle } from '@/styles/modalStyles';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { endTemporarySession, isTemporarySessionActive } from '@/auth/temporarySession';
import { __resetModalHardwareBackForTests } from '@/hooks/useModalHardwareBack';

// Mock SupabaseAuthService
const mockAuthInitialize = jest.fn();
const mockSignIn = jest.fn();
const mockSignOut = jest.fn();
jest.mock('@/auth/SupabaseAuthService', () => ({
  SupabaseAuthService: jest.fn().mockImplementation(() => ({
    initialize: mockAuthInitialize,
    signIn: mockSignIn,
    signOut: mockSignOut,
  })),
}));

// Mock SupabaseDataStore
const mockClearAllUserData = jest.fn();
const mockInitialize = jest.fn();
const mockGetBackendName = jest.fn(() => 'supabase');
const mockClose = jest.fn();

jest.mock('@/datastore/SupabaseDataStore', () => ({
  SupabaseDataStore: jest.fn().mockImplementation(() => ({
    initialize: mockInitialize,
    clearAllUserData: mockClearAllUserData,
    getBackendName: mockGetBackendName,
    close: mockClose,
  })),
}));

// Mock backendConfig
jest.mock('@/config/backendConfig', () => ({
  clearCloudAccountInfo: jest.fn(),
}));

import { clearCloudAccountInfo } from '@/config/backendConfig';
const mockClearCloudAccountInfo = clearCloudAccountInfo as jest.Mock;

// Mock i18next
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback: string) => fallback || key,
  }),
}));

// Mock useFocusTrap
jest.mock('@/hooks/useFocusTrap', () => ({
  useFocusTrap: jest.fn(),
}));

// Mock logger
jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: {
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    debug: jest.fn(),
  },
}));

describe('CloudAuthModal', () => {
  let queryClient: QueryClient;
  const mockOnComplete = jest.fn();
  const mockOnCancel = jest.fn();
  const testEmail = 'test@example.com';

  // User event instance for simulating real user interactions
  // This properly handles uncontrolled inputs (using ref instead of state)
  const user = userEvent.setup();

  // Store original console.error to restore after tests
  const originalConsoleError = console.error;

  beforeAll(() => {
    // Suppress controlled/uncontrolled input warnings that appear during tests.
    // This is a false positive caused by how userEvent interacts with uncontrolled inputs.
    // The component works correctly in the browser - the password input uses useRef
    // for security (to keep password out of React DevTools/state snapshots).
    console.error = (...args: unknown[]) => {
      const message = args[0];
      if (
        typeof message === 'string' &&
        (message.includes('A component is changing an uncontrolled input to be controlled') ||
         message.includes('A component is changing a controlled input to be uncontrolled'))
      ) {
        return; // Suppress these specific warnings
      }
      originalConsoleError.apply(console, args);
    };
  });

  afterAll(() => {
    console.error = originalConsoleError;
  });

  const renderModal = (props = {}) => {
    return render(
      <QueryClientProvider client={queryClient}>
        <CloudAuthModal
          email={testEmail}
          onComplete={mockOnComplete}
          onCancel={mockOnCancel}
          {...props}
        />
      </QueryClientProvider>
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    mockAuthInitialize.mockResolvedValue(undefined);
    mockSignIn.mockResolvedValue({});
    mockSignOut.mockResolvedValue(undefined);
    mockInitialize.mockResolvedValue(undefined);
    mockClearAllUserData.mockResolvedValue(undefined);
    mockGetBackendName.mockReturnValue('supabase');
    mockClose.mockResolvedValue(undefined);
  });

  afterEach(() => {
    queryClient.clear();
  });

  // ==========================================================================
  // AUTH STEP TESTS
  // ==========================================================================

  describe('auth step', () => {
    it('should render sign in form with email pre-filled', () => {
      renderModal();

      expect(screen.getByRole('heading', { name: 'Sign In' })).toBeInTheDocument();
      expect(screen.getByDisplayValue(testEmail)).toBeInTheDocument();
      expect(screen.getByPlaceholderText('Enter your password')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Sign In' })).toBeInTheDocument();
    });

    it('should show email as read-only', () => {
      renderModal();

      const emailInput = screen.getByDisplayValue(testEmail);
      expect(emailInput).toHaveAttribute('readOnly');
    });

    it('should call cancel when cancel button clicked', () => {
      renderModal();

      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(mockOnCancel).toHaveBeenCalled();
    });

    it('should call cancel when close button clicked', () => {
      renderModal();

      // Find close button by aria-label
      const closeButton = screen.getByLabelText('Close');
      fireEvent.click(closeButton);

      expect(mockOnCancel).toHaveBeenCalled();
    });

    it('should disable sign in button when password is empty', () => {
      renderModal();

      const signInButton = screen.getByRole('button', { name: 'Sign In' });
      expect(signInButton).toBeDisabled();
    });

    it('should call signIn and proceed to confirm step on success', async () => {
      renderModal();

      const passwordInput = screen.getByPlaceholderText('Enter your password');
      await user.type(passwordInput, 'testpassword');

      await user.click(screen.getByRole('button', { name: 'Sign In' }));

      await waitFor(() => {
        expect(mockSignIn).toHaveBeenCalledWith(testEmail, 'testpassword');
      });

      await waitFor(() => {
        // Use the h2 header which has the id
        expect(screen.getByRole('heading', { level: 2, name: 'Confirm Deletion' })).toBeInTheDocument();
      });
    });

    it('should show error message on sign in failure', async () => {
      // Use error message that matches sanitization pattern for auth errors
      mockSignIn.mockRejectedValue(new Error('Invalid login credentials'));

      renderModal();

      const passwordInput = screen.getByPlaceholderText('Enter your password');
      await user.type(passwordInput, 'wrongpassword');

      await user.click(screen.getByRole('button', { name: 'Sign In' }));

      await waitFor(() => {
        // Component sanitizes error to user-friendly message
        expect(screen.getByText('Invalid email or password.')).toBeInTheDocument();
      });
    });

    it('should show loading state during sign in', async () => {
      mockSignIn.mockImplementation(() => new Promise(() => {})); // Never resolves

      renderModal();

      const passwordInput = screen.getByPlaceholderText('Enter your password');
      await user.type(passwordInput, 'testpassword');

      await user.click(screen.getByRole('button', { name: 'Sign In' }));

      await waitFor(() => {
        expect(screen.getByText('Signing in...')).toBeInTheDocument();
      });
    });

    it('should submit on Enter key press', async () => {
      renderModal();

      const passwordInput = screen.getByPlaceholderText('Enter your password');
      await user.type(passwordInput, 'testpassword{Enter}');

      await waitFor(() => {
        expect(mockSignIn).toHaveBeenCalled();
      });
    });
  });

  // ==========================================================================
  // CONFIRM STEP TESTS
  // ==========================================================================

  describe('confirm step', () => {
    const goToConfirmStep = async () => {
      renderModal();

      const passwordInput = screen.getByPlaceholderText('Enter your password');
      await user.type(passwordInput, 'testpassword');

      await user.click(screen.getByRole('button', { name: 'Sign In' }));

      await waitFor(() => {
        // Use the h2 header which has the id
        expect(screen.getByRole('heading', { level: 2, name: 'Confirm Deletion' })).toBeInTheDocument();
      });
    };

    it('should show warning about data deletion', async () => {
      await goToConfirmStep();

      expect(screen.getByText(/This will permanently delete ALL your data/)).toBeInTheDocument();
      expect(screen.getByText(/This action cannot be undone/)).toBeInTheDocument();
    });

    it('should show confirmation input', async () => {
      await goToConfirmStep();

      expect(screen.getByPlaceholderText('DELETE')).toBeInTheDocument();
      expect(screen.getByText('Type DELETE to confirm:')).toBeInTheDocument();
    });

    it('should disable delete button when confirmation text is wrong', async () => {
      await goToConfirmStep();

      const deleteButton = screen.getByRole('button', { name: /Delete All Cloud Data/i });
      expect(deleteButton).toBeDisabled();

      const confirmInput = screen.getByPlaceholderText('DELETE');
      await user.type(confirmInput, 'WRONG');
      expect(deleteButton).toBeDisabled();
    });

    it('puts back before delete on the shared dialog row', async () => {
      await goToConfirmStep();

      const [back, remove] = screen.getAllByRole('button').slice(-2);
      expect(back).toHaveTextContent('Back');
      expect(remove).toHaveTextContent('Delete All Cloud Data');
      expect(back.parentElement?.className).toBe(dialogActionsStyle);
    });

    it('should enable delete button when DELETE is typed (case insensitive)', async () => {
      await goToConfirmStep();

      const confirmInput = screen.getByPlaceholderText('DELETE');
      await user.type(confirmInput, 'delete');

      const deleteButton = screen.getByRole('button', { name: /Delete All Cloud Data/i });
      expect(deleteButton).not.toBeDisabled();
    });

    /**
     * Review 3.12b: cancelling after signing in signs out through the auth service,
     * which also removes the stored session (works offline); a bare supabase-js
     * signOut left it stored.
     * @critical
     */
    it('cancelling after sign-in signs out through the auth service', async () => {
      await goToConfirmStep();
      mockSignOut.mockClear();

      await user.click(screen.getByLabelText('Close'));

      await waitFor(() => expect(mockOnCancel).toHaveBeenCalled());
      expect(mockSignOut).toHaveBeenCalledTimes(1);
    });

    it('cancelling after going Back from the confirm step still ends the session', async () => {
      await goToConfirmStep();
      mockSignOut.mockClear();
      await user.click(screen.getByRole('button', { name: 'Back' }));
      await waitFor(() => expect(screen.getByRole('heading', { name: 'Sign In' })).toBeInTheDocument());

      await user.click(screen.getByLabelText('Close'));

      await waitFor(() => expect(mockOnCancel).toHaveBeenCalled());
      expect(mockSignOut).toHaveBeenCalledTimes(1);
    });

    it('closes even when ending the session fails', async () => {
      await goToConfirmStep();
      mockSignOut.mockRejectedValueOnce(new Error('Sign out could not be completed on this device.'));

      await user.click(screen.getByLabelText('Close'));

      await waitFor(() => expect(mockOnCancel).toHaveBeenCalled());
    });

    it('cancelling without having signed in does not sign out', async () => {
      renderModal();
      await user.click(screen.getByLabelText('Close'));
      await waitFor(() => expect(mockOnCancel).toHaveBeenCalled());
      expect(mockSignOut).not.toHaveBeenCalled();
    });

    it('should go back to auth step when back button clicked', async () => {
      await goToConfirmStep();

      await user.click(screen.getByRole('button', { name: 'Back' }));

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Sign In' })).toBeInTheDocument();
      });
    });
  });

  // ==========================================================================
  // DELETE FLOW TESTS
  // ==========================================================================

  describe('delete flow', () => {
    const triggerDelete = async () => {
      renderModal();

      // Auth step - password input uses useRef for security
      const passwordInput = screen.getByPlaceholderText('Enter your password');
      await user.type(passwordInput, 'testpassword');

      await user.click(screen.getByRole('button', { name: 'Sign In' }));

      await waitFor(() => {
        // Use the h2 header which has the id
        expect(screen.getByRole('heading', { level: 2, name: 'Confirm Deletion' })).toBeInTheDocument();
      });

      // Confirm step - type DELETE to confirm
      const confirmInput = screen.getByPlaceholderText('DELETE');
      await user.type(confirmInput, 'DELETE');

      await user.click(screen.getByRole('button', { name: /Delete All Cloud Data/i }));
    };

    it('should show deleting state', async () => {
      mockClearAllUserData.mockImplementation(() => new Promise(() => {})); // Never resolves

      await triggerDelete();

      await waitFor(() => {
        expect(screen.getByText('Deleting your cloud data...')).toBeInTheDocument();
      });
    });

    it('should call clearAllUserData on SupabaseDataStore', async () => {
      await triggerDelete();

      await waitFor(() => {
        expect(mockInitialize).toHaveBeenCalled();
        expect(mockClearAllUserData).toHaveBeenCalled();
      });
    });

    it('should clear cloud account info on success', async () => {
      await triggerDelete();

      await waitFor(() => {
        expect(mockClearCloudAccountInfo).toHaveBeenCalled();
      });
    });

    it('should sign out after deletion for security', async () => {
      await triggerDelete();

      await waitFor(() => {
        // The signed-in service instance is reused for sign-out (review 3.12b):
        // initialized once, for signIn.
        expect(mockAuthInitialize).toHaveBeenCalledTimes(1);
        expect(mockSignOut).toHaveBeenCalledTimes(1);
      });
    });

    it('should still show success even if signOut fails', async () => {
      mockSignOut.mockRejectedValue(new Error('Network error'));

      await triggerDelete();

      // Should still show success - signOut is non-critical cleanup
      await waitFor(() => {
        expect(screen.getByText('Cloud Data Deleted')).toBeInTheDocument();
      });
    });

    it('should show success step after deletion', async () => {
      await triggerDelete();

      await waitFor(() => {
        expect(screen.getByText('Cloud Data Deleted')).toBeInTheDocument();
        expect(screen.getByText(/All your data has been permanently removed/)).toBeInTheDocument();
      });
    });

    it('should call onComplete when done button clicked on success', async () => {
      await triggerDelete();

      await waitFor(() => {
        expect(screen.getByText('Cloud Data Deleted')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: 'Done' }));

      expect(mockOnComplete).toHaveBeenCalled();
    });

    it('should show error step on deletion failure', async () => {
      mockClearAllUserData.mockRejectedValue(new Error('Network error'));

      await triggerDelete();

      await waitFor(() => {
        expect(screen.getByText('Deletion Failed')).toBeInTheDocument();
        // Component sanitizes error messages for security
        expect(screen.getByText('Network error. Please check your connection and try again.')).toBeInTheDocument();
      });
    });

    it('should allow retry from error step', async () => {
      mockClearAllUserData.mockRejectedValueOnce(new Error('Network error'));

      await triggerDelete();

      await waitFor(() => {
        expect(screen.getByText('Deletion Failed')).toBeInTheDocument();
      });

      // Reset mock for retry
      mockClearAllUserData.mockResolvedValue(undefined);
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

      await waitFor(() => {
        // Use the h2 header which has the id
        expect(screen.getByRole('heading', { level: 2, name: 'Confirm Deletion' })).toBeInTheDocument();
      });
    });

    it('should verify backend is supabase before deletion', async () => {
      mockGetBackendName.mockReturnValue('local');

      await triggerDelete();

      await waitFor(() => {
        expect(screen.getByText('Deletion Failed')).toBeInTheDocument();
        // Component sanitizes error messages for security - raw backend error not exposed
        expect(screen.getByText('An error occurred. Please try again.')).toBeInTheDocument();
      });
    });
  });

  // ==========================================================================
  // THE TEMPORARY SESSION, AND WAYS OUT OF THE DIALOG
  // ==========================================================================

  describe('temporary session and closing', () => {
    const signInHere = async () => {
      await user.type(screen.getByPlaceholderText('Enter your password'), 'testpassword');
      await user.click(screen.getByRole('button', { name: 'Sign In' }));
    };
    const toConfirm = async () => {
      const view = renderModal();
      await signInHere();
      await screen.findByPlaceholderText('DELETE');
      return view;
    };
    const confirmDelete = async () => {
      await user.type(screen.getByPlaceholderText('DELETE'), 'DELETE');
      await user.click(screen.getByRole('button', { name: /Delete All Cloud Data/i }));
    };
    const hardwareBack = () => act(async () => { window.dispatchEvent(new PopStateEvent('popstate')); });

    afterEach(() => {
      cleanup();
      endTemporarySession();
      __resetModalHardwareBackForTests();
    });

    /** @critical AuthProvider must know before the sign-in event arrives */
    it('marks the session temporary from the sign-in until its sign-out', async () => {
      mockSignIn.mockImplementation(async () => { expect(isTemporarySessionActive()).toBe(true); return {}; });
      mockSignOut.mockImplementation(async () => { expect(isTemporarySessionActive()).toBe(true); });
      await toConfirm();
      expect(isTemporarySessionActive()).toBe(true);
      await confirmDelete();
      await screen.findByText('Cloud Data Deleted');
      expect(mockSignOut).toHaveBeenCalledTimes(1);
      expect(isTemporarySessionActive()).toBe(false);
    });

    it('a failed sign-in leaves no mark', async () => {
      mockSignIn.mockRejectedValue(new Error('Invalid login credentials'));
      renderModal();
      await signInHere();
      await screen.findByText('Invalid email or password.');
      expect(isTemporarySessionActive()).toBe(false);
    });

    it('ends the session when the dialog goes away under it', async () => {
      const { unmount } = await toConfirm();
      unmount();
      await waitFor(() => expect(isTemporarySessionActive()).toBe(false));
      expect(mockSignOut).toHaveBeenCalledTimes(1);
    });

    it('ends the session when the dialog went away while signing in', async () => {
      let finish: (v: unknown) => void = () => {};
      mockSignIn.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
      const { unmount } = renderModal();
      await signInHere();
      await waitFor(() => expect(mockSignIn).toHaveBeenCalled());
      unmount();
      await act(async () => finish({}));
      await waitFor(() => expect(mockSignOut).toHaveBeenCalledTimes(1));
      expect(isTemporarySessionActive()).toBe(false);
    });

    it('closing the finished dialog with X is "Done", so the settings are refreshed', async () => {
      await toConfirm();
      await confirmDelete();
      await screen.findByText('Cloud Data Deleted');
      await user.click(screen.getByLabelText('Close'));
      expect(mockOnComplete).toHaveBeenCalledTimes(1);
      expect(mockOnCancel).not.toHaveBeenCalled();
    });

    it("the phone's back cancels the dialog, but never while the data is being deleted", async () => {
      let finish: () => void = () => {};
      mockClearAllUserData.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
      await toConfirm();
      await confirmDelete();
      await screen.findByText('Deleting your cloud data...');
      await hardwareBack();
      expect(mockOnCancel).not.toHaveBeenCalled();
      expect(screen.getByText('Deleting your cloud data...')).toBeInTheDocument();
      await act(async () => finish());
      await screen.findByText('Cloud Data Deleted');
    });

    it("the phone's back on the first step cancels", async () => {
      renderModal();
      await hardwareBack();
      await waitFor(() => expect(mockOnCancel).toHaveBeenCalledTimes(1));
    });
  });

  // ==========================================================================
  // ACCESSIBILITY TESTS
  // ==========================================================================

  describe('accessibility', () => {
    it('should have proper ARIA attributes', () => {
      renderModal();

      const dialog = screen.getByRole('dialog');
      expect(dialog).toHaveAttribute('aria-modal', 'true');
      expect(dialog).toHaveAttribute('aria-labelledby', 'cloud-auth-modal-title');
    });

    it('should have visible labels for inputs', () => {
      renderModal();

      // Labels are visible text, not aria-labelledby
      expect(screen.getByText('Email')).toBeInTheDocument();
      expect(screen.getByText('Password')).toBeInTheDocument();
    });
  });

  // ==========================================================================
  // EDGE CASES
  // ==========================================================================

  describe('edge cases', () => {
    it('should handle rapid button clicks without double submission', async () => {
      // Make signIn pending so we can verify deduplication without timeouts
      let resolveSignIn: () => void;
      const signInPromise = new Promise<void>((resolve) => {
        resolveSignIn = resolve;
      });
      mockSignIn.mockReturnValue(signInPromise);

      renderModal();

      const passwordInput = screen.getByPlaceholderText('Enter your password');
      await user.type(passwordInput, 'testpassword');

      const signInButton = screen.getByRole('button', { name: 'Sign In' });

      // First click starts the submission
      await user.click(signInButton);

      // Button should be disabled now, additional clicks won't work
      expect(signInButton).toBeDisabled();

      // Complete the sign-in to avoid pending promises
      await act(async () => {
        resolveSignIn!();
      });

      // Wait for the mock to complete
      await waitFor(() => {
        expect(mockSignIn).toHaveBeenCalledTimes(1);
      });
    });

    it('should handle Enter key during submission without duplicate calls', async () => {
      let resolveSignIn: () => void;
      const signInPromise = new Promise<void>((resolve) => {
        resolveSignIn = resolve;
      });
      mockSignIn.mockReturnValue(signInPromise);

      renderModal();

      const passwordInput = screen.getByPlaceholderText('Enter your password');
      // Type password and press Enter in one action
      await user.type(passwordInput, 'testpassword{Enter}');

      // isAuthenticating should be true now, preventing another submission
      await waitFor(() => {
        expect(mockSignIn).toHaveBeenCalledTimes(1);
      });

      await act(async () => {
        resolveSignIn!();
      });
    });

    it('should close modal when Escape is pressed during auth step', async () => {
      renderModal();

      // Press Escape
      fireEvent.keyDown(document, { key: 'Escape' });

      expect(mockOnCancel).toHaveBeenCalled();
    });

    it('should NOT close modal when Escape is pressed during authentication', async () => {
      let resolveSignIn: () => void;
      const signInPromise = new Promise<void>((resolve) => {
        resolveSignIn = resolve;
      });
      mockSignIn.mockReturnValue(signInPromise);

      renderModal();

      const passwordInput = screen.getByPlaceholderText('Enter your password');
      await user.type(passwordInput, 'testpassword');

      // Start authentication
      await user.click(screen.getByRole('button', { name: 'Sign In' }));

      // Wait for "Signing in..." to appear (confirms isAuthenticating is true)
      await waitFor(() => {
        expect(screen.getByText('Signing in...')).toBeInTheDocument();
      });

      // Try to close with Escape - should be blocked
      fireEvent.keyDown(document, { key: 'Escape' });

      // onCancel should NOT have been called
      expect(mockOnCancel).not.toHaveBeenCalled();

      await act(async () => {
        resolveSignIn!();
      });
    });

    it('should NOT close modal when Escape is pressed during deleting step', async () => {
      let resolveDelete: () => void;
      const deletePromise = new Promise<void>((resolve) => {
        resolveDelete = resolve;
      });
      mockClearAllUserData.mockReturnValue(deletePromise);

      renderModal();

      // Go through auth -> confirm -> start delete
      const passwordInput = screen.getByPlaceholderText('Enter your password');
      await user.type(passwordInput, 'testpassword');
      await user.click(screen.getByRole('button', { name: 'Sign In' }));

      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 2, name: 'Confirm Deletion' })).toBeInTheDocument();
      });

      const confirmInput = screen.getByPlaceholderText('DELETE');
      await user.type(confirmInput, 'DELETE');
      await user.click(screen.getByRole('button', { name: /Delete All Cloud Data/i }));

      // Wait for deleting step
      await waitFor(() => {
        expect(screen.getByText('Deleting your cloud data...')).toBeInTheDocument();
      });

      // Try to close with Escape - should be blocked
      fireEvent.keyDown(document, { key: 'Escape' });

      // onCancel should NOT have been called
      expect(mockOnCancel).not.toHaveBeenCalled();

      await act(async () => {
        resolveDelete!();
      });
    });
  });
});
