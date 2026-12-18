/**
 * Client-side Sentry configuration for browser error tracking
 *
 * This file initializes Sentry in the browser environment with:
 * - Environment-aware initialization (production-only by default)
 * - Performance monitoring and session replay
 * - Error filtering to reduce noise
 * - Router transition tracking for navigation performance
 */

import * as Sentry from '@sentry/nextjs';
import {
  AUTH_URL_PATTERNS,
  isAiProviderUrl,
  scrubMessageText,
  scrubSecretsDeep,
  scrubUrl,
} from '@/utils/sentryScrub';
import {
  isDiagnosticsEnabled,
  onDiagnosticsPreferenceChange,
} from '@/utils/diagnosticsPreference';
import { isServiceWorkerLoadFailure, resolveSentryEnvironment } from '@/utils/sentryFilters';

/**
 * CRITICAL SECURITY CHECK: Prevent mock billing in production
 *
 * Mock billing bypasses real payments. If this env var is accidentally
 * deployed to production, users could get premium features for free.
 *
 * Defense-in-depth layers:
 * 1. This check - halts app initialization completely
 * 2. Runtime check in playBilling.ts - refuses to enable and logs to Sentry
 * 3. Edge Function check - rejects test tokens unless MOCK_BILLING secret is set
 */
if (process.env.NODE_ENV === 'production' && process.env.NEXT_PUBLIC_MOCK_BILLING === 'true') {
  // Log to console for visibility in browser dev tools
  // eslint-disable-next-line no-console
  console.error('🚨 CRITICAL SECURITY: NEXT_PUBLIC_MOCK_BILLING=true in production. App halted.');

  // Throw to halt execution - prevents any mock billing code from running
  throw new Error(
    'CRITICAL SECURITY VIOLATION: Mock billing is enabled in production. ' +
    'This would allow users to bypass payment. Deployment blocked. ' +
    'Remove NEXT_PUBLIC_MOCK_BILLING from production environment variables.'
  );
}

const isProduction = process.env.NODE_ENV === 'production';
const isForceEnabled = process.env.NEXT_PUBLIC_SENTRY_FORCE_ENABLE === 'true';
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

/**
 * Known bot User-Agent substrings. Errors from bots are not actionable
 * (e.g., Service Worker registration fails in crawler environments).
 */
const BOT_UA_PATTERNS = [
  'Googlebot',
  'Google-Read-Aloud',
  'bingbot',
  'Baiduspider',
  'YandexBot',
  'DuckDuckBot',
  'Slurp',
  'facebookexternalhit',
  'Twitterbot',
  'LinkedInBot',
  'WhatsApp',
  'Applebot',
];

/**
 * Initialize Sentry (called only in production or when explicitly enabled,
 * and only while the coach's error-reporting switch is on - see below)
 *
 * Configuration features:
 * - 10% performance trace sampling, 0% while the switch is off
 * - Session replays only on errors (privacy-conscious)
 * - Automatic filtering of common browser noise
 * - PII scrubbing for auth-related data (emails, tokens, headers)
 * - Debug mode in development for easier troubleshooting
 */
