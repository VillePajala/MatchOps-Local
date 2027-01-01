/**
 * AuthProvider - Authentication context for the app.
 *
 * Provides authentication state and actions to all components.
 *
 * @remarks
 * Issue #336: Authentication is independent of data storage mode.
 * - When cloud is available: Manages Supabase auth state (regardless of local/cloud mode)
 * - When cloud is unavailable: No-op, always "authenticated" as local user
 *
 * This means users can sign in while in local mode (auth ≠ sync).
 * Cloud sync is a separate, subscriber-only toggle.
 *
 * - Wraps the app (inside layout.tsx) to provide auth context before data fetching
 *
 * Part of Phase 4 Supabase implementation (PR #5).
 *
 * @see docs/03-active-plans/supabase-implementation-guide.md Section 6.3
 */

'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { getAuthService, getDataStore, isDataStoreInitialized, closeDataStore } from '@/datastore/factory';
import { getBackendMode, isCloudAvailable, clearMigrationCompleted } from '@/config/backendConfig';
import { POLICY_VERSION } from '@/config/constants';
import { AuthError, NetworkError } from '@/interfaces/DataStoreErrors';
import type { User, Session, AuthState } from '@/interfaces/AuthTypes';
import { clearSubscriptionCache } from '@/contexts/SubscriptionContext';
import * as Sentry from '@sentry/nextjs';
import type { AuthService } from '@/interfaces/AuthService';
import logger from '@/utils/logger';
import {
  getCachedUserIdentity,
  clearCachedSupabaseSession,
  readConfirmedConsentVersion,
  rememberConfirmedConsentVersion,
  forgetConfirmedConsentVersion,
} from '@/auth/cachedSession';
import { markLaunch } from '@/utils/launchTiming';
import { setAiAccount, forgetAiAccount } from '@/utils/aiProvider';
import { forgetReplacedReport } from '@/utils/reportUndo';
import { forgetPracticeDrafts } from '@/training/practiceDraft';
import { onAuthServerUnreachable } from '@/auth/authReachability';
import { endTemporarySession, hasLeftoverTemporarySession, isTemporarySessionActive } from '@/auth/temporarySession';
import { deleteUserLocalDatabases } from '@/datastore/userDatabase';
import { markDeviceHasSignedIn } from '@/utils/deviceSignInMemory';

/**
 * The message an auth action returns to the UI (review 8.3). Only our own auth errors
 * carry a message meant for the coach - translateAuthError maps each to a translation.
 * Anything else (e.g. a database error from the consent RPC) is logged and replaced by
 * the action's generic message, which is translated too.
 */
const userFacingAuthMessage = (error: unknown, fallback: string): string => {
  if (error instanceof AuthError || error instanceof NetworkError) return error.message;
  logger.warn('[AuthProvider] Unexpected error in an auth action; showing the generic message', error);
  return fallback;
};

/**
 * Auth context value interface.
 */
interface AuthContextValue {
  // State
  user: User | null;
  session: Session | null;
  /**
   * True when the user can access the app.
   * WARNING: During grace period (isAuthGracePeriod === true), session is null.
   * Code requiring a session token must check `session` separately.
   */
  isAuthenticated: boolean;
  isLoading: boolean;
  mode: 'local' | 'cloud';
  /** True when user has consented to an old policy version and needs to re-consent */
  needsReConsent: boolean;
  /** True when auth initialization timed out (user may need to retry sign-in) */
  initTimedOut: boolean;
  /** True when sign-out is in progress (prevents UI interaction during logout) */
  isSigningOut: boolean;
  /** True when auth init failed but a cached session exists — user can access data offline */
  isAuthGracePeriod: boolean;
  /** Marketing consent status: 'granted', 'withdrawn', or null (never set) */
  marketingConsent: 'granted' | 'withdrawn' | null;
  /** True when existing cloud user has never been asked about marketing consent */
  showMarketingPrompt: boolean;

  // Actions
  /** `emailNotConfirmed`: the account exists but its sign-up code was never entered (review 7.2). */
  signIn: (email: string, password: string) => Promise<{ error?: string; emailNotConfirmed?: boolean }>;
  signUp: (email: string, password: string) => Promise<{ error?: string; confirmationRequired?: boolean; existingUser?: boolean }>;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<{ error?: string }>;
  recordConsent: () => Promise<{ error?: string }>;
  /** Accept the new Terms/Privacy Policy and record consent */
  acceptReConsent: () => Promise<{ error?: string }>;
  /** Permanently delete the user's account (cloud mode only) */
  deleteAccount: () => Promise<{ error?: string }>;
  /** Retry auth initialization after a timeout (resets initTimedOut state) */
  retryAuthInit: () => void;
  /** Set marketing consent (true = grant, false = withdraw) */
  setMarketingConsent: (granted: boolean) => Promise<{ error?: string }>;
  /** Dismiss the marketing consent prompt without making a choice */
  dismissMarketingPrompt: () => void;
  /** Verify a sign-up OTP code to confirm email and log in */
  verifySignUpOtp: (email: string, token: string) => Promise<{ error?: string; confirmationRequired?: boolean; existingUser?: boolean }>;
  /** Resend sign-up confirmation email with a new OTP code */
  resendSignUpConfirmation: (email: string) => Promise<{ error?: string }>;
  /** Verify a password reset OTP code to establish a recovery session */
  verifyPasswordResetOtp: (email: string, token: string) => Promise<{ error?: string }>;
  /** Update password after verifying reset OTP */
  updatePassword: (newPassword: string) => Promise<{ error?: string }>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

// How long after a successful sign-in a signed_out event is treated as a spurious
// race (and ignored) rather than a genuine revocation. 3s is deliberately generous:
// Supabase resolves its post-sign-in session juggling within a tick or two (<50ms in
// practice), but slow mobile devices and cold-start JS execution can stretch that. A
// real server-side revocation (password changed elsewhere, token revoked, account
// disabled) always arrives much later, so the window won't swallow it.
const SIGN_IN_RACE_WINDOW_MS = 3000;

// Persisted across reloads (unlike isPasswordResetFlowRef, which is in-memory only).
// Set when a password-reset recovery session is established; if the app reloads
// before the new password is set, init uses this to clear the lingering recovery
// session instead of treating it as a normal sign-in (CR-M5 #4).
const PASSWORD_RESET_IN_PROGRESS_KEY = 'matchops-password-reset-in-progress';
const setPasswordResetInProgress = (on: boolean): void => {
  try {
    // eslint-disable-next-line no-restricted-globals -- Auth-flow state that must persist across reload and pair with Supabase's localStorage-based recovery session (not app data)
    if (typeof localStorage === 'undefined') return;
    // eslint-disable-next-line no-restricted-globals -- see above
    if (on) localStorage.setItem(PASSWORD_RESET_IN_PROGRESS_KEY, '1');
    // eslint-disable-next-line no-restricted-globals -- see above
    else localStorage.removeItem(PASSWORD_RESET_IN_PROGRESS_KEY);
  } catch {
    // Storage unavailable (private mode etc.) — non-fatal; the in-memory ref still guards
    // the within-session flow, only the reload-recovery case is unprotected.
  }
};
const isPasswordResetInProgress = (): boolean => {
  try {
    // eslint-disable-next-line no-restricted-globals -- see setPasswordResetInProgress
    return typeof localStorage !== 'undefined' && localStorage.getItem(PASSWORD_RESET_IN_PROGRESS_KEY) === '1';
  } catch {
    return false;
  }
};

/**
 * Hook to access authentication context.
 *
 * @throws Error if used outside of AuthProvider
 * @returns Authentication context value
 *
 * @example
 * ```tsx
 * function MyComponent() {
 *   const { user, isAuthenticated, signOut } = useAuth();
 *
 *   if (!isAuthenticated) {
 *     return <LoginScreen />;
 *   }
 *
 *   return <div>Welcome, {user?.email}</div>;
 * }
 * ```
 */
export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
}

/**
 * The auth context, or null outside AuthProvider. For components that only
 * read the sign-in state and must not throw without a provider (InstallPrompt).
 */
export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext);
}

