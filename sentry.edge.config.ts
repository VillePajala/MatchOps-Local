/**
 * Sentry configuration for Edge runtime (Vercel Edge Functions, Middleware)
 *
 * Edge runtime has limited APIs compared to Node.js, but still benefits from
 * error tracking for middleware and edge functions (errors only, no traces).
 */
import * as Sentry from '@sentry/nextjs';
import { resolveSentryEnvironment } from '@/utils/sentryFilters';

const isProduction = process.env.NODE_ENV === 'production';
const isForceEnabled = process.env.NEXT_PUBLIC_SENTRY_FORCE_ENABLE === 'true';
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

/**
 * Initialize Sentry for Edge runtime with appropriate configuration
 *
 * Note: Some features available in Node.js/browser may not be available in Edge runtime
 * due to the limited execution environment.
 */
if (dsn && (isProduction || isForceEnabled)) {
  Sentry.init({
    dsn,

    // Errors only: no performance traces from the server. The privacy policy
    // says server-side reports carry no account data and the diagnostics
    // switch covers usage statistics; server traces would be neither.
    tracesSampleRate: 0,

    // Never attach IP addresses, cookies or headers (SDK default, made explicit
    // because the privacy policy depends on it).
    sendDefaultPii: false,

    // Environment: Vercel's production / preview / development (preview builds
    // otherwise report as production, since NODE_ENV is production there too).
    environment: resolveSentryEnvironment(process.env.NEXT_PUBLIC_VERCEL_ENV || process.env.VERCEL_ENV),

    // Release tracking — use build-time env var (npm_package_version is undefined at runtime)
    release: process.env.NEXT_PUBLIC_APP_VERSION,

    // Debug mode in development for troubleshooting
    debug: !isProduction,

    /**
     * Error filtering for Edge runtime
     *
     * Filters out noise and development-only errors to keep
     * Sentry focused on real production issues.
     */
    beforeSend(event, _hint) {
      // Don't send events in development unless force-enabled
      if (!isProduction && !isForceEnabled) {
        return null;
      }

      // Filter out network timeouts — these are client-side issues, not edge errors
      const errorMessage = event.exception?.values?.[0]?.value;
      if (errorMessage) {
        if (errorMessage.includes('fetch timeout') ||
            errorMessage.includes('Request timeout')) {
          return null;
        }
      }

      return event;
    },
  });
}