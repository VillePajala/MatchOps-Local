'use client';

import React, { useState, useRef, useCallback, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  HiOutlineXMark,
  HiOutlineLockClosed,
  HiOutlineExclamationTriangle,
  HiOutlineArrowPath,
  HiOutlineTrash,
  HiOutlineCheckCircle,
} from 'react-icons/hi2';
import {
  primaryButtonStyle,
  secondaryButtonStyle,
  dangerConfirmButtonStyle,
  DialogBackdrop,
  dialogTitleStyle,
  dialogActionsStyle,
  inputBaseStyle,
  labelStyle,
  linkStyle,
  warningBoxStyle,
  errorBoxStyle,
  successBoxStyle,
  modalCloseButtonStyle,
} from '@/styles/modalStyles';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { beginTemporarySession, endTemporarySession as clearTemporarySessionMark } from '@/auth/temporarySession';
import { clearCloudAccountInfo } from '@/config/backendConfig';
import logger from '@/utils/logger';

/**
 * Sanitize error messages to prevent information leakage.
 * Maps internal error details to user-friendly messages.
 */
function sanitizeErrorMessage(error: unknown, t: (key: string, fallback: string) => string): string {
  if (!(error instanceof Error)) {
    return t('cloudAuth.errors.unexpected', 'An unexpected error occurred. Please try again.');
  }

  const message = error.message.toLowerCase();

  // Network/connectivity errors
  if (message.includes('network') || message.includes('fetch') || message.includes('offline')) {
    return t('cloudAuth.errors.network', 'Network error. Please check your connection and try again.');
  }

  // Authentication errors (keep user-friendly auth errors)
  if (message.includes('invalid email or password') || message.includes('invalid login credentials')) {
    return t('cloudAuth.errors.invalidCredentials', 'Invalid email or password.');
  }
  if (message.includes('email not confirmed')) {
    return t('cloudAuth.errors.emailNotConfirmed', 'Please confirm your email address before signing in.');
  }

  // Rate limiting
  if (message.includes('too many requests') || message.includes('rate limit')) {
    return t('cloudAuth.errors.rateLimit', 'Too many attempts. Please wait a moment and try again.');
  }

  // Generic fallback - don't expose internal details
  return t('cloudAuth.errors.generic', 'An error occurred. Please try again.');
}

// Dynamic imports for Supabase services to avoid bundling in local mode
// These are only loaded when the modal is actually used for cloud operations
type SupabaseAuthServiceType = typeof import('@/auth/SupabaseAuthService').SupabaseAuthService;
type SupabaseDataStoreType = typeof import('@/datastore/SupabaseDataStore').SupabaseDataStore;

type ModalStep = 'auth' | 'confirm' | 'deleting' | 'success' | 'error';

export interface CloudAuthModalProps {
  /** The email address of the cloud account (pre-filled) */
  email: string;
  /** Called when deletion completes successfully */
  onComplete: () => void;
  /** Called when user cancels or closes the modal */
  onCancel: () => void;
}

/**
 * Cloud Authentication Modal for Re-Authentication
 *
 * Used when user wants to delete cloud data from local mode.
 * Since the session may have expired, we need to re-authenticate first.
 *
 * Steps:
 * 1. Auth - Enter password to re-authenticate
 * 2. Confirm - Type DELETE to confirm deletion
 * 3. Deleting - Progress while deleting
 * 4. Success - Deletion complete
 * 5. Error - Handle deletion failures with retry option
 *
 * @see docs/03-active-plans/pr11-reverse-migration-plan.md
 */