/**
 * Authentication provider component.
 *
 * Wraps the app to provide authentication context.
 * Issue #336: Auth is independent of data storage mode:
 * - Cloud available: Manages Supabase auth (user can sign in even in local mode)
 * - Cloud unavailable: Always "authenticated" as local user (no-op)
 */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [authService, setAuthService] = useState<AuthService | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [mode, setMode] = useState<'local' | 'cloud'>('local');
  const [needsReConsent, setNeedsReConsent] = useState(false);
  const [initTimedOut, setInitTimedOut] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [isAuthGracePeriod, setIsAuthGracePeriod] = useState(false);
  const [marketingConsent, setMarketingConsentState] = useState<'granted' | 'withdrawn' | null>(null);
  const [hasSeenMarketingPrompt, setHasSeenMarketingPrompt] = useState(false);
  // Trigger for re-running auth initialization (increments to force useEffect re-run)
  const [initRetryTrigger, setInitRetryTrigger] = useState(0);

  // Sync hasSeenMarketingPrompt from user-scoped localStorage when user changes.
  // The key is scoped per user ID so different accounts get independent prompt state.
  useEffect(() => {
    if (!user?.id) {
      setHasSeenMarketingPrompt(false);
      return;
    }
    try {
      // eslint-disable-next-line no-restricted-globals -- Marketing prompt dismissal flag (not app data)
      const seen = localStorage.getItem(`matchops_marketing_prompt_seen_${user.id}`) === 'true';
      setHasSeenMarketingPrompt(seen);
    } catch {
      setHasSeenMarketingPrompt(false);
    }
  }, [user?.id]);

  // Track if user has explicitly signed in during this session
  // This prevents auth state flickering from clearing the session after successful login
  // Only explicit signOut() resets this flag
  const hasSignedInThisSessionRef = useRef(false);

  // Timestamp (ms) of the last successful sign-in this session. Used to distinguish a
  // spurious post-sign-in signed_out race (which we suppress) from a genuine later
  // server-side revocation (which we must honor). Always stamped alongside
  // hasSignedInThisSessionRef via markSignedInThisSession().
  const lastSignInAtRef = useRef(0);

  // Track intentional sign-out to prevent grace period trigger 3 from re-entering
  // grace period when the user explicitly signs out while offline.
  // Set true BEFORE authService.signOut() so the onAuthStateChange handler sees it.
  const isIntentionalSignOutRef = useRef(false);

  // Ref to track grace period state inside onAuthStateChange callback without
  // adding isAuthGracePeriod to the init effect's dependency array (which would
  // cause the entire auth init to re-run on every grace period change).
  const isAuthGracePeriodRef = useRef(isAuthGracePeriod);
  isAuthGracePeriodRef.current = isAuthGracePeriod;
  // True while a background re-init started by an 'online' event is running.
  // Cleared when an init run settles (its finally block or its 20 s timeout callback);
  // a run superseded by a newer init is released by that newer run.
  const onlineRevalidationInFlightRef = useRef(false);

  // Track if password reset flow is in progress (OTP verified, waiting for new password).
  // When true, onAuthStateChange ignores the recovery session — prevents the app from
  // treating the recovery session as a real sign-in and navigating away from the
  // "Set New Password" form.
  const isPasswordResetFlowRef = useRef(false);
  const passwordResetTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // True while an interactive signIn() is running. signIn() checks consent and sets
  // needsReConsent BEFORE user/session (so the re-consent modal shows immediately).
  // The SIGNED_IN auth event races that: it would set user/session first (during
  // signIn's consent await), briefly showing the app logged-in before the modal.
  // While this is set, onAuthStateChange defers user/session setting to signIn().
  const isInteractiveSignInRef = useRef(false);

  // Set when signOut() runs before the auth service exists (early grace period
  // offline): init finishes the sign-out once the service is ready.
  const signOutBeforeInitRef = useRef(false);

  // Record a successful sign-in: locks the session against spurious post-sign-in
  // signed_out events AND stamps the time, so a later signed_out can be recognized
  // as a genuine server-side revocation. Use this everywhere a real sign-in lands.
  const markSignedInThisSession = useCallback(() => {
    hasSignedInThisSessionRef.current = true;
    lastSignInAtRef.current = Date.now();
    // A session the user established (sign-in, sign-up...): sessions are accepted again.
    isIntentionalSignOutRef.current = false;
    // Any reset the user backed out of is over (review 3.22): the stored marker would
    // otherwise make the next launch treat this real session as a lingering recovery
    // session and sign the user out.
    setPasswordResetInProgress(false);
    endTemporarySession(); // Likewise: this session is the coach's own.
    // Device memory: from now on this device opens on Sign in, not Create account.
    markDeviceHasSignedIn();
  }, []);

  // Device-local settings that belong to an ACCOUNT follow the signed-in account
  // (review 3.15): Kirjuri's AI key/consent/model, and the report-undo slot.
  const accountIdForDeviceSettings = user && !user.isAnonymous ? user.id : null;
  const previousAccountIdRef = useRef<string | null>(null);
  useEffect(() => {
    // Restored = not established by a sign-in in this page load (a restored session
    // or the cached identity of the grace period): the account already using this
    // device, which may take over a pre-update device-wide AI setup.
    setAiAccount(accountIdForDeviceSettings, { restored: !hasSignedInThisSessionRef.current });
    const previous = previousAccountIdRef.current;
    // Another account on this device must not be offered this one's replaced report.
    if (previous && previous !== accountIdForDeviceSettings) forgetReplacedReport();
    if (accountIdForDeviceSettings) previousAccountIdRef.current = accountIdForDeviceSettings;
  }, [accountIdForDeviceSettings]);

  // Clean up password reset timeout on unmount
  useEffect(() => {
    return () => {
      if (passwordResetTimeoutRef.current) {
        clearTimeout(passwordResetTimeoutRef.current);
      }
    };
  }, []);

  // Initialize auth service
  useEffect(() => {
    let mounted = true;
    let unsubscribe: (() => void) | null = null;
    let timeoutId: NodeJS.Timeout | null = null;
    // Capture mode once at effect scope — stable for the lifetime of this effect.
    // Both initAuth() and the safety timeout use this value consistently.
    // On retryAuthInit (online event), the effect re-runs and re-captures.
    const currentMode = getBackendMode();
    // Set once this init has finished (success, error or timeout).
    let initSettled = false;
    // Set when the grace period was entered before init finished (see enterGraceEarly).
    let enteredGraceEarly = false;

    /**
     * Grace period trigger 5 (review 1.10): don't make an offline user wait for init.
     * With an expired access token, init waits on Supabase's token renewal, which
     * retries for up to 30 s with no connection - so an offline cold start used to sit
     * on 'Loading...' until the 20 s timeout (trigger 2). When the device reports
     * offline, or the first auth request fails at the network level, enter the grace
     * period with the cached identity right away. Init keeps running and settles the
     * state as before: a real session ends the grace period, anything else keeps it.
     */
    const enterGraceEarly = (reason: string) => {
      if (!mounted || initSettled || enteredGraceEarly) return;
      if (currentMode !== 'cloud' || !isCloudAvailable()) return;
      // A reload during a password reset must land on login, never in the app on the
      // recovery session (CR-M5 #4); init handles that case itself.
      if (isPasswordResetInProgress() || signOutBeforeInitRef.current) return;
      const cached = getCachedUserIdentity();
      if (!cached) return;
      enteredGraceEarly = true;
      logger.info(`[AuthProvider] Grace period: ${reason}, not waiting for init - cached session for`, cached.email);
      setIsAuthGracePeriod(true);
      setUser({ id: cached.userId, email: cached.email, isAnonymous: false });
      setSession(null); // grace-period invariant: user from cache, no live session
      setIsLoading(false);
    };
    const stopListeningForUnreachable = onAuthServerUnreachable(() => enterGraceEarly('sign-in server unreachable'));

    async function initAuth() {
      markLaunch('auth_init_start');
      // CRITICAL: Set mode FIRST, before any async operations that might fail.
      // If getAuthService() fails (e.g., AbortError), mode must still be set correctly
      // so the UI shows LoginScreen (cloud) instead of StartScreen (local).
      if (mounted) {
        setMode(currentMode);
      }

      try {
        const service = await getAuthService();

        if (!mounted) return;

        setAuthService(service);

        // Note: service.initialize() already called by factory

        if (!mounted) return;

        // CR-M5 #4: If a password reset was in progress when the app reloaded, the
        // persisted recovery session must NOT be treated as a normal sign-in (that
        // would sign the user in without ever changing the password). Clear the
        // recovery session so the user lands on login — their password is unchanged,
        // so they can sign in normally or restart the reset.
        let recoverySessionCleared = false;
        if (isPasswordResetInProgress()) {
          logger.info('[AuthProvider] Password reset was in progress on reload — clearing lingering recovery session');
          isPasswordResetFlowRef.current = false;
          recoverySessionCleared = true;
          try {
            await service.signOut();
            // Only drop the flag once signOut actually removed the recovery session.
            setPasswordResetInProgress(false);
          } catch (e) {
            // Keep the flag set so the next reload retries clearing it. Regardless,
            // this load must NOT surface the recovery session as a sign-in (handled
            // below by forcing the no-session path), so a signOut failure can't leak
            // an unwanted login.
            logger.warn('[AuthProvider] Failed to clear recovery session on reload (will retry next load):', e);
          }
          if (!mounted) return;
        }

        // The app was closed in the middle of "Delete all cloud data" (CloudAuthModal):
        // that sign-in was only for the deletion, never the app's user. And while the
        // dialog is using it, a re-run of this init must not pick it up either.
        if (isTemporarySessionActive()) {
          recoverySessionCleared = true;
        } else if (hasLeftoverTemporarySession()) {
          logger.info('[AuthProvider] Ending a temporary session left over from a closed app');
          recoverySessionCleared = true;
          try {
            await service.signOut();
            endTemporarySession();
          } catch (e) {
            // The marker stays, so the next launch tries again.
            logger.warn('[AuthProvider] Failed to end the leftover temporary session (will retry next load):', e);
          }
          if (!mounted) return;
        }

        // The user signed out while init was still waiting (possible since the early
        // grace period shows the app before init finishes). Finish that sign-out on the
        // real service and take the no-session path, same as a cleared recovery session.
        if (signOutBeforeInitRef.current) {
          signOutBeforeInitRef.current = false;
          recoverySessionCleared = true;
          try {
            await service.signOut();
          } catch (e) {
            logger.warn('[AuthProvider] Deferred sign-out failed (local session already cleared):', e);
          }
          if (!mounted) return;
        }

        // Get initial state. When we just cleared (or tried to clear) a recovery
        // session, force the no-session path regardless of what getSession returns —
        // a failed signOut would otherwise still hand us the recovery session here.
        const currentUser = recoverySessionCleared ? null : await service.getCurrentUser();
        const currentSession = recoverySessionCleared ? null : await service.getSession();

        if (!mounted) return;

        // Grace period trigger 1: Init completed but no session + cached session exists.
        // The user's data is in IndexedDB — let them access it while connectivity is down.
        // We do NOT check navigator.onLine here — it only indicates NIC carrier, not true
        // internet reachability (captive portals, ISP outages, DNS failures all have onLine === true).
        // A successful init returning no session when a cached token exists is already a strong
        // enough signal of connectivity issues. Trigger 2 (timeout) covers hung requests.
        // Trigger 3 (mid-session) is in onAuthStateChange below — covers token expiry while offline.
        //
        // Compute grace period identity BEFORE calling setUser to avoid queuing two user state
        // updates (setUser(null) then setUser(cached)) — call setUser once with the resolved value.
        let resolvedUser = currentUser;
        // Skip grace period when we just cleared a recovery session: the user should
        // land on login (to finish the reset or sign in), not be kept logged-in from
        // the cached recovery identity.
        if (!recoverySessionCleared && !currentSession && currentMode === 'cloud' && isCloudAvailable()) {
          const cached = getCachedUserIdentity();
          if (cached) {
            logger.info('[AuthProvider] Grace period: offline with cached session for', cached.email);
            setIsAuthGracePeriod(true);
            // Satisfies User interface: id (string), email (string|null), isAnonymous (boolean).
            // Optional fields (displayName, avatarUrl) omitted — not needed for grace period.
            resolvedUser = { id: cached.userId, email: cached.email, isAnonymous: false };
            // initTimedOut remains false — init completed, just no session
          }
        }

        // Re-consent on a RESTORED session, not just on an interactive sign-in.
        //
        // The check lived in exactly two places - signIn() and 'token_refreshed'
        // - and neither runs on the common path. The app keeps you signed in, so
        // reopening it restores a stored session without calling signIn(); the
        // prompt then waited for Supabase to refresh the token at some arbitrary
        // later moment and appeared mid-task. Owner hit it while removing a
        // player from a plan, where the modal's only exit (Decline) signs you
        // out - so a stray policy check became "accept, or lose your place".
        //
        // Checked BEFORE setUser/setSession for the same reason signIn() does it
        // in that order: needsReConsent must be set first, or the app renders
        // logged-in for a frame before the modal appears.
        //
        // Except when this device already knows the account accepted the CURRENT
        // version (readConfirmedConsentVersion - written only from the server's answer
        // below): then nothing can need re-consent, so the start does not wait for the
        // lookup, which still runs in the background. A new POLICY_VERSION or another
        // account never matches, so they wait as before.
        if (currentSession && isCloudAvailable()) {
          const sessionUserId = currentSession.user?.id;
          const checkRestoredConsent = async (): Promise<void> => {
            try {
              const latestConsent = await service.getLatestConsent();
              if (latestConsent && latestConsent.policyVersion !== POLICY_VERSION) {
                logger.info('[AuthProvider] Restored session predates the current policy - requiring re-consent');
                forgetConfirmedConsentVersion();
                if (mounted) setNeedsReConsent(true);
              } else if (latestConsent && sessionUserId) {
                rememberConfirmedConsentVersion(sessionUserId, POLICY_VERSION);
              }
            } catch (consentError) {
              // Never block startup on this. A user who cannot be checked is left
              // alone; the token-refresh path will catch them later, which is the
              // behaviour they had before this check existed.
              logger.warn('[AuthProvider] Failed to check consent on session restore:', consentError);
              if (!(consentError instanceof NetworkError)) {
                try {
                  Sentry.captureException(consentError, {
                    tags: { flow: 'session-restore-consent-check' },
                    level: 'warning',
                  });
                } catch {
                  // Sentry failure is acceptable
                }
              }
            }
          };
          if (sessionUserId && readConfirmedConsentVersion(sessionUserId) === POLICY_VERSION) {
            void checkRestoredConsent();
          } else {
            await checkRestoredConsent();
            if (!mounted) return;
          }
        }

        setUser(resolvedUser);
        setSession(currentSession);

        // CR-H4: init completed — clear any timeout flag. If the 20s safety timeout
        // fired but init then resolved late (slow getCurrentUser, no retry), the user
        // would otherwise stay on the "Connection Timeout" retry screen while actually
        // signed in. Always clear on a successful init.
        setInitTimedOut(false);

        // Exit grace period if init succeeded with a real session - or with no user at
        // all. Grace means "signed in from the cache"; with no session and no cached
        // identity (refresh token rejected, recovery session cleared) it must not stay
        // on, or the app shows a signed-in shell with no user and never offers login.
        if (currentSession || !resolvedUser) {
          setIsAuthGracePeriod(false);
        }

        // Subscribe to auth changes BEFORE any further awaits below, so:
        //  - events that fire during init (e.g. token refresh) aren't missed, and
        //  - the subscription is assigned before the next interruptible await, so the
        //    effect's cleanup reliably unsubscribes it (no per-retry-cycle leak / no
        //    orphaned listener double-handling events).
        // (cloud mode fires events, local mode is no-op)
        unsubscribe = service.onAuthStateChange(async (state: AuthState, newSession: Session | null) => {
          logger.debug('[AuthProvider] Auth state changed:', state, { hasSession: !!newSession });

          // CloudAuthModal's sign-in, only for deleting the cloud data from local use:
          // not the app's user (see temporarySession.ts).
          if (isTemporarySessionActive()) {
            logger.debug('[AuthProvider] Ignoring auth state change of a temporary session:', state);
            return;
          }

          // During password reset flow, verifyOtp({type:'recovery'}) creates a recovery
          // session that fires auth events. We must NOT treat this as a real sign-in,
          // otherwise the app navigates away before the user sets their new password.
          if (isPasswordResetFlowRef.current) {
            logger.debug('[AuthProvider] Ignoring auth state change during password reset flow:', state);
            return;
          }

          // DEFENSIVE: Only clear session on explicit signed_out event
          // This prevents login loops caused by:
          // 1. Unexpected events with null session (e.g., AbortError during token refresh)
          // 2. New Supabase events we don't recognize
          // 3. Race conditions during sign-in flow
          //
          // Additional protection: If user has successfully signed in this session,
          // NEVER clear the session unless explicit signOut() is called.
          // This prevents flickering even if Supabase fires a signed_out event unexpectedly.
          if (!newSession && state !== 'signed_out') {
            logger.warn('[AuthProvider] Received null session for non-signout event:', state, '- preserving current session');
            // Track in Sentry for debugging (PWA can't access console)
            try {
              Sentry.addBreadcrumb({
                category: 'auth',
                message: `Preserved session on ${state} event with null session`,
                level: 'warning',
              });
            } catch {
              // Sentry failure acceptable
            }
            // Don't clear the session - let the current auth state persist
            // If there's a real auth issue, the next API call will fail and we'll handle it then
            return;
          }

          // EXTRA PROTECTION: Supabase can fire a spurious signed_out during the brief
          // race right after a successful sign-in. Suppress it ONLY within that short
          // window. A signed_out that arrives LATER is a genuine server-side revocation
          // (password changed elsewhere, token revoked, account disabled) and MUST be
          // honored — otherwise the UI stays "logged in" while every API call 401s and
          // sync silently fails until reload. Intentional sign-out via our signOut()
          // sets hasSignedInThisSessionRef = false before the event fires, so it bypasses
          // this guard entirely.
          if (state === 'signed_out' && hasSignedInThisSessionRef.current) {
            const msSinceSignIn = Date.now() - lastSignInAtRef.current;
            if (msSinceSignIn < SIGN_IN_RACE_WINDOW_MS) {
              logger.warn('[AuthProvider] Ignoring spurious signed_out event within post-sign-in race window');
              try {
                Sentry.addBreadcrumb({
                  category: 'auth',
                  message: 'Ignored spurious signed_out event (within post-sign-in race window)',
                  level: 'warning',
                });
              } catch {
                // Sentry failure acceptable
              }
              return;
            }
            // Outside the race window: treat as a real revocation. Drop the
            // "signed in this session" lock and fall through to the normal
            // signed_out handling (grace period if offline, otherwise clear).
            logger.warn('[AuthProvider] Honoring signed_out event - likely server-side revocation (outside post-sign-in race window)');
            try {
              Sentry.addBreadcrumb({
                category: 'auth',
                message: 'Honored signed_out event (likely server-side revocation)',
                level: 'warning',
              });
            } catch {
              // Sentry failure acceptable
            }
            hasSignedInThisSessionRef.current = false;
          }

          if (!mounted) return;

          // Grace period trigger 3: Mid-session token expiry while offline.
          // If we're about to clear the session (signed_out with null session) but the
          // device is offline and we have a valid cached token, enter grace period instead
          // of logging the user out. Their data is in IndexedDB — let them keep working.
          // Skip this for intentional sign-out (user clicked "Sign Out") — they want to leave.
          // NOTE: Unlike trigger 1 (cold-start), trigger 3 checks navigator.onLine because
          // mid-session signed_out events also fire for legitimate server-side revocations.
          // Captive portal scenario (onLine === true, Supabase unreachable): not covered here —
          // the user is logged out but trigger 1 catches it on next app launch.
          if (!newSession && state === 'signed_out' && !isIntentionalSignOutRef.current
            && currentMode === 'cloud' && isCloudAvailable()) {
            const cached = getCachedUserIdentity();
            if (cached && typeof navigator !== 'undefined' && !navigator.onLine) {
              logger.info('[AuthProvider] Grace period: mid-session offline signout with cached session for', cached.email);
              setIsAuthGracePeriod(true);
              setUser({ id: cached.userId, email: cached.email, isAnonymous: false });
              // Clear the now-invalid session: the signed_out event means the token is
              // gone. Grace period keeps the user visible (isAuthenticated falls back to
              // isAuthGracePeriod), so this can't log them out — but leaving the stale
              // session violated the grace-period invariant and could feed a dead token
              // to callers. Connectivity recovery sets a fresh session via onAuthStateChange.
              setSession(null);
              return;
            }
          }

          // While an interactive signIn() is in progress, let it own user/session
          // state — it sets needsReConsent BEFORE user/session so the re-consent
          // modal isn't bypassed. Setting them here first would briefly show the app
          // logged-in during signIn's consent await (the re-consent race). signIn()
          // sets the authoritative state right after; a later event re-sets it idempotently.
          // After a sign-out, a session arriving here is the OLD one (switching back to
          // the app fires SIGNED_IN with whatever supabase-js still had): never let it
          // sign the account back in without a password (review 3.11). The flag is
          // cleared by every user-established session: signIn, signUp and OTP
          // verification (markSignedInThisSession). Password recovery returns earlier
          // (isPasswordResetFlowRef), and there are no link callbacks
          // (detectSessionInUrl: false).
          // (Not during an interactive sign-in: that session is the one being typed in.)
          if (newSession && isIntentionalSignOutRef.current && !isInteractiveSignInRef.current) {
            logger.warn('[AuthProvider] Ignoring a session delivered after sign-out', { state });
            return;
          }
          if (!isInteractiveSignInRef.current) {
            setSession(newSession);
            setUser(newSession?.user ?? null);
          }

          // Clear grace period if we now have a valid session — connectivity restored.
          // Without this, the orange "offline" banner persists even after the auth
          // state recovers (e.g., token refresh succeeds after app resume).
          // Uses ref to avoid adding isAuthGracePeriod to the init effect's deps.
          if (newSession && isAuthGracePeriodRef.current) {
            logger.info('[AuthProvider] Clearing grace period - valid session received via auth state change');
            setIsAuthGracePeriod(false);
          }

          // Re-verify consent on token refresh to catch policy version updates
          // Without this, users with auto-refreshing tokens could avoid re-consent indefinitely
          // Issue #336: Check consent when cloud is available, regardless of data storage mode
          if (state === 'token_refreshed' && newSession && isCloudAvailable()) {
            try {
              const latestConsent = await service.getLatestConsent();
              if (latestConsent && latestConsent.policyVersion !== POLICY_VERSION) {
                logger.info('[AuthProvider] Policy version changed during session, requiring re-consent');
                setNeedsReConsent(true);
              }
            } catch (consentError) {
              // Non-critical: don't break token refresh, consent will be checked on next sign-in
              logger.warn('[AuthProvider] Failed to check consent on token refresh:', consentError);
              // Track non-network errors in Sentry - could indicate RPC or database issues
              // Wrap in try/catch - Sentry failure must not break auth flow
              if (!(consentError instanceof NetworkError)) {
                try {
                  Sentry.captureException(consentError, {
                    tags: { flow: 'token-refresh-consent-check' },
                    level: 'warning',
                  });
                } catch {
                  // Sentry failure is acceptable
                }
              }
            }
          }

          // Clear DataStore caches when user changes (prevents User B seeing User A's cached data)
          // Note: On initial load (INITIAL_SESSION), DataStore may not be initialized yet.
          // This is fine - fresh sessions have no stale cache. Cache clearing only matters
          // for subsequent auth changes (sign out → sign in as different user).
          try {
            const userId = newSession?.user?.id;
            if (isDataStoreInitialized() && userId) {
              const dataStore = await getDataStore(userId);
              dataStore.clearUserCaches?.();
            }
          } catch (error) {
            // Non-critical: cache clearing failure shouldn't break auth flow
            logger.warn('[AuthProvider] Failed to clear caches on auth change:', error);
            // Track in Sentry - frequent failures indicate a real problem
            // Wrap in try/catch - Sentry failure must not break auth flow
            try {
              Sentry.captureException(error, {
                tags: { flow: 'auth-cache-clear' },
                level: 'warning',
              });
            } catch {
              // Sentry failure is acceptable
            }
          }
        });

        // Fetch marketing consent status if authenticated (non-blocking).
        // Moved AFTER subscribing so the listener is already active during this await.
        if (mounted && currentSession && isCloudAvailable()) {
          try {
            const mcStatus = await service.getMarketingConsentStatus();
            if (mounted) setMarketingConsentState(mcStatus);
          } catch (mcError) {
            logger.warn('[AuthProvider] Failed to fetch marketing consent status on init:', mcError);
          }
        }

        logger.info('[AuthProvider] Initialized', { mode: currentMode, authenticated: !!currentSession });
      } catch (error) {
        logger.error('[AuthProvider] Init failed:', error);
        // Track in Sentry - auth init failures could leave app in broken state
        // Wrap in try/catch - Sentry failure must not break error handling
        try {
          Sentry.captureException(error, {
            tags: { flow: 'auth-init' },
            level: 'error',
            extra: {
              cloudAvailable: isCloudAvailable(),
              mode: getBackendMode(),
            },
          });
        } catch {
          // Sentry failure is acceptable
        }

        // Grace period trigger 4: init THREW (e.g. NetworkError from getCurrentUser on
        // an offline cold start, the headline "locked out at the field" case — CR-H3).
        // Mirror triggers 1/2: if a cached session exists in cloud mode, let the user
        // into their local data instead of hard-locking them at the LoginScreen. The
        // real session takes over once connectivity returns (onAuthStateChange / retry).
        let enteredGracePeriod = false;
        if (mounted && currentMode === 'cloud' && isCloudAvailable()) {
          const cached = getCachedUserIdentity();
          if (cached) {
            logger.info('[AuthProvider] Grace period: init error with cached session for', cached.email);
            setIsAuthGracePeriod(true);
            setUser({ id: cached.userId, email: cached.email, isAnonymous: false });
            setSession(null); // grace-period invariant: user from cache, no live session
            enteredGracePeriod = true;
          }
        }

        // CR-H4: if init threw and we couldn't recover (no cached session, e.g. a
        // chunk-load failure post-deploy or a fresh user offline), the user would be
        // stranded — authService is never set, so signIn() returns "Auth not
        // initialized" forever and there's no UI affordance. Surface the retry screen
        // (initTimedOut drives it in cloud mode) so retryAuthInit() can re-run init.
        // Cloud-gated to match the retry screen's UI gating (no-op in local mode).
        if (mounted && !enteredGracePeriod && currentMode === 'cloud') {
          setInitTimedOut(true);
        }
      } finally {
        initSettled = true;
        markLaunch('auth_init_end');
        stopListeningForUnreachable();
        if (mounted) {
          setIsLoading(false);
          onlineRevalidationInFlightRef.current = false;
        }
        if (timeoutId) {
          clearTimeout(timeoutId);
        }
      }
    }

    // Safety timeout: if init hangs for 20 seconds, stop loading to prevent blank screen
    // Increased from 10s to 20s: auth init involves chunk loading (~3s), navigator.locks
    // acquisition, session validation with getUser() (5s timeout), and subsequent getSession()
    // calls. On slow networks or cold starts, 10s was too aggressive and caused false timeouts.
    timeoutId = setTimeout(() => {
      initSettled = true;
      stopListeningForUnreachable();
      if (mounted) {
        // This init has settled (timed out): release the online-revalidation guard on
        // every branch below so a later 'online' event can try again.
        const wasBackgroundRevalidation = onlineRevalidationInFlightRef.current;
        onlineRevalidationInFlightRef.current = false;

        // A background re-validation that times out while the user already has a
        // working grace-period session must not leave that session: the retry screen
        // below would replace the whole tree and unmount a running match. Stay in grace
        // (even if the cached identity has meanwhile disappeared); the next 'online'
        // event re-validates again.
        // Same when the grace period was already entered early (trigger 5): the user
        // is in their data; a timeout here is the expected offline outcome, not a hang.
        if ((wasBackgroundRevalidation || enteredGraceEarly) && isAuthGracePeriodRef.current) {
          logger.info('[AuthProvider] Init timed out while in the grace period; staying in it');
          setIsLoading(false);
          return;
        }
        // Log detailed context for debugging init hangs
        const context = {
          cloudAvailable: isCloudAvailable(),
          mode: getBackendMode(),
          online: typeof navigator !== 'undefined' ? navigator.onLine : 'unknown',
        };
        logger.error('[AuthProvider] Init timeout after 20s - auth may be in incomplete state', context);

        // Grace period trigger 2: Init timed out + cached session exists in cloud mode.
        // Unlike trigger 1, we do NOT check navigator.onLine here. The timeout itself is evidence
        // of network issues (covers flaky connections where navigator.onLine === true but
        // Supabase is unreachable). Trigger 1 checks onLine because init succeeded — only
        // confirmed offline state justifies fallback.
        if (currentMode === 'cloud' && isCloudAvailable()) {
          const cached = getCachedUserIdentity();
          if (cached) {
            logger.info('[AuthProvider] Grace period: init timeout with cached session for', cached.email);
            setIsAuthGracePeriod(true);
            // Satisfies User interface: id (string), email (string|null), isAnonymous (boolean).
            // Optional fields (displayName, avatarUrl) omitted — not needed for grace period.
            setUser({ id: cached.userId, email: cached.email, isAnonymous: false });
            setSession(null); // grace-period invariant: user from cache, no live session
            setIsLoading(false);
            // Do NOT set initTimedOut — grace period supersedes the timeout screen
            return; // Skip the normal timeout handling below
          }
        }

        // CRITICAL: Update state FIRST to ensure UI recovery
        // If Sentry call fails, user must not be stuck in loading state
        setIsLoading(false);
        // Set flag so UI can inform user and offer retry option
        setInitTimedOut(true);

        // Track in Sentry AFTER state updates (so failure doesn't block UI recovery)
        // Use 'warning' level — timeouts are often caused by slow networks or cold starts,
        // not broken auth. The UI shows a retry option, so this is recoverable.
        try {
          Sentry.captureMessage('AuthProvider init timeout', {
            level: 'warning',
            tags: { flow: 'auth-init-timeout' },
            extra: context,
          });
        } catch (sentryErr) {
          // Sentry failure must not impact user experience
          logger.warn('[AuthProvider] Failed to report timeout to Sentry', sentryErr);
        }
      }
    }, 20000);

    initAuth();
    // Known offline (onLine === false is reliable; true is not, see trigger 1): no need
    // to wait for the first failed request.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      enterGraceEarly('device offline at start');
    }

    return () => {
      mounted = false;
      stopListeningForUnreachable();
      unsubscribe?.();
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    };
  }, [initRetryTrigger]); // Re-run when retry is triggered

  // Online re-validation: when the device comes back online during the grace period,
  // re-run auth initialization IN THE BACKGROUND to get a real session.
  //
  // Deliberately does NOT set isLoading or clear the grace period up front: page.tsx
  // swaps the whole tree for the loading screen while auth is loading, which unmounted
  // a running match (the clock reset to its last save and stopped) every time signal
  // returned at the pitch. The init effect never sets isLoading itself, and it settles
  // the grace state on completion: a real session clears it; still offline, a timeout,
  // or a session the server no longer accepts keeps it on while a cached identity
  // exists (no visible change; same as before this handler stopped flipping isLoading).
  // A full re-init (not just refreshSession) is needed because grace triggers 2 and 4
  // (timeout, init threw) can leave init unfinished (no auth listener, no service).
  useEffect(() => {
    if (!isAuthGracePeriod) return;

    const handleOnline = () => {
      // Flaky signal fires 'online' repeatedly; don't stack re-inits.
      if (onlineRevalidationInFlightRef.current) return;
      onlineRevalidationInFlightRef.current = true;
      logger.info('[AuthProvider] Grace period: device came online, re-validating auth in the background');
      setInitTimedOut(false);
      setInitRetryTrigger(prev => prev + 1);
    };

    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [isAuthGracePeriod]);

  const signIn = useCallback(async (email: string, password: string) => {
    if (!authService) return { error: 'Auth not initialized' };

    // Mark interactive sign-in BEFORE calling signIn() — authService.signIn()
    // fires the SIGNED_IN event, and onAuthStateChange must defer user/session
    // setting to this flow (which orders needsReConsent before user/session).
    isInteractiveSignInRef.current = true;
    try {
      const result = await authService.signIn(email, password);

      // Check consent BEFORE setting user/session to prevent race condition
      // where user briefly appears logged in before re-consent modal shows
      // Issue #336: Check consent when cloud is available, regardless of data storage mode
      let requiresReConsent = false;
      if (isCloudAvailable()) {
        try {
          const latestConsent = await authService.getLatestConsent();

          if (!latestConsent) {
            // User has no consent record - they just confirmed email after sign-up
            // Auto-record consent (they checked the checkbox during sign-up)
            const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : undefined;
            await authService.recordConsent(POLICY_VERSION, { userAgent });
            logger.info('[AuthProvider] Consent recorded on sign-in for version:', POLICY_VERSION);
          } else if (latestConsent.policyVersion !== POLICY_VERSION) {
            // User has consented to an older version - needs to re-consent
            logger.info('[AuthProvider] User needs to re-consent:', {
              oldVersion: latestConsent.policyVersion,
              currentVersion: POLICY_VERSION,
            });
            requiresReConsent = true;
          }
        } catch (consentError) {
          // Network errors are transient - don't block sign-in, consent will be checked next time
          if (consentError instanceof NetworkError) {
            logger.warn('[AuthProvider] Network error checking consent on sign-in (non-blocking):', consentError);
          } else {
            // Non-network errors (data corruption, auth issues) - log as error but still allow sign-in
            // Track in Sentry for production monitoring
            logger.error('[AuthProvider] Failed to verify consent on sign-in:', consentError);
            // Wrap in try/catch - Sentry failure must not break sign-in
            try {
              Sentry.captureException(consentError, {
                tags: { flow: 'sign-in-consent' },
                level: 'warning',
              });
            } catch {
              // Sentry failure is acceptable
            }
          }
        }
      }

      // Set state in correct order: needsReConsent BEFORE user/session
      // React 18+ batches these updates, so they appear atomic to renders.
      // Order matters: if needsReConsent is true, it must be set before user
      // to prevent brief "logged in but no consent modal" state.
      setNeedsReConsent(requiresReConsent);
      setUser(result.user);
      setSession(result.session);

      // Mark that user has signed in this session - prevents spurious sign-out events
      // from clearing the session (login loop protection)
      markSignedInThisSession();
      isPasswordResetFlowRef.current = false; // Clear in case user abandoned reset flow
      isIntentionalSignOutRef.current = false; // New session clears previous sign-out intent
      logger.info('[AuthProvider] Sign-in successful, session locked');

      // Fetch marketing consent status (non-blocking, don't fail sign-in)
      if (isCloudAvailable()) {
        try {
          const status = await authService.getMarketingConsentStatus();
          setMarketingConsentState(status);
        } catch (mcError) {
          logger.warn('[AuthProvider] Failed to fetch marketing consent status on sign-in:', mcError);
        }
      }

      return {};
    } catch (error) {
      if (error instanceof AuthError && error.authErrorCode === 'email_not_confirmed') {
        return { error: error.message, emailNotConfirmed: true };
      }
      return { error: userFacingAuthMessage(error, 'Sign in failed') };
    } finally {
      // Always clear — even on failure — so onAuthStateChange resumes owning
      // user/session state for subsequent (non-interactive) events.
      isInteractiveSignInRef.current = false;
    }
  }, [authService, markSignedInThisSession]);

  const signUp = useCallback(async (email: string, password: string) => {
    if (!authService) return { error: 'Auth not initialized' };

    try {
      const result = await authService.signUp(email, password);
      if (!result.confirmationRequired) {
        // Record consent BEFORE setting user/session to ensure consent is captured
        // before user gains access to the app (GDPR compliance)
        // Issue #336: Record consent when cloud is available, regardless of data storage mode
        if (isCloudAvailable()) {
          try {
            const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : undefined;
            await authService.recordConsent(POLICY_VERSION, { userAgent });
            logger.info('[AuthProvider] Consent recorded during sign-up for version:', POLICY_VERSION);
          } catch (consentError) {
            // Network errors are transient - allow sign-up to proceed
            // Consent will be recorded on next sign-in (see signIn handler, lines ~188-193)
            // This covers both email-confirmation flow and network-failure-during-signup
            if (consentError instanceof NetworkError) {
              logger.warn('[AuthProvider] Network error recording consent during sign-up (allowing sign-up):', consentError);
            } else {
              // Non-network error - still allow sign-up since checkbox was checked client-side
              // Track in Sentry for production monitoring (e.g., RPC failures, data issues)
              logger.error('[AuthProvider] Failed to record consent during sign-up:', consentError);
              // Wrap in try/catch - Sentry failure must not break sign-up
              try {
                Sentry.captureException(consentError, {
                  tags: { flow: 'sign-up-consent' },
                  level: 'warning',
                });
              } catch {
                // Sentry failure is acceptable
              }
            }
          }
          // Note: Subscription is NOT granted on signup. Account creation is free.
          // User can subscribe later via Play Billing (Android) or web payment (future).
          // This separates account (free) from subscription (paid sync feature).
        }

        // Set user/session after consent attempt
        setUser(result.user);
        setSession(result.session);

        // Mark that user has signed in this session - prevents spurious sign-out events
        markSignedInThisSession();
        logger.info('[AuthProvider] Sign-up successful (no confirmation needed), session locked');
      }
      return { confirmationRequired: result.confirmationRequired, existingUser: result.existingUser };
    } catch (error) {
      return { error: userFacingAuthMessage(error, 'Sign up failed') };
    }
  }, [authService, markSignedInThisSession]);

  const signOut = useCallback(async () => {
    // No service yet: the early grace period shows the app while init is still
    // waiting on the token renewal (offline). Sign out locally now; init completes it.
    const deferToInit = !authService;

    // Show loading state during sign-out to prevent UI interaction
    setIsSigningOut(true);
    // Clear grace period immediately so the amber banner disappears during sign-out
    setIsAuthGracePeriod(false);

    // Mark intentional sign-out BEFORE calling authService.signOut() so the
    // onAuthStateChange handler (trigger 3) won't re-enter grace period.
    isIntentionalSignOutRef.current = true;

    // Clear the migration-completed flag BEFORE signing out (while the user
    // id is still available) so the next sign-in re-checks cloud data.
    // Centralized here so EVERY sign-out entry point (gear sheet, Settings ->
    // Account, future callers) gets it - the flag gates the one-time
    // post-login cloud-hydration check; a stale flag means silently stale
    // local data after signing back in.
    if (user?.id) {
      clearMigrationCompleted(user.id);
    }

    try {
      if (deferToInit) {
        signOutBeforeInitRef.current = true;
        clearCachedSupabaseSession();
        logger.info('[AuthProvider] Signed out before auth init finished; completing when it does');
      } else {
        await authService.signOut();
        // Only once the stored session is really gone (review 3.22, as init's CR-M5 #4
        // rule): kept on failure, the next launch still clears a lingering recovery
        // session. (Signed out before init: init's own reset branch handles it.)
        setPasswordResetInProgress(false);
      }
    } catch (error) {
      // Log but don't throw - user should be signed out locally regardless
      logger.warn('[AuthProvider] Sign out error:', error);
      // Track in Sentry - sign-out failures could leave orphaned sessions (security concern)
      // Wrap in try/catch - Sentry failure must not break sign-out
      try {
        Sentry.captureException(error, {
          tags: { flow: 'sign-out' },
          level: 'warning',
        });
      } catch {
        // Sentry failure is acceptable
      }
    }

    // Clear subscription cache to prevent data leakage to next user (privacy)
    // Note: user is still available here (setUser(null) hasn't been called yet)
    if (user) {
      try {
        await clearSubscriptionCache(user.id);
      } catch (error) {
        // Non-critical: cache will expire naturally, log but don't block sign-out
        logger.warn('[AuthProvider] Failed to clear subscription cache:', error);
        // Track in Sentry - frequent failures could indicate IndexedDB issues
        // Wrap in try/catch - Sentry failure must not break sign-out
        try {
          Sentry.captureException(error, {
            tags: { flow: 'sign-out-cache-clear' },
            level: 'warning',
          });
        } catch {
          // Sentry failure is acceptable
        }
      }
    }

    // Reset session locks BEFORE clearing state - allows onAuthStateChange to process signed_out
    hasSignedInThisSessionRef.current = false;
    isPasswordResetFlowRef.current = false;
    // NOTE: isIntentionalSignOutRef is NOT reset here — it stays true until the next
    // successful sign-in. This prevents a race where a delayed 'signed_out' event
    // (delivered after signOut() threw a network error) could re-enter grace period.
    logger.info('[AuthProvider] Sign-out initiated, session lock released');

    // Always clear local state, even if API call failed
    setUser(null);
    setSession(null);
    setNeedsReConsent(false);  // Clear re-consent flag so modal doesn't persist
    setMarketingConsentState(null);  // Clear marketing consent state
    setIsSigningOut(false);  // Clear signing out state
    setIsAuthGracePeriod(false);  // Clear grace period on sign-out
  }, [authService, user]);

  const resetPassword = useCallback(async (email: string) => {
    if (!authService) return { error: 'Auth not initialized' };

    try {
      await authService.resetPassword(email);
      return {};
    } catch (error) {
      return { error: userFacingAuthMessage(error, 'Reset failed') };
    }
  }, [authService]);

  /**
   * Record user consent for Terms/Privacy Policy.
   * Records consent with current POLICY_VERSION.
   * Safe to call multiple times - will log but not fail if consent already exists.
   */
  const recordConsent = useCallback(async () => {
    if (!authService) return { error: 'Auth not initialized' };
    // Issue #336: Consent is based on cloud availability, not data storage mode
    if (!isCloudAvailable()) return {}; // No consent needed without cloud

    try {
      // Get browser info for audit trail
      const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : undefined;

      await authService.recordConsent(POLICY_VERSION, { userAgent });
      logger.info('[AuthProvider] Consent recorded for version:', POLICY_VERSION);
      return {};
    } catch (error) {
      // Log but don't fail sign-up/sign-in if consent recording fails
      // The consent checkbox was checked client-side, this is just the audit trail
      logger.error('[AuthProvider] Failed to record consent:', error);
      // Track in Sentry - consent recording failures need production visibility
      // Wrap in try/catch - Sentry failure must not break consent recording
      try {
        Sentry.captureException(error, {
          tags: { flow: 'record-consent' },
          level: 'warning',
        });
      } catch {
        // Sentry failure is acceptable
      }
      return { error: userFacingAuthMessage(error, 'Failed to record consent') };
    }
  }, [authService]);

  /**
   * Accept the new Terms/Privacy Policy (re-consent flow).
   * Called when user accepts updated policies after policy version change.
   */
  const acceptReConsent = useCallback(async () => {
    if (!authService) return { error: 'Auth not initialized' };
    // Issue #336: Consent is based on cloud availability, not data storage mode
    if (!isCloudAvailable()) return {}; // No consent needed without cloud

    try {
      const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : undefined;
      await authService.recordConsent(POLICY_VERSION, { userAgent });
      setNeedsReConsent(false);
      logger.info('[AuthProvider] Re-consent recorded for version:', POLICY_VERSION);
      return {};
    } catch (error) {
      logger.error('[AuthProvider] Failed to record re-consent:', error);
      // Track in Sentry - re-consent failures need production visibility
      // Wrap in try/catch - Sentry failure must not break re-consent
      try {
        Sentry.captureException(error, {
          tags: { flow: 'accept-re-consent' },
          level: 'warning',
        });
      } catch {
        // Sentry failure is acceptable
      }
      return { error: userFacingAuthMessage(error, 'Failed to record consent') };
    }
  }, [authService]);

  /**
   * Permanently delete the user's account.
   * Available when cloud is configured. Deletes all data and the auth user.
   * Issue #336: Works regardless of data storage mode (user can delete account while in local mode).
   */
  const deleteAccount = useCallback(async () => {
    if (!authService) return { error: 'Auth not initialized' };
    // Issue #336: Account deletion is based on cloud availability, not data storage mode
    // Users can delete their account while in local mode if they have one
    if (!isCloudAvailable()) return { error: 'Account deletion requires cloud configuration' };

    try {
      // Capture user ID before deletion clears it
      const deletedUserId = user?.id;

      await authService.deleteAccount();

      // Reset session locks BEFORE clearing state
      hasSignedInThisSessionRef.current = false;
      isPasswordResetFlowRef.current = false;

      // Clear subscription cache to prevent data leakage (same as signOut)
      if (deletedUserId) {
        try {
          await clearSubscriptionCache(deletedUserId);
        } catch (error) {
          logger.warn('[AuthProvider] Failed to clear subscription cache on deletion:', error);
        }
      }

      // Clear local state after successful deletion
      setUser(null);
      setSession(null);
      setNeedsReConsent(false);
      setMarketingConsentState(null);

      // Clean up user-scoped localStorage flags
      if (deletedUserId) {
        try {
          // eslint-disable-next-line no-restricted-globals -- Cleanup on account deletion
          localStorage.removeItem(`matchops_marketing_prompt_seen_${deletedUserId}`);
        } catch {
          // non-critical
        }
        // The account's device-local leftovers (review 3.15): AI key and consent,
        // the replaced-report undo slot, half-made practices, backup-reminder state, and conflict backups
        // written to the device-wide store before they moved into the account's own.
        // Each step on its own: one failing must not skip the others. The legacy
        // device-wide conflict backups are unread since they moved into account
        // storage, so removing all of them (any account's) is safe.
        const leftovers = await Promise.allSettled([
          (async () => forgetAiAccount(deletedUserId))(),
          (async () => forgetReplacedReport())(),
          (async () => forgetPracticeDrafts(deletedUserId))(),
          (async () => (await import('@/utils/appSettings')).forgetBackupReminderState(deletedUserId))(),
          (async () => {
            const { getAllStorageData, removeStorageItem } = await import('@/utils/storage');
            const legacy = await getAllStorageData({ keyPrefix: 'conflict_backup_' });
            await Promise.allSettled(Object.keys(legacy).map((key) => removeStorageItem(key)));
          })(),
        ]);
        if (leftovers.some((r) => r.status === 'rejected')) {
          logger.warn('[AuthProvider] Could not remove some device-local leftovers on account deletion');
        }
      }

      // Erase the on-device databases scoped to the deleted account: the data mirror
      // and the sync queue. This honors the erasure request (a readable copy must not
      // survive on the device) and removes the otherwise-orphaned, unreachable mirror.
      // The legacy local-mode DB is left intact.
      if (deletedUserId) {
        // CRITICAL: close the DataStore FIRST so the open IndexedDB connections
        // (the user data mirror + the sync-queue DB) are released. Nothing else in
        // this flow closes the adapter, and indexedDB.deleteDatabase() against an open
        // connection is blocked — deleteUserLocalDatabases treats that block as
        // "done" and resolves, so without this the erasure would silently never
        // complete and the local copy would survive. force:true because we are
        // deleting the account, so discarding any pending sync is intended.
        // If the close itself fails, the delete below is still attempted
        // best-effort (it may then be blocked and fall through to its timeout).
        try {
          await closeDataStore({ force: true });
        } catch (error) {
          logger.warn('[AuthProvider] Failed to close DataStore before local deletion:', error);
        }
        try {
          await deleteUserLocalDatabases(deletedUserId);
        } catch (error) {
          logger.warn('[AuthProvider] Failed to delete local databases on account deletion:', error);
        }
        // The anonymous (pre-sign-in) data on this browser may be claimed by the deleted
        // account; release it so a new account can receive it (never throws).
        try {
          const { releaseLegacyMigrationClaim } = await import('@/services/legacyMigrationService');
          await releaseLegacyMigrationClaim(deletedUserId);
          const { releaseAnonymousDataMoved } = await import('@/services/migrationService');
          await releaseAnonymousDataMoved(deletedUserId);
        } catch (error) {
          logger.warn('[AuthProvider] Failed to release the anonymous-data claim on account deletion:', error);
        }
        // Also erase this user's automatic restore points (a separate DB, kept
        // isolated from clears/restores). Account deletion is the ONE place these
        // must be removed, for GDPR erasure.
        try {
          const { deleteBackupsDatabase } = await import('@/utils/backupSnapshots');
          await deleteBackupsDatabase(deletedUserId);
        } catch (error) {
          logger.warn('[AuthProvider] Failed to delete backups database on account deletion:', error);
        }
        // Kirjuri voice clips live in their own device-local DB (never synced or
        // backed up) - account deletion is the one place it is removed.
        try {
          const { deleteAudioDatabase } = await import('@/utils/audioClipStore');
          await deleteAudioDatabase(deletedUserId);
        } catch (error) {
          logger.warn('[AuthProvider] Failed to delete audio database on account deletion:', error);
        }
      }

      logger.info('[AuthProvider] Account deleted successfully');
      return {};
    } catch (error) {
      logger.error('[AuthProvider] Account deletion failed:', error);
      return { error: userFacingAuthMessage(error, 'Failed to delete account') };
    }
  }, [authService, user?.id]);

  /**
   * Retry auth initialization after a timeout.
   * Resets state and triggers a fresh initialization attempt.
   */
  const retryAuthInit = useCallback(() => {
    logger.info('[AuthProvider] Retrying auth initialization');
    setIsLoading(true);
    setInitTimedOut(false);
    setInitRetryTrigger(prev => prev + 1);
  }, []);

  /**
   * Set marketing consent (grant or withdraw).
   * Updates both the server and local state.
   */
  const setMarketingConsent = useCallback(async (granted: boolean) => {
    if (!authService) return { error: 'Auth not initialized' };
    if (!isCloudAvailable()) return { error: 'Marketing consent requires cloud mode' };

    try {
      await authService.setMarketingConsent(granted);
      setMarketingConsentState(granted ? 'granted' : 'withdrawn');
      logger.info('[AuthProvider] Marketing consent updated:', granted ? 'granted' : 'withdrawn');
      return {};
    } catch (error) {
      logger.error('[AuthProvider] Failed to set marketing consent:', error);
      return { error: userFacingAuthMessage(error, 'Failed to update marketing consent') };
    }
  }, [authService]);

  /**
   * Dismiss the marketing consent prompt without making a choice.
   * Sets a user-scoped localStorage flag so the prompt is not shown again for this user.
   */
  const dismissMarketingPrompt = useCallback(() => {
    setHasSeenMarketingPrompt(true);
    if (user?.id) {
      try {
        // eslint-disable-next-line no-restricted-globals -- Marketing prompt dismissal flag (not app data)
        localStorage.setItem(`matchops_marketing_prompt_seen_${user.id}`, 'true');
      } catch {
        // localStorage failure is non-critical
      }
    }
    logger.info('[AuthProvider] Marketing consent prompt dismissed');
  }, [user?.id]);

  /**
   * Verify sign-up OTP code and establish session.
   * Called from AuthForm after user enters the 6-digit code from their email.
   */
  const verifySignUpOtp = useCallback(async (email: string, token: string) => {
    if (!authService) return { error: 'Auth not initialized' };

    try {
      const result = await authService.verifySignUpOtp(email, token);

      // Record consent (user already checked the checkbox during sign-up)
      if (isCloudAvailable()) {
        try {
          const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : undefined;
          await authService.recordConsent(POLICY_VERSION, { userAgent });
          logger.info('[AuthProvider] Consent recorded after OTP verification for version:', POLICY_VERSION);
        } catch (consentError) {
          if (consentError instanceof NetworkError) {
            logger.warn('[AuthProvider] Network error recording consent after OTP verification (non-blocking):', consentError);
          } else {
            logger.error('[AuthProvider] Failed to record consent after OTP verification:', consentError);
            try {
              Sentry.captureException(consentError, {
                tags: { flow: 'otp-verification-consent' },
                level: 'warning',
              });
            } catch {
              // Sentry failure is acceptable
            }
          }
        }
      }

      setUser(result.user);
      setSession(result.session);
      markSignedInThisSession();
      logger.info('[AuthProvider] OTP verification successful, session locked');

      return {};
    } catch (error) {
      return { error: userFacingAuthMessage(error, 'Verification failed') };
    }
  }, [authService, markSignedInThisSession]);

  /**
   * Resend sign-up confirmation email with a new OTP code.
   */
  const resendSignUpConfirmation = useCallback(async (email: string) => {
    if (!authService) return { error: 'Auth not initialized' };

    try {
      await authService.resendSignUpConfirmation(email);
      return {};
    } catch (error) {
      return { error: userFacingAuthMessage(error, 'Failed to resend') };
    }
  }, [authService]);

  /**
   * Verify a password reset OTP code to establish a recovery session.
   * Called from AuthForm after user enters the 8-digit code from the reset email.
   *
   * Sets isPasswordResetFlowRef to block onAuthStateChange from treating
   * the recovery session as a real sign-in (which would navigate away from
   * the "Set New Password" form).
   */
  const verifyPasswordResetOtp = useCallback(async (email: string, token: string) => {
    if (!authService) return { error: 'Auth not initialized' };

    // Set BEFORE the call — verifyOtp fires onAuthStateChange synchronously
    isPasswordResetFlowRef.current = true;
    // Persist across reloads: if the app reloads before the new password is set,
    // init clears the recovery session instead of auto-signing-in (CR-M5 #4).
    setPasswordResetInProgress(true);

    try {
      await authService.verifyPasswordResetOtp(email, token);
      return {};
    } catch (error) {
      // Clear on failure — no recovery session was created
      isPasswordResetFlowRef.current = false;
      setPasswordResetInProgress(false);
      return { error: userFacingAuthMessage(error, 'Verification failed') };
    }
  }, [authService]);

  /**
   * Update the user's password after verifying the reset OTP.
   * The recovery session from verifyPasswordResetOtp() must be active.
   * After success, signs out the recovery session — user must sign in with new password.
   */
  const updatePassword = useCallback(async (newPassword: string) => {
    if (!authService) return { error: 'Auth not initialized' };

    try {
      await authService.updatePassword(newPassword);

      // Clear the password reset flow flag BEFORE sign-out so the sign-out
      // event is processed normally by onAuthStateChange
      isPasswordResetFlowRef.current = false;
      setPasswordResetInProgress(false); // reset complete — no longer in progress

      // Sign out the recovery session — user must sign in with their new password.
      // Uses authService.signOut() directly (not AuthProvider's signOut) because this
      // is ending a recovery session, not a full user sign-out flow.
      // Global: the password changed, so every old login on the account must end
      // (someone else may have known the old password) - review 3.12.
      try {
        await authService.signOut({ scope: 'global' });
      } catch {
        // Non-critical: recovery session will expire naturally
      }
      // Defensive explicit clear: onAuthStateChange now honors a signed_out fired
      // outside the post-sign-in race window (which this one always is — the user
      // just completed a full reset flow), so it would clear the session anyway.
      // Clearing here makes the UI respond immediately, before the event callback.
      setUser(null);
      setSession(null);

      return {};
    } catch (error) {
      // Keep flag set on failure — user can retry setting password.
      // Safety timeout: auto-clear the flag after 10 minutes to prevent
      // permanently blocking auth events if the user abandons the reset flow.
      // Clear previous timeout to prevent accumulation on repeated failures.
      if (passwordResetTimeoutRef.current) {
        clearTimeout(passwordResetTimeoutRef.current);
      }
      passwordResetTimeoutRef.current = setTimeout(() => {
        if (isPasswordResetFlowRef.current) {
          isPasswordResetFlowRef.current = false;
          setPasswordResetInProgress(false);
          logger.warn('[AuthProvider] Password reset flow flag auto-cleared after timeout');
        }
        passwordResetTimeoutRef.current = null;
      }, 10 * 60 * 1000);
      return { error: userFacingAuthMessage(error, 'Password update failed') };
    }
  }, [authService]);

  // Memoize the context value to prevent unnecessary re-renders
  // Compute whether to show the marketing prompt:
  // - Cloud must be available
  // - User must be authenticated with a real session
  // - Marketing consent must be null (never asked)
  // - User must not have dismissed the prompt already
  // - Not during loading, sign-out, auth timeout, re-consent, or grace period
  // The extra guards prevent the prompt from appearing during error states,
  // post-login loading, or when the app is in offline/recovery mode.
  const showMarketingPrompt = isCloudAvailable() && !!session && marketingConsent === null && !hasSeenMarketingPrompt && !isLoading && !isSigningOut && !initTimedOut && !needsReConsent && !isAuthGracePeriod;

  const value: AuthContextValue = useMemo(() => ({
    user,
    session,
    // Issue #336: isAuthenticated reflects actual auth state when cloud is available,
    // regardless of data storage mode. Only fallback to "always authenticated" when
    // cloud is not configured (no Supabase URL/key). This allows users to sign in
    // while in local mode.
    // Note: isAuthGracePeriod is only set when isCloudAvailable() — safe to OR here.
    isAuthenticated: !isCloudAvailable() ? true : (!!session || isAuthGracePeriod),
    isLoading,
    mode,
    needsReConsent,
    initTimedOut,
    isSigningOut,
    isAuthGracePeriod,
    marketingConsent,
    showMarketingPrompt,
    signIn,
    signUp,
    signOut,
    resetPassword,
    recordConsent,
    acceptReConsent,
    deleteAccount,
    retryAuthInit,
    setMarketingConsent,
    dismissMarketingPrompt,
    verifySignUpOtp,
    resendSignUpConfirmation,
    verifyPasswordResetOtp,
    updatePassword,
  }), [user, session, mode, isLoading, needsReConsent, initTimedOut, isSigningOut, isAuthGracePeriod, marketingConsent, showMarketingPrompt, signIn, signUp, signOut, resetPassword, recordConsent, acceptReConsent, deleteAccount, retryAuthInit, setMarketingConsent, dismissMarketingPrompt, verifySignUpOtp, resendSignUpConfirmation, verifyPasswordResetOtp, updatePassword]);

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}