function initSentry(): void {
  Sentry.init({
    dsn,

    // Integrations for browser monitoring
    integrations: [
      Sentry.browserTracingIntegration(),
      Sentry.replayIntegration({
        // Only capture replays for errors, not all sessions
        maskAllText: true,
        blockAllMedia: true,
      }),
    ],

    // Performance monitoring - 10% sampling (sustainable at scale for Play Store release),
    // none at all while the coach has turned error reporting off.
    tracesSampler: () => (isDiagnosticsEnabled() ? 0.1 : 0),

    // Settings -> Data switch off: no transaction leaves the device.
    beforeSendTransaction(event) {
      return isDiagnosticsEnabled() ? event : null;
    },

    // Session replay - capture all error replays for debugging
    replaysSessionSampleRate: 0.0, // Disable session replays by default (privacy)
    replaysOnErrorSampleRate: 1.0, // Capture replay for every error

    // Environment: Vercel's production / preview / development, so preview builds
    // (staging Supabase) no longer report as production.
    environment: resolveSentryEnvironment(),

    // Release tracking — use build-time env var (npm_package_version is undefined at runtime)
    release: process.env.NEXT_PUBLIC_APP_VERSION,

    // Debug mode in development
    debug: !isProduction,

    /**
     * Filter errors before sending to Sentry
     *
     * Filters out:
     * - All errors in development (unless force-enabled)
     * - ResizeObserver errors (browser implementation quirks)
     * - Generic network errors (often user connectivity issues)
     *
     * Scrubs PII:
     * - Auth-related URLs (tokens, emails) in breadcrumbs
     * - User email from event context
     *
     * @param event - The error event to potentially send
     * @returns The event to send, or null to filter it out
     */
    beforeSend(event) {
      // Settings -> Data "Error reporting and usage statistics" is off.
      if (!isDiagnosticsEnabled()) {
        return null;
      }

      // Filter out development-only errors
      if (!isProduction && !isForceEnabled) {
        return null;
      }

      // Filter out bot traffic (crawlers don't support SW, PWA features etc.)
      const userAgent = navigator?.userAgent ?? '';
      if (BOT_UA_PATTERNS.some(bot => userAgent.includes(bot))) {
        return null;
      }

      // Filter out ResizeObserver errors (common browser noise)
      if (event.exception?.values?.[0]?.value?.includes('ResizeObserver')) {
        return null;
      }

      // Filter out Play Billing errors (expected when app is not installed from Play Store)
      if (event.exception?.values?.[0]?.value?.includes('clientAppUnavailable')) {
        return null;
      }

      // Filter out Service Worker registration failures where the script could not be
      // loaded (network blips, feature phones, crawlers — not actionable; retried at
      // the next launch). Other registration failures still report.
      const exceptionValue = event.exception?.values?.[0]?.value ?? '';
      if (isServiceWorkerLoadFailure(exceptionValue, String(event.extra?.message ?? ''))) {
        return null;
      }

      // Filter out browser-level network errors (user connectivity issues)
      if (
        exceptionValue === 'NetworkError when attempting to fetch resource.' ||
        exceptionValue === 'Failed to fetch' ||
        exceptionValue === 'Network request failed' ||
        exceptionValue === 'Load failed'
      ) {
        return null;
      }

      // Filter out app-level NetworkError instances (from DataStoreErrors).
      // These are transient connectivity failures already retried at the call site.
      // They reach Sentry via captureException in catch blocks that pre-date the
      // per-site filtering — this is a safety net to prevent any remaining noise.
      const exceptionType = event.exception?.values?.[0]?.type ?? '';
      if (exceptionType === 'NetworkError' && exceptionValue.includes('Network error')) {
        return null;
      }

      // Scrub user email from event context (keep user ID for debugging)
      if (event.user?.email) {
        delete event.user.email;
      }

      // Scrub auth-related data from request headers
      if (event.request?.headers) {
        const headers = event.request.headers;
        if (headers['Authorization'] || headers['authorization']) {
          headers['Authorization'] = '[REDACTED]';
          delete headers['authorization'];
        }
        if (headers['Cookie'] || headers['cookie']) {
          headers['Cookie'] = '[REDACTED]';
          delete headers['cookie'];
        }
      }

      // Scrub auth-related URLs in request data
      if (event.request?.url) {
        event.request.url = scrubUrl(event.request.url);
      }

      // Kirjuri (BYOK): the user's AI provider key must never reach Sentry.
      // logger.error ships `extra` verbatim and provider errors can echo the
      // request, so every string the event carries is scrubbed.
      if (event.extra) {
        event.extra = scrubSecretsDeep(event.extra);
      }
      // Free-form text also loses quoted content and emails (privacy 2026-11):
      // the safety net for user content (player/team names, notes) that an
      // error message might echo. Call sites must not log user content.
      if (event.message) {
        event.message = scrubMessageText(event.message);
      }
      if (event.logentry?.message) {
        event.logentry.message = scrubMessageText(event.logentry.message);
      }
      event.exception?.values?.forEach((value) => {
        if (value.value) value.value = scrubMessageText(value.value);
      });
      if (event.breadcrumbs) {
        event.breadcrumbs = scrubSecretsDeep(event.breadcrumbs);
      }

      return event;
    },

    /**
     * Filter breadcrumbs before they are added to error context.
     *
     * Scrubs PII from:
     * - fetch/xhr breadcrumbs that may capture auth endpoints
     * - navigation breadcrumbs that may contain auth callback URLs
     *
     * @param breadcrumb - The breadcrumb to filter
     * @returns The breadcrumb (possibly modified), or null to drop it
     */
    beforeBreadcrumb(breadcrumb) {
      // Scrub auth-related fetch/xhr breadcrumbs
      if (breadcrumb.category === 'fetch' || breadcrumb.category === 'xhr') {
        const url = breadcrumb.data?.url as string | undefined;
        if (url && AUTH_URL_PATTERNS.some(p => url.includes(p))) {
          // Keep the breadcrumb but redact the URL to preserve debugging context
          breadcrumb.data = {
            ...breadcrumb.data,
            url: scrubUrl(url),
          };
        }
        // Calls to a user-connected AI provider (Kirjuri): keep only the
        // shape of the request - never any body/header data the SDK may add.
        if (url && isAiProviderUrl(url)) {
          breadcrumb.data = {
            url: scrubUrl(url),
            method: breadcrumb.data?.method,
            status_code: breadcrumb.data?.status_code,
          };
        }
      }

      // Console/log breadcrumbs carry logger arguments verbatim.
      if (breadcrumb.message) {
        breadcrumb.message = scrubMessageText(breadcrumb.message);
      }
      if (breadcrumb.data) {
        breadcrumb.data = scrubSecretsDeep(breadcrumb.data);
      }

      // Scrub auth callback URLs from navigation breadcrumbs
      if (breadcrumb.category === 'navigation') {
        if (breadcrumb.data?.to) {
          breadcrumb.data.to = scrubUrl(breadcrumb.data.to as string);
        }
        if (breadcrumb.data?.from) {
          breadcrumb.data.from = scrubUrl(breadcrumb.data.from as string);
        }
      }

      return breadcrumb;
    },
  });
}

if (dsn && (isProduction || isForceEnabled)) {
  // A coach who turned error reporting off (Settings -> Data) is never
  // initialised at all, so not even a session ping is sent.
  if (isDiagnosticsEnabled()) {
    initSentry();
  }

  onDiagnosticsPreferenceChange((enabled) => {
    if (enabled) {
      if (!Sentry.isEnabled()) initSentry();
      return;
    }
    // Off: drop the buffered error replay, then disable the client. The
    // beforeSend/beforeSendTransaction gates above already return null for
    // anything raised in between.
    void Sentry.getReplay()?.stop().catch(() => undefined);
    void Sentry.close().catch(() => undefined);
  });
}

/**
 * Hook for capturing router transitions
 *
 * This export is required by @sentry/nextjs to instrument navigation
 * performance. It tracks client-side route changes and measures their
 * duration for performance monitoring.
 */
export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;