const CloudAuthModal: React.FC<CloudAuthModalProps> = ({
  email,
  onComplete,
  onCancel,
}) => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const modalRef = useRef<HTMLDivElement>(null);

  // SECURITY: Password input ref (uncontrolled) - prevents password from appearing in React DevTools/state snapshots
  const passwordInputRef = useRef<HTMLInputElement>(null);
  // The auth service this modal signed in with, while its temporary session lives
  // (review 3.12b). Cleanup keys off this, not the step: Back and a failed deletion
  // leave the confirm step with the session still stored.
  const signedInServiceRef = useRef<InstanceType<SupabaseAuthServiceType> | null>(null);

  /**
   * End the temporary session through the auth service: this device only (3.12),
   * and the stored session is removed directly, which is what works offline (3.11).
   * Best-effort and idempotent; reuses the signed-in instance (no second initialize).
   */
  const endTemporarySession = useCallback(async (context: string) => {
    const service = signedInServiceRef.current;
    signedInServiceRef.current = null;
    if (!service) return;
    try {
      await service.signOut();
    } catch (signOutErr) {
      logger.warn(`[CloudAuthModal] Sign out ${context} failed (non-critical):`, signOutErr);
      // The mark stays stored, so the next launch ends the session (AuthProvider).
      return;
    }
    clearTemporarySessionMark();
  }, []);

  // Modal state
  const [step, setStep] = useState<ModalStep>('auth');
  const [hasPassword, setHasPassword] = useState(false); // Track if password has value, not the value itself
  const [confirmText, setConfirmText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [resetEmailSent, setResetEmailSent] = useState(false);
  const [isSendingReset, setIsSendingReset] = useState(false);

  // SECURITY: Ref for synchronous deletion tracking to prevent race condition
  // React state updates are async, so rapid clicks could both pass the isDeleting check
  // before either setState takes effect. The ref provides instant synchronous protection.
  const deletionInProgressRef = useRef(false);

  // Focus trap
  useFocusTrap(modalRef, true);

  // The dialog can go away without its own buttons (Settings closes under it): the
  // temporary session must not outlive it. A sign-in or deletion still running ends
  // the session itself when it is done (unmountedRef).
  const unmountedRef = useRef(false);
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (!deletionInProgressRef.current) void endTemporarySession('on unmount');
    };
  }, [endTemporarySession]);

  // SECURITY: Clear password input when modal unmounts
  useEffect(() => {
    // Capture ref value at effect setup time for cleanup
    const passwordInput = passwordInputRef.current;
    return () => {
      // Clear password on unmount
      if (passwordInput) {
        passwordInput.value = '';
      }
    };
  }, []);

  /**
   * Handle cancel - clear sensitive data and session before closing
   */
  const handleCancel = useCallback(async () => {
    // SECURITY: Clear password input before closing
    if (passwordInputRef.current) {
      passwordInputRef.current.value = '';
    }
    setHasPassword(false);

    // If the user signed in but then cancelled (from any step), end the temporary
    // session - this modal creates it just for deletion.
    // Only awaited when there is one, so a plain cancel closes at once.
    if (signedInServiceRef.current) await endTemporarySession('on cancel');

    onCancel();
  }, [onCancel, endTemporarySession]);

  // Closing the finished dialog is the same as "Done": Settings must stop offering
  // the deletion of data that is already gone.
  const handleClose = useCallback(() => {
    if (step === 'success') onComplete();
    else void handleCancel();
  }, [step, onComplete, handleCancel]);

  // The phone's back button closes this dialog only, not Settings under it - and
  // not while it is busy.
  useModalHardwareBack(true, () => {
    if (step === 'deleting' || isAuthenticating) return true;
    handleClose();
  });

  // Handle Escape key to close modal (when not busy)
  useEffect(() => {
    const handleEscapeKey = (e: KeyboardEvent) => {
      // Don't allow closing during deleting or authenticating
      if (e.key === 'Escape' && step !== 'deleting' && !isAuthenticating) {
        handleClose();
      }
    };

    document.addEventListener('keydown', handleEscapeKey);
    return () => document.removeEventListener('keydown', handleEscapeKey);
  }, [step, isAuthenticating, handleClose]);

  /**
   * Handle sign in attempt
   */
  const handleSignIn = useCallback(async () => {
    const password = passwordInputRef.current?.value || '';
    if (!password.trim()) {
      setError(t('cloudAuth.errors.passwordRequired', 'Password is required'));
      return;
    }

    setIsAuthenticating(true);
    setError(null);

    try {
      // Dynamic import to avoid bundling Supabase in local mode
      // Use SupabaseAuthService directly since this modal is specifically for
      // re-authenticating against cloud (Supabase), even when in local mode.
      // Using getAuthService() would return LocalAuthService which throws NotSupportedError.
      let SupabaseAuthService: SupabaseAuthServiceType;
      try {
        const authModule = await import('@/auth/SupabaseAuthService');
        SupabaseAuthService = authModule.SupabaseAuthService as SupabaseAuthServiceType;
      } catch (importErr) {
        logger.error('[CloudAuthModal] Failed to load auth module:', importErr);
        throw new Error(t('cloudAuth.errors.moduleLoadFailed', 'Failed to load cloud services. Please check your connection and try again.'));
      }

      const authService = new SupabaseAuthService();
      await authService.initialize();
      // Before the sign-in: its auth event must not make this account the app's user.
      beginTemporarySession();
      try {
        await authService.signIn(email, password);
      } catch (signInErr) {
        clearTemporarySessionMark();
        throw signInErr;
      }
      signedInServiceRef.current = authService;
      if (unmountedRef.current) {
        await endTemporarySession('after a sign-in that finished too late');
        return;
      }

      // Authentication successful, proceed to confirm step
      setStep('confirm');
    } catch (err) {
      logger.error('[CloudAuthModal] Sign in failed:', err);
      // SECURITY: Clear password on failed attempt
      if (passwordInputRef.current) {
        passwordInputRef.current.value = '';
      }
      setHasPassword(false);
      // SECURITY: Sanitize error message to prevent information leakage
      setError(sanitizeErrorMessage(err, t));
    } finally {
      setIsAuthenticating(false);
    }
  }, [email, t, endTemporarySession]);

  /**
   * Handle forgot password - send reset email
   */
  const handleForgotPassword = useCallback(async () => {
    if (isSendingReset) return;

    setIsSendingReset(true);
    setError(null);

    try {
      // Dynamic import to avoid bundling Supabase in local mode
      let SupabaseAuthService: SupabaseAuthServiceType;
      try {
        const authModule = await import('@/auth/SupabaseAuthService');
        SupabaseAuthService = authModule.SupabaseAuthService as SupabaseAuthServiceType;
      } catch (importErr) {
        logger.error('[CloudAuthModal] Failed to load auth module for password reset:', importErr);
        throw new Error(t('cloudAuth.errors.moduleLoadFailed', 'Failed to load cloud services. Please check your connection and try again.'));
      }

      const authService = new SupabaseAuthService();
      await authService.initialize();
      await authService.resetPassword(email);

      // Show success message
      setResetEmailSent(true);
      logger.info('[CloudAuthModal] Password reset email sent');
    } catch (err) {
      logger.error('[CloudAuthModal] Password reset failed:', err);
      // SECURITY: Sanitize error message
      setError(sanitizeErrorMessage(err, t));
    } finally {
      setIsSendingReset(false);
    }
  }, [email, isSendingReset, t]);

  /**
   * Handle delete confirmation
   */
  const handleDelete = useCallback(async () => {
    // SECURITY: Use ref for synchronous race condition prevention
    // React state updates are async - rapid clicks could both pass the state check
    // before either setState takes effect. The ref provides instant protection.
    if (deletionInProgressRef.current) {
      return;
    }
    if (confirmText.toUpperCase() !== 'DELETE') {
      return;
    }

    // Set ref immediately (synchronous) before any async operations
    deletionInProgressRef.current = true;
    setIsDeleting(true);
    setStep('deleting');
    setError(null);

    // Use generic type for cloudStore since we're using dynamic imports
    let cloudStore: InstanceType<SupabaseDataStoreType> | null = null;
    try {
      // Dynamic import to avoid bundling Supabase in local mode
      // Create SupabaseDataStore directly since we're in local mode
      // but need to delete cloud data after re-authentication
      let SupabaseDataStore: SupabaseDataStoreType;
      try {
        const datastoreModule = await import('@/datastore/SupabaseDataStore');
        SupabaseDataStore = datastoreModule.SupabaseDataStore as SupabaseDataStoreType;
      } catch (importErr) {
        logger.error('[CloudAuthModal] Failed to load datastore module:', importErr);
        throw new Error(t('cloudAuth.errors.moduleLoadFailed', 'Failed to load cloud services. Please check your connection and try again.'));
      }

      cloudStore = new SupabaseDataStore();
      await cloudStore.initialize();

      // Verify we're connected to cloud backend
      const backendName = cloudStore.getBackendName();
      if (backendName !== 'supabase') {
        throw new Error(`Expected supabase backend but got ${backendName}`);
      }

      // Delete all cloud data
      await cloudStore.clearAllUserData();

      // SECURITY: Invalidate the Supabase session to prevent session hijacking
      // The session was created for deletion only - don't leave it active
      // This is non-critical cleanup - if it fails, deletion still succeeded
      // Non-critical: data is already deleted, the session will expire naturally.
      await endTemporarySession('after deletion');

      // Clear stored cloud account info AFTER signOut completes
      // This ensures proper ordering: delete data → invalidate session → clear local info
      clearCloudAccountInfo();

      // SECURITY: Clear sensitive data
      if (passwordInputRef.current) {
        passwordInputRef.current.value = '';
      }
      setHasPassword(false);

      // Invalidate React Query cache (non-critical - don't fail deletion for this)
      try {
        await queryClient.invalidateQueries();
      } catch (cacheErr) {
        logger.warn('[CloudAuthModal] Failed to invalidate query cache (non-critical):', cacheErr);
      }

      // Show success step
      setStep('success');
    } catch (err) {
      logger.error('[CloudAuthModal] Delete failed:', err);
      // SECURITY: Sanitize error message to prevent information leakage
      setError(sanitizeErrorMessage(err, t));
      setStep('error');
      if (unmountedRef.current) await endTemporarySession('after a failed deletion');
    } finally {
      if (cloudStore) {
        try {
          await cloudStore.close();
        } catch (closeErr) {
          logger.warn('[CloudAuthModal] Failed to close cloud store (non-critical):', closeErr);
        }
      }
      // Reset both the ref and state
      deletionInProgressRef.current = false;
      setIsDeleting(false);
    }
  }, [confirmText, queryClient, t, endTemporarySession]);

  /**
   * Handle key press for form submission
   */
  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (step === 'auth' && hasPassword && !isAuthenticating) {
        handleSignIn();
      } else if (step === 'confirm' && confirmText.toUpperCase() === 'DELETE' && !isDeleting) {
        handleDelete();
      }
    }
  }, [step, hasPassword, isAuthenticating, confirmText, isDeleting, handleSignIn, handleDelete]);

  /**
   * Render step content
   */
  const renderContent = () => {
    switch (step) {
      case 'auth':
        return (
          <>
            {/* Icon and description */}
            <div className="text-center mb-6">
              <HiOutlineLockClosed className="h-12 w-12 text-ink-2 mx-auto mb-3" />
              <p className="text-ink-2">
                {t('cloudAuth.description', 'Sign in to delete your cloud data.')}
              </p>
            </div>

            {/* Email (read-only) */}
            <div className="mb-4">
              <label className={labelStyle}>
                {t('cloudAuth.email', 'Email')}
              </label>
              <input
                type="email"
                value={email}
                readOnly
                className={`${inputBaseStyle} text-ink-3`}
              />
            </div>

            {/* Password - SECURITY: Using uncontrolled input to keep password out of React state/DevTools */}
            <div className="mb-4">
              <label className={labelStyle}>
                {t('cloudAuth.password', 'Password')}
              </label>
              <input
                ref={passwordInputRef}
                type="password"
                defaultValue=""
                onChange={(e) => setHasPassword(!!e.target.value.trim())}
                onKeyDown={handleKeyDown}
                placeholder={t('cloudAuth.passwordPlaceholder', 'Enter your password')}
                className={inputBaseStyle}
                autoComplete="current-password"
                autoFocus
              />
              {/* Forgot password link */}
              <div className="mt-2 text-right">
                <button
                  type="button"
                  onClick={handleForgotPassword}
                  disabled={isSendingReset || isAuthenticating}
                  className={`${linkStyle} inline-flex min-h-11 items-center text-sm`}
                >
                  {isSendingReset
                    ? t('cloudAuth.sendingReset', 'Sending...')
                    : t('cloudAuth.forgotPassword', 'Forgot password?')}
                </button>
              </div>
            </div>

            {/* Password reset confirmation */}
            {resetEmailSent && (
              <div className={`${successBoxStyle} flex items-center gap-2 mb-4`}>
                <HiOutlineCheckCircle className="h-5 w-5 text-win flex-shrink-0" />
                <p className="text-sm text-ink">
                  {t('cloudAuth.resetEmailSent', 'Password reset email sent. Check your inbox and try again.')}
                </p>
              </div>
            )}

            {/* Error message */}
            {error && (
              <div className={`${errorBoxStyle} flex items-center gap-2 mb-4`}>
                <HiOutlineExclamationTriangle className="h-5 w-5 text-loss flex-shrink-0" />
                <p className="text-sm text-ink">{error}</p>
              </div>
            )}

            {/* Actions */}
            <div className={dialogActionsStyle}>
              <button
                onClick={handleCancel}
                className={secondaryButtonStyle}
                disabled={isAuthenticating}
              >
                {t('common.cancel', 'Cancel')}
              </button>
              <button
                onClick={handleSignIn}
                className={primaryButtonStyle}
                disabled={!hasPassword || isAuthenticating}
              >
                {isAuthenticating ? (
                  <>
                    <HiOutlineArrowPath className="h-5 w-5 mr-2 animate-spin" />
                    {t('cloudAuth.signingIn', 'Signing in...')}
                  </>
                ) : (
                  t('cloudAuth.signIn', 'Sign In')
                )}
              </button>
            </div>
          </>
        );

      case 'confirm':
        return (
          <>
            {/* Warning icon */}
            <div className="text-center mb-6">
              <HiOutlineExclamationTriangle className="h-12 w-12 text-action mx-auto mb-3" />
              <h3 className="font-display text-2xl font-bold text-ink mb-2">
                {t('cloudAuth.confirm.title', 'Confirm Deletion')}
              </h3>
            </div>

            {/* Warning message */}
            <div className={`${warningBoxStyle} mb-6`}>
              <p className="text-ink-2 mb-2">
                {t('cloudAuth.confirm.warning', 'This will permanently delete ALL your data from our servers:')}
              </p>
              <ul className="list-disc pl-5 text-sm text-ink-2 space-y-1">
                <li>{t('cloudAuth.confirm.allGames', 'All games and game data')}</li>
                <li>{t('cloudAuth.confirm.allPlayers', 'All players and rosters')}</li>
                <li>{t('cloudAuth.confirm.allOther', 'All leagues, tournaments, and settings')}</li>
              </ul>
              <p className="text-ink-2 mt-3 font-medium">
                {t('cloudAuth.confirm.cannotUndo', 'This action cannot be undone.')}
              </p>
            </div>

            {/* Confirmation input */}
            <div className="mb-6">
              <label className={labelStyle}>
                {t('cloudAuth.confirm.typeDelete', 'Type DELETE to confirm:')}
              </label>
              <input
                type="text"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="DELETE"
                className={inputBaseStyle}
                autoComplete="off"
                autoFocus
              />
            </div>

            {/* Actions */}
            <div className={dialogActionsStyle}>
              <button
                onClick={() => {
                  setConfirmText('');
                  setStep('auth');
                }}
                className={secondaryButtonStyle}
              >
                {t('common.back', 'Back')}
              </button>
              <button
                onClick={handleDelete}
                className={dangerConfirmButtonStyle}
                disabled={confirmText.toUpperCase() !== 'DELETE'}
              >
                <HiOutlineTrash className="h-5 w-5 mr-2" />
                {t('cloudAuth.confirm.deleteAll', 'Delete All Cloud Data')}
              </button>
            </div>
          </>
        );

      case 'deleting':
        return (
          <div className="text-center py-8">
            <HiOutlineArrowPath className="h-12 w-12 text-loss mx-auto animate-spin mb-4" />
            <p className="text-ink-2">
              {t('cloudAuth.deleting', 'Deleting your cloud data...')}
            </p>
            <p className="text-sm text-ink-3 mt-2">
              {t('cloudAuth.deletingNote', 'This may take a moment.')}
            </p>
          </div>
        );

      case 'success':
        return (
          <>
            <div className="text-center mb-6">
              <HiOutlineCheckCircle className="h-12 w-12 text-win mx-auto mb-3" />
              <h3 className="font-display text-2xl font-bold text-ink mb-2">
                {t('cloudAuth.success.title', 'Cloud Data Deleted')}
              </h3>
              <p className="text-ink-3">
                {t('cloudAuth.success.description', 'All your data has been permanently removed from our servers.')}
              </p>
            </div>

            <div className="flex justify-center">
              <button
                onClick={onComplete}
                className={primaryButtonStyle}
              >
                {t('common.done', 'Done')}
              </button>
            </div>
          </>
        );

      case 'error':
        return (
          <>
            <div className="text-center mb-6">
              <HiOutlineXMark className="h-12 w-12 text-loss mx-auto mb-3" />
              <h3 className="font-display text-2xl font-bold text-ink mb-2">
                {t('cloudAuth.error.title', 'Deletion Failed')}
              </h3>
            </div>

            {/* Error message */}
            {error && (
              <div className={`${errorBoxStyle} mb-6`}>
                <p className="text-sm text-ink">{error}</p>
              </div>
            )}

            {/* Actions */}
            <div className={dialogActionsStyle}>
              <button
                onClick={handleCancel}
                className={secondaryButtonStyle}
              >
                {t('common.cancel', 'Cancel')}
              </button>
              <button
                onClick={() => {
                  setError(null);
                  setStep('confirm');
                }}
                className={primaryButtonStyle}
              >
                {t('common.retry', 'Retry')}
              </button>
            </div>
          </>
        );

      default:
        return null;
    }
  };

  /**
   * Get step title
   */
  const getStepTitle = () => {
    switch (step) {
      case 'auth':
        return t('cloudAuth.title.auth', 'Sign In');
      case 'confirm':
        return t('cloudAuth.title.confirm', 'Confirm Deletion');
      case 'deleting':
        return t('cloudAuth.title.deleting', 'Deleting...');
      case 'success':
        return t('cloudAuth.title.success', 'Complete');
      case 'error':
        return t('cloudAuth.title.error', 'Error');
      default:
        return '';
    }
  };

  return (
    <DialogBackdrop className="z-[100]">
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cloud-auth-modal-title"
        className="s1-list relative flex max-h-full w-full max-w-md flex-col font-ui"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 px-6 py-4 border-b border-hairline">
          <h2 id="cloud-auth-modal-title" className={dialogTitleStyle}>
            {getStepTitle()}
          </h2>
          {step !== 'deleting' && (
            <button
              onClick={handleClose}
              className={`${modalCloseButtonStyle} inline-flex`}
              aria-label={t('common.close', 'Close')}
            >
              <HiOutlineXMark className="h-6 w-6" />
            </button>
          )}
        </div>

        {/* Content: scrolls when large text makes it taller than the screen */}
        <div className="min-h-0 overflow-y-auto px-6 py-5">
          {renderContent()}
        </div>
      </div>
    </DialogBackdrop>
  );
};

export default CloudAuthModal;